import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng, SLOPE, TABLE_W, yardToWorld, type Block, type Layout, type P2 } from '../layout';
import { instances, type Assets, type Placement } from './assets';
import { FLOW, Flow, WireFlow } from './flow';
import { grassTex, gravelTex, gridTex, roadTex } from './textures';

export type Mode = 'real' | 'output' | 'temp';
export interface Tag { eq?: string; n?: number; text: string; x: number; y: number; z: number; pri: number; min: number; max: number }

let tex: { grass: THREE.Texture; gravel: THREE.Texture; road: THREE.Texture; grid: THREE.Texture } | null = null;
/** Shape(x, z) → 지면. 회전하면 아래를 보게 되므로 면을 뒤집는다 */
const flat = (geo: THREE.BufferGeometry) => { geo.rotateX(Math.PI / 2); const i = geo.index!; for (let k = 0; k < i.count; k += 3) { const a = i.getX(k); i.setX(k, i.getX(k + 2)); i.setX(k + 2, a); } return geo; };

/** 그늘진 셀에서는 하늘 반사광도 줄여 열간 음영이 패널 위에 또렷이 보이게 한다 */
export const shadeK = { value: 1 };
/**
 * 사용감: 어레이마다 다른 먼지층, 모듈 아래쪽 프레임에 쌓인 흙띠, 빗물 자국, 새 배설물.
 * 좌표 vW = 어레이 위의 실제 거리(m), vD = (어레이 고유 난수, 블록 오염도)
 */
const WEAR_V = `varying vec2 vW; varying vec3 vD; attribute float aSoil;\n`;
const WEAR_F = `varying vec2 vW; varying vec3 vD;
  float h1( vec2 p ){ p = fract( p * vec2( 127.34, 311.71 ) ); p += dot( p, p + 34.23 ); return fract( p.x * p.y ); }
  float vn( vec2 p ){ vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f ); return mix( mix( h1( i ), h1( i + vec2( 1, 0 ) ), f.x ), mix( h1( i + vec2( 0, 1 ) ), h1( i + 1. ), f.x ), f.y ); }
  float gDust = 0., gDrop = 0.;
  void wear(){
    vec2 q = vW + vD.xy * 97.; float px = max( fwidth( vW.x ), fwidth( vW.y ) );
    float fine = 1. - smoothstep( .05, .3, px ), mid = 1. - smoothstep( .4, 2., px );
    float film = mix( .5, vn( q * .33 ) * .65 + vn( q * 1.4 ) * .35, mid );
    float my = fract( vW.y / 2.1 );                                             // 모듈 안에서의 위치 (1 = 아래쪽 프레임)
    float lip = smoothstep( .8, 1., my ) * ( .45 + .75 * vn( vec2( q.x * 2.3, floor( vW.y / 2.1 ) * 7. ) ) );
    float run = smoothstep( .56, .86, vn( vec2( q.x * 5.5, q.y * .35 ) ) ) * ( .35 + .65 * my );
    gDust = vD.z * ( .22 + .5 * film + .75 * mix( .18, lip, mid ) + .42 * mix( .22, run, fine ) );
    vec2 c = floor( q / .85 ), o = fract( q / .85 ) - .5 - ( vec2( h1( c + 3. ), h1( c + 8. ) ) - .5 ) * .6; // 배설물: 0.85 m 칸마다 약 9 %
    float r = .035 + .05 * h1( c + 5. ); o.y *= o.y > 0. ? .55 : 1.;
    gDrop = step( .91, h1( c ) ) * fine * smoothstep( r, r * .55, length( o ) + ( vn( q * 26. ) - .5 ) * .035 );
  }\n`;
function shadeAware(m: THREE.MeshStandardMaterial, worn = false) {
  m.onBeforeCompile = (s) => {
    s.uniforms.uShade = shadeK;
    if (worn) {
      s.vertexShader = WEAR_V + s.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
        { vec4 o = instanceMatrix[ 3 ]; float n = fract( sin( dot( o.xz, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ), n2 = fract( n * 91.17 );
          vW = vMapUv * vec2( 23.8 * length( instanceMatrix[ 0 ].xyz ), 4.2 ); vD = vec3( n, n2, aSoil * ( .72 + .56 * n2 ) ); }`);
      s.fragmentShader = WEAR_F + s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        wear();
        diffuseColor.rgb *= .84 + .24 * vD.x;                                     // 어레이별 셀 색 편차
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .30, .255, .19 ), clamp( gDust * .78, 0., .85 ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .62, .61, .55 ), gDrop * .85 );`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = clamp( roughnessFactor + .12 + gDust * .5 + gDrop * .6, 0., 1. );');
    }
    s.fragmentShader = 'uniform float uShade;\n' + s.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
        DirectionalLightShadow sS = directionalLightShadows[ 0 ];
        float lit = mix( 1., getShadow( directionalShadowMap[ 0 ], sS.shadowMapSize, sS.shadowIntensity, sS.shadowBias, sS.shadowRadius, vDirectionalShadowCoord[ 0 ] ), uShade );
        reflectedLight.indirectDiffuse *= mix( .3, 1., lit );
        reflectedLight.indirectSpecular *= mix( .22, 1., lit );
      #endif`);
  };
  m.customProgramCacheKey = () => (worn ? 'shade-worn' : 'shade');
}

/** 추적기 회전축 높이 (m) */
const AXIS_H = 1.9;
/** 선택되지 않은 옆 단지의 불투명도 */
const FADE = 0.45;

export class SiteView {
  group = new THREE.Group();
  pv: THREE.InstancedMesh[] = [];
  structs: THREE.InstancedMesh[] = [];
  /** 눌러서 내부를 볼 수 있는 설비 */
  equip: THREE.InstancedMesh[] = [];
  /** 변전소·ESS 설비의 순번별 위치 */
  units: Record<string, P2[]> = {};
  tags: Tag[] = [];
  trees: P2[] = []; pylons: P2[] = [];
  /** 추적식: 회전부 메시와 블록. 태양이 움직이면 행렬을 다시 쓴다 */
  private rot: { m: THREE.InstancedMesh; b: Block }[] = []; private angle = NaN;
  power: Flow; tail: Flow; wires: WireFlow; scada: Flow; dc?: Flow; ess?: Flow;
  private realMat: THREE.MeshStandardMaterial;
  private dataMat: THREE.MeshStandardMaterial;
  private night: THREE.MeshStandardMaterial | undefined;

  /** 옆 단지와 함께 그릴 때는 그림자 받이가 겹쳐 진해지지 않게 한쪽만 켠다 */
  catcher: THREE.Mesh;

  constructor(public layout: Layout, A: Assets) {
    tex ??= { grass: grassTex(), gravel: gravelTex(), road: roadTex(), grid: gridTex() };
    const { plant, yard, blocks, rings } = layout, floating = plant.type === '수상 부유식', g = this.group;

    // ── 지면
    const ground = (geo: THREE.BufferGeometry, mat: THREE.Material, order: number, parent: THREE.Object3D = g) => {
      geo.computeVertexNormals();
      const n = geo.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
      const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.renderOrder = order; parent.add(m); return m;
    };
    const gm = (map: THREE.Texture | null, color = '#ffffff', rough = 1) =>
      new THREE.MeshStandardMaterial({ map, color, roughness: rough, depthWrite: false });
    const catcher = new THREE.PlaneGeometry(4200, 4200).rotateX(-Math.PI / 2);
    this.catcher = ground(catcher, new THREE.ShadowMaterial({ opacity: 0.42, depthWrite: false }), -20);
    // 영상 판독 배치는 위성사진의 도로·지면이 그대로 보이게 두고, 개념 배치일 때만 지면을 덮는다
    const shapes = rings.map((r) => new THREE.Shape(r.map((p) => new THREE.Vector2(p[0], p[1]))));
    if (!layout.mapped) ground(flat(new THREE.ShapeGeometry(shapes)), floating ? gm(null, '#1f3a3c', 0.25) : gm(tex.grass), -19);
    if (!floating && !layout.mapped) {
      const roads = blocks.map((b) => new THREE.PlaneGeometry(b.w, 6).rotateX(-Math.PI / 2).translate(b.x, 0, b.station[1]));
      ground(mergeGeometries(roads.map((r) => { const p = r.attributes.position, uv = r.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getZ(i)); return r; })), gm(tex.road), -18);
    }

    // ── 태양광 어레이: 블록마다 인스턴스를 나눠 화면 밖 블록은 컬링
    const table = A[layout.tracker ? 'pv_tracker' : floating ? 'pv_float' : 'pv_table'];
    const pvPart = table.find((p) => p.mat.name === 'ST_pv')!;
    this.realMat = pvPart.mat;
    this.realMat.metalness = 0.08; shadeAware(this.realMat, true);
    this.dataMat = new THREE.MeshStandardMaterial({ map: tex.grid, roughness: 0.75, metalness: 0 }); shadeAware(this.dataMat);
    const inv: Placement[] = [], tr: Placement[] = [];
    for (const b of blocks) {
      const at = b.tables.map(([x, z, sx, ry, sz, sy]): Placement => ({ x, z, ry, sv: [sx, sy, sz], y: layout.tracker ? AXIS_H : 0 }));
      const [pv] = instances([{ ...pvPart, geo: pvPart.geo.clone() }], at);
      pv.geometry.setAttribute('aSoil', new THREE.InstancedBufferAttribute(new Float32Array(at.length).fill(0.62 + Math.max(0, 0.985 - b.soil) * 9 + b.cleaned / 260), 1));
      if (layout.tracker) this.rot.push({ m: pv, b });
      pv.userData.block = b.i; pv.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(at.length * 3).fill(1), 3);
      this.pv.push(pv); g.add(pv);
      for (const m of [...instances(table.filter((p) => p !== pvPart), at).map((m) => { if (layout.tracker) this.rot.push({ m, b }); return m; }), ...(layout.tracker ? instances(A.pv_tracker_post, at) : [])]) { m.userData.struct = true; this.structs.push(m); g.add(m); }
      const [sx, sz] = b.station;
      tr.push({ x: sx, z: sz, ry: b.stationRy }); inv.push(...b.invs);
    }
    const EQ_OF: Record<string, string> = { string_inverter: 'string_inverter', unit_transformer: 'unit_transformer', incoming_cabinet: 'switchboard', busbar: 'switchboard', switchboard: 'switchboard', main_transformer: 'main_transformer', hv_switchgear: 'hv_switchgear', control_room: 'control_room', bess_container: 'bess_container', mv_skid: 'mv_skid' };
    const add = (name: string, at: Placement[], parent: THREE.Object3D = g) => {
      if (!at.length) return;
      const ms = instances(A[name], at); parent.add(...ms);
      const eq = EQ_OF[name]; if (!eq) return;
      const list = (this.units[eq] ??= []), base = list.length;
      list.push(...at.map((p): P2 => (parent === g ? [p.x, p.z] : yardToWorld(yard, p.x, p.z))));
      for (const m of ms) { m.userData.eq = eq; m.userData.base = base; this.equip.push(m); }
    };
    add('string_inverter', inv); add('unit_transformer', tr);

    // ── 변전소·ESS 부지 (계통도 순서: 인입반 → 모선 → 배전반 → 주변압기 → 고압 개폐·계량 → 송전선)
    const Y = new THREE.Group(); Y.position.set(yard.x, 0, yard.z); Y.rotation.y = yard.rot; g.add(Y);
    const pad = new THREE.PlaneGeometry(yard.w, yard.d).rotateX(-Math.PI / 2);
    { const p = pad.attributes.position, uv = pad.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getZ(i)); }
    ground(pad, gm(tex.gravel, '#fff4e2'), -17, Y);
    const cp = yard.compact, L = -yard.w / 2, cz = -yard.d / 2 + (cp ? 13 : 20);
    const X = cp ? { inc: L + 14, bus: L + 25, sw: L + 36, tr1: L + 50, tr2: L + 64, hv: L + 88 } : { inc: L + 18, bus: L + 33, sw: L + 48, tr1: L + 66, tr2: L + 82, hv: L + 112 };
    add('incoming_cabinet', [{ x: X.inc, z: cz }, { x: X.inc, z: cz + 6 }], Y);
    add('busbar', [{ x: X.bus, z: cz }], Y); add('switchboard', [{ x: X.sw, z: cz }], Y);
    add('main_transformer', [{ x: X.tr1, z: cz }, { x: X.tr2, z: cz }], Y);
    add('hv_switchgear', [{ x: X.hv, z: cz }], Y);
    const ctl = { x: L + 22, z: yard.d / 2 - (cp ? 11 : 20) };
    add('control_room', [ctl], Y);
    const wst = { x: L + 46, z: yard.d / 2 - (cp ? 8 : 14) };
    add('weather_station', [wst], Y);
    const skids: Placement[] = [], cont: Placement[] = [], dcPaths: P2[][] = [], essPaths: P2[][] = [];
    if (plant.essMWh) {
      const ex = L + 74, feed = cz + 13;
      for (let r = 0; r < 2; r++) for (let c = 0; c < 6; c++) {
        const x = ex + c * 30, z = feed + 17 + r * 29;
        skids.push({ x: x - 6, z, ry: Math.PI / 2 });
        for (let k = 0; k < 4; k++) { const kz = z + (k - 1.5) * 6; cont.push({ x: x + 6, z: kz }); dcPaths.push([[x - 4, z], [x - 2.2, z], [x - 2.2, kz], [x - 0.2, kz]]); }
        essPaths.push([[X.bus, cz + 2], [X.bus, feed], [x - 10, feed], [x - 10, z], [x - 7.5, z]]);
      }
      add('mv_skid', skids, Y); add('bess_container', cont, Y);
    }
    const fence: Placement[] = [], poles: Placement[] = [];
    const nx = Math.floor(yard.w / 6), nz = Math.floor(yard.d / 6);
    for (let i = 0; i < nx; i++) { const x = (i + 0.5) * 6 - nx * 3; fence.push({ x, z: -nz * 3 }); if (Math.abs(i - nx * 0.42) > 1) fence.push({ x, z: nz * 3 }); }
    for (let i = 0; i < nz; i++) { const z = (i + 0.5) * 6 - nz * 3; fence.push({ x: -nx * 3, z, ry: Math.PI / 2 }, { x: nx * 3, z, ry: Math.PI / 2 }); }
    for (const x of [-0.47, -0.16, 0.16, 0.47]) for (const z of [-0.47, 0.47]) poles.push({ x: x * yard.w, z: z * yard.d, ry: z > 0 ? Math.PI : 0 });
    add('fence', fence, Y); add('light_pole', poles, Y);
    // 나무: 어레이·설비와 겹치지 않고, 패널 남쪽에서 그늘을 드리우지 않는 자리에만 심는다
    const r = rng(11), trees: Placement[] = [], bear = ((plant.lineBearing ?? 0) * Math.PI) / 180, p0 = yardToWorld(yard, yard.w / 2 + 40, cz);
    const clear = (x: number, z: number) => {
      for (const b of blocks) {
        if (Math.abs(x - b.station[0]) < 17 && Math.abs(z - b.station[1]) < 6) return false;
        if (Math.abs(x - b.x) > b.w / 2 + 20 || Math.abs(z - b.z) > b.d / 2 + 20) continue;
        for (const [tx, tz] of b.tables) if (Math.abs(x - tx) < TABLE_W / 2 + 4 && z > tz - SLOPE / 2 - 3 && z < tz + SLOPE / 2 + 12) return false;
      }
      for (let i = 0; i < 5; i++) if (Math.hypot(x - p0[0] - Math.sin(bear) * i * 230, z - p0[1] + Math.cos(bear) * i * 230) < 9) return false;
      return true;
    };
    for (let i = 0; i < 400 && !layout.mapped && trees.length < 40; i++) {
      const s = r() < 0.5 ? -1 : 1, x = (r() - 0.5) * yard.w, z = s * (yard.d / 2 + 13 + r() * 9), [wx, wz] = yardToWorld(yard, x, z);
      if (clear(wx, wz) && trees.every((t) => Math.hypot(t.x - x, t.z - z) > 4)) trees.push({ x, z, s: 0.8 + r() * 0.6, ry: r() * 6 });
    }
    add('tree', trees, Y);
    this.trees = trees.map((t) => yardToWorld(yard, t.x, t.z));

    // ── 송전선
    const real = plant.line?.pts.map((p) => layout.frame.toLocal(...p)), join = plant.line?.join ?? 0, th = ((plant.lineBearing ?? 0) * Math.PI) / 180;
    const dir: P2 = [Math.sin(th), -Math.cos(th)], [hx, hz] = yardToWorld(yard, X.hv + 12, cz);
    // 보통은 부지 동쪽 바깥에서 시작하고, 서쪽으로 뻗는 선로는 부지를 되돌아 넘지 않게 개폐 설비에서 곧장 나간다
    let [px0, pz0] = yardToWorld(yard, yard.w / 2 + 40, cz);
    if (dir[0] * Math.cos(yard.rot) - dir[1] * Math.sin(yard.rot) < 0) for (let d = 40; d < 400; d += 8) { px0 = hx + dir[0] * d; pz0 = hz + dir[1] * d; if (this.isFree(px0, pz0, 20)) break; }
    const ry = Math.atan2(Math.cos(th), Math.sin(th));
    // 철탑은 어레이·변압기·변전소를 피해, 계획 위치에서 가장 가까운 빈자리에 세운다
    const py: Placement[] = real ? real.map(([x, z]) => ({ x, z, ry })) : (plant.lineBearing === null ? [] : [0, 1, 2, 3, 4]).map((i) => {
      const x0 = px0 + dir[0] * i * 230, z0 = pz0 + dir[1] * i * 230;
      for (let d = 0; d <= 160; d += 8) for (let k = 0; k < (d ? 16 : 1); k++) { const x = x0 + Math.cos((k * Math.PI) / 8) * d, z = z0 + Math.sin((k * Math.PI) / 8) * d; if (this.isFree(x, z, 5.5)) return { x, z, ry }; }
      return { x: x0, z: z0, ry };
    });
    this.pylons = py.map((p) => [p.x, p.z]);
    add('pylon', py);
    const seg: number[] = [], sag = (a: THREE.Vector3, b: THREE.Vector3, d: number, out: THREE.Vector3[]) => {
      let p = a.clone(); if (!out.length) out.push(p);
      for (let i = 1; i <= 18; i++) { const t = i / 18, q = a.clone().lerp(b, t); q.y -= d * 4 * t * (1 - t); seg.push(p.x, p.y, p.z, q.x, q.y, q.z); out.push(q); p = q; }
    };
    const wires: { pts: THREE.Vector3[]; phase: number }[] = [];
    const arm = (p: Placement, h: number, off: number) => new THREE.Vector3(p.x - dir[1] * off, h, p.z + dir[0] * off);
    const arms = [[25.2, 6.4], [30.7, 5.6], [36.2, 4.8]];
    const span = (i: number) => Math.min(14, Math.max(1.5, (Math.hypot(py[i + 1].x - py[i].x, py[i + 1].z - py[i].z) / 230) * 7)); // 경간이 길수록 더 처진다
    if (py.length) arms.forEach(([h, o], k) => [-1, 1].forEach((s) => {
      const pts: THREE.Vector3[] = []; wires.push({ pts, phase: k / 3 }); // 위·가운데·아래 완금 = 3상, 좌우 = 2회선
      sag(new THREE.Vector3(hx, 7.6, hz + (k - 1) * 3), arm(py[join], h, o * s), 1.5, pts);
      const main: THREE.Vector3[] = join ? [] : pts; if (join) wires.push({ pts: main, phase: k / 3 }); // 중간 철탑에 붙으면 본선은 따로 그린다
      for (let i = 0; i < py.length - 1; i++) sag(arm(py[i], h, o * s), arm(py[i + 1], h, o * s), real ? span(i) : 7, main);
    }));
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    g.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#4d5459' })));

    // ── 흐름선 경로
    const W = (x: number, z: number) => yardToWorld(yard, x, z), tx = layout.trunkX;
    // 간선이 부지 서쪽이면 바로, 동쪽이면 변전소 앞 도로를 돌아 인입반으로 들어간다
    const front = yard.d / 2 + 8, entry = tx < W(L, cz)[0] ? W(L - 10, cz) : W(yard.w / 2 + 8, front), rows = new Map<number, Block[]>();
    blocks.forEach((b) => rows.set(b.row, [...(rows.get(b.row) ?? []), b]));
    const paths: P2[][] = []; let zmin = entry[1], zmax = entry[1];
    // 변전소를 가로지르게 되는 블록은 변전소 앞 도로로 바로 붙인다
    const local = (x: number, z: number) => { const c = Math.cos(yard.rot), s = Math.sin(yard.rot), dx = x - yard.x, dz = z - yard.z; return [dx * c - dz * s, dx * s + dz * c]; };
    const crosses = (b: Block) => { for (let i = 0; i <= 30; i++) { const [x, z] = local(b.station[0] + ((tx - b.station[0]) * i) / 30, b.station[1]); if (Math.abs(x) < yard.w / 2 && Math.abs(z) < yard.d / 2 + 6) return true; } return false; };
    const over = Math.abs(tx - yard.x) < yard.w / 2 + 6, back = yard.z - front;
    for (const all of rows.values()) {
      const bs = all.filter((b) => !crosses(b));
      for (const b of all) if (!bs.includes(b)) {
        const [lx, lz] = local(...b.station), north = over && lz < 0;
        if (north) zmin = Math.min(zmin, back - 1);
        // 간선이 부지 바깥에 있고 스테이션이 북쪽이면 부지 옆으로 돌아 남쪽 도로에 붙인다
        const side = tx > yard.x ? yard.w / 2 + 8 : L - 10;
        if (!north && lz < 0) paths.push([b.station, W(lx, Math.min(lz, -front)), W(side, Math.min(lz, -front)), W(side, front)]);
        else paths.push([b.station, W(Math.max(L - 10, Math.min(north ? tx - yard.x : yard.w / 2, lx)), north ? -front : front)]);
      }
      if (!bs.length) continue;
      const rz = Math.min(...bs.map((b) => b.station[1])) ;
      zmin = Math.min(zmin, rz); zmax = Math.max(zmax, rz);
      const a = Math.min(...bs.map((b) => b.station[0])), c = Math.max(...bs.map((b) => b.station[0]));
      if (a < tx) paths.push([[a, rz], [tx, rz]]);
      if (c > tx) paths.push([[c, rz], [tx, rz]]);
      for (const b of bs) if (b.station[1] - rz > 2) paths.push([b.station, [b.station[0], rz]]);
    }
    if (over && zmin < back) paths.push([[tx, zmin], [tx, back], W(L - 10, -front), W(L - 10, cz), W(X.inc, cz)]); // 부지 북쪽으로 우회
    else if (zmin < entry[1]) paths.push([[tx, zmin], [tx, entry[1]]]);
    if (zmax > entry[1]) paths.push([[tx, zmax], [tx, entry[1]]]);
    if (!over || zmax > entry[1]) paths.push(tx < W(L, cz)[0] ? [[tx, entry[1]], entry, W(X.inc, cz)] : [[tx, entry[1]], entry, W(L - 10, front), W(L - 10, cz), W(X.inc, cz)]);
    if (layout.mapped) { // 실제 도로를 따라 온 집전선을 변전소 울타리 안 인입반까지 잇는다
      paths.length = 0; paths.push(...layout.feeders);
      const e = layout.feeders.reduce((a, f) => (Math.hypot(f[f.length - 1][0] - yard.x, f[f.length - 1][1] - yard.z) < Math.hypot(a[0] - yard.x, a[1] - yard.z) ? f[f.length - 1] : a), [1e9, 1e9] as P2);
      const lz = local(...e)[1], s = Math.abs(lz) < yard.d / 2 ? 0 : Math.sign(lz) * (yard.d / 2 + 4), n = local(...e)[0] > 0 && !s ? 1 : 0;
      paths.push([e, ...(n ? [W(yard.w / 2 + 4, front), W(L + 6, front)] : s ? [W(L + 6, s)] : []), W(L + 6, cz), W(X.inc, cz)]);
    }
    this.power = new Flow(paths, FLOW.power, { wave: true });
    this.tail = new Flow([[W(X.inc, cz), W(X.bus, cz), W(X.sw, cz), W(X.tr1, cz), W(X.tr2, cz), W(X.hv, cz), W(X.hv + 12, cz)]], FLOW.power, { wave: true, scale: 0.8 });
    this.wires = new WireFlow(wires, FLOW.line);
    const off = (p: P2[]): P2[] => p.map(([x, z]) => [x + 3.2, z + 2.6]).reverse() as P2[];
    this.scada = new Flow([...paths.map(off), [W(ctl.x, ctl.z), W(L - 8, ctl.z)], [W(ctl.x, ctl.z), W(ctl.x + 20, ctl.z), W(ctl.x + 20, cz + 5), W(X.tr2, cz + 5)]], FLOW.data, { look: 'data' });
    g.add(this.power.mesh, this.tail.mesh, this.wires.mesh, this.scada.mesh);
    if (plant.essMWh) {
      const w = (ps: P2[][]) => ps.map((p) => p.map(([x, z]) => W(x, z)));
      this.ess = new Flow(w(essPaths), FLOW.power, { scale: 0.5 }); this.dc = new Flow(w(dcPaths), FLOW.dc, { scale: 0.5 });
      g.add(this.ess.mesh, this.dc.mesh);
    }

    // ── 설비 이름표
    const tag = (text: string, x: number, z: number, y: number, pri: number, min: number, max = 30, eq?: string, n = 0) => { const p = W(x, z); this.tags.push({ text, x: p[0], z: p[1], y, pri, min, max, eq, n }); };
    tag(plant.essMWh ? '변전소 · ESS' : '변전소', 0, 0, 16, 1, 13.6, 16);
    tag('인입반 22.9 kV', X.inc, cz, 5, 3, 16.6, 30, 'switchboard'); tag('모선 22.9 kV', X.bus, cz, 4, 4, 17, 30, 'switchboard', 2); tag('배전반', X.sw, cz, 5, 5, 17, 30, 'switchboard', 3);
    tag('주변압기 22.9/154 kV', X.tr1, cz, 9, 2, 16, 30, 'main_transformer'); tag('고압 개폐·보호·계량', X.hv, cz, 12, 2, 16, 30, 'hv_switchgear');
    tag('관제동 (SCADA)', ctl.x, ctl.z, 9, 2, 16, 30, 'control_room'); tag('기상관측장비', wst.x, wst.z, 8, 4, 16.6);
    if (plant.essMWh) { tag('BESS 컨테이너', cont[17].x, cont[17].z, 6, 2, 16, 30, 'bess_container', 17); tag('MV 스키드', skids[6].x, skids[6].z, 5, 3, 16.6, 30, 'mv_skid', 6); }
    if (py.length) this.tags.push({ text: plant.line?.label ?? '송전선로 154 kV', x: py[join].x, z: py[join].z, y: 48, pri: 2, min: 15, max: 30 });
    const glass = A.control_room.find((p) => p.mat.name === 'ST_glass'); this.night = glass?.mat;
    g.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    g.updateMatrixWorld(true);
  }

  /** (x, z)를 중심으로 반경 r 안에 어레이·변압기·변전소가 없는지 */
  private isFree(x: number, z: number, r: number) {
    const { blocks, yard, slope } = this.layout, c = Math.cos(yard.rot), s = Math.sin(yard.rot), dx = x - yard.x, dz = z - yard.z;
    if (Math.abs(dx * c - dz * s) < yard.w / 2 + r && Math.abs(dx * s + dz * c) < yard.d / 2 + r) return false;
    return blocks.every((b) => Math.hypot(b.station[0] - x, b.station[1] - z) > r + 6 && (Math.abs(x - b.x) > b.w / 2 + r || Math.abs(z - b.z) > b.d / 2 + r || b.tables.every(([tx, tz, sx, ry]) => {
      const u = Math.cos(ry), v = Math.sin(ry), ax = x - tx, az = z - tz;
      return Math.abs(ax * u - az * v) > (TABLE_W / 2) * sx + r || Math.abs(ax * v + az * u) > slope / 2 + r;
    })));
  }

  /** 추적식 어레이를 태양 각도에 맞춰 돌린다. 바뀌었으면 true */
  track(deg: number) {
    if (!this.rot.length || Math.abs(deg - this.angle) < 0.25) return false;
    this.angle = deg;
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), T = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (deg * Math.PI) / 180), P = new THREE.Vector3(), S = new THREE.Vector3(), U = new THREE.Vector3(0, 1, 0);
    for (const { m, b } of this.rot) {
      b.tables.forEach(([x, z, sx, ry, sz, sy], i) => m.setMatrixAt(i, M.compose(P.set(x, AXIS_H, z), Q.setFromAxisAngle(U, ry).multiply(T), S.set(sx, sy, sz))));
      m.instanceMatrix.needsUpdate = true;
    }
    return true;
  }

  /** 선택되지 않은 옆 단지는 반투명하게 그린다. 재질은 단지끼리 함께 쓰므로 복제본으로 바꿔 끼운다 */
  private dim = false; private faded = new Map<THREE.Material, THREE.Material>(); private solid = new Map<THREE.Mesh, { mat: THREE.Material; cast: boolean }>();
  private look(m: THREE.Material) {
    if (!this.dim) return m;
    let f = this.faded.get(m);
    if (!f) { f = m.clone(); f.onBeforeCompile = m.onBeforeCompile; f.customProgramCacheKey = m.customProgramCacheKey; f.transparent = true; f.opacity = m.opacity * FADE; this.faded.set(m, f); }
    return f;
  }
  fade(on: boolean) {
    if (on === this.dim) return;
    this.dim = on;
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o === this.catcher || o.material instanceof THREE.ShaderMaterial) return;
      if (!this.solid.has(o)) this.solid.set(o, { mat: o.material, cast: o.castShadow });
      const s = this.solid.get(o)!; o.material = this.look(s.mat); o.castShadow = s.cast && !on;
    });
  }

  /** 어레이 색: 실사 또는 데이터 색상 */
  paint(mode: Mode, color: (b: Block, i: number, out: THREE.Color) => void) {
    const c = new THREE.Color();
    this.pv.forEach((m, k) => {
      const b = this.layout.blocks[k];
      const mat = mode === 'real' ? this.realMat : this.dataMat, s = this.solid.get(m); if (s) s.mat = mat;
      m.material = this.look(mat);
      for (let i = 0; i < m.count; i++) { if (mode === 'real') c.setRGB(1, 1, 1); else color(b, i, c); m.instanceColor!.setXYZ(i, c.r, c.g, c.b); }
      m.instanceColor!.needsUpdate = true;
    });
  }
  setNight(k: number) { if (this.night) { this.night.emissive.set('#ffd08a'); this.night.emissiveIntensity = k * 1.6; } }
}
