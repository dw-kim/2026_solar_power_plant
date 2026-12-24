// MapLibre 커스텀 레이어: 지도와 같은 WebGL 컨텍스트에서 three.js로 발전소를 그린다
import * as THREE from 'three';
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import type { Block, Layout } from '../layout';
import type { Sun } from '../sun';
import { loadAssets, type Assets } from './assets';
import { Flash } from './flash';
import { shadeK, SiteView } from './site';
import { Sky } from './sky';

const R = Math.PI / 180;
export const MIN_ZOOM = 13;
export const sunDir = (s: Sun) => new THREE.Vector3(Math.cos(s.alt * R) * Math.sin(s.az * R), Math.sin(s.alt * R), -Math.cos(s.alt * R) * Math.cos(s.az * R));
const DUSK = new THREE.Color('#d9a3a0');
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class SolarLayer implements CustomLayerInterface {
  id = 'solar-3d'; type = 'custom' as const; renderingMode = '3d' as const;
  view: SiteView | null = null;
  /** 지금 단지와 함께 그리는 옆 단지 */ beside: SiteView[] = [];
  /** 옆 단지를 찾는 함수 */ neighbors: (l: Layout) => Layout[] = () => [];
  dist = 1000; flash = new Flash();
  flow = { on: true, gen: 0, ess: 0, grid: 0 };
  onSite: () => void = () => {};
  private map!: MlMap; private renderer!: THREE.WebGLRenderer; private assets?: Assets;
  private scene = new THREE.Scene(); private cam = new THREE.PerspectiveCamera(); private vp = new THREE.Matrix4();
  private light = new THREE.DirectionalLight('#fff', 3); private hemi = new THREE.HemisphereLight('#bcd3ee', '#6b6a55', 0.5);
  private views = new Map<string, SiteView>(); private want: Layout | null = null;
  private angle = 0; private picked: { block: Block; table: number } | null = null;
  private sun: Sun = { alt: 30, az: 180 }; private beam = 1; private envAlt = 999; private envRT?: THREE.WebGLRenderTarget;
  private pmrem!: THREE.PMREMGenerator; private sky = new Sky(); private cloud = 0.3;
  private shadowKey = ''; private pick: THREE.LineSegments; private hover: THREE.LineSegments; private t0 = performance.now();
  still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor() {
    const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(24, 1.9, 4.3).translate(0, 1.55, 0));
    const mk = (c: string) => { const l = new THREE.LineSegments(box, new THREE.LineBasicMaterial({ color: c, depthTest: false, toneMapped: false })); l.visible = false; l.renderOrder = 20; return l; };
    this.pick = mk('#ffc94d'); this.hover = mk('#ffffff');
    this.scene.add(this.light, this.light.target, this.hemi, this.pick, this.hover, this.flash.group);
  }

  onAdd(map: MlMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true }));
    r.autoClear = false; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false;
    const L = this.light; L.castShadow = true; L.shadow.mapSize.set(4096, 4096); L.shadow.camera.near = 10; L.shadow.camera.far = 4200;
    this.pmrem = new THREE.PMREMGenerator(r);
    loadAssets('/models/solar-assets.glb').then((a) => { this.assets = a; this.ensure(); }).catch((e) => console.error('3D 에셋 로드 실패', e));
  }

  setSite(l: Layout | null) { if (this.want?.plant.id !== l?.plant.id) { this.want = l; this.ensure(); } }
  private ensure() {
    if (!this.assets || !this.want) return;
    const A = this.assets, get = (l: Layout) => {
      let o = this.views.get(l.plant.id);
      if (!o) { o = new SiteView(l, A); this.views.set(l.plant.id, o); this.scene.add(o.group); }
      return o;
    };
    const v = get(this.want), f = this.want.frame; this.beside = this.neighbors(this.want).map(get);
    this.views.forEach((o) => {
      o.group.visible = o === v || this.beside.includes(o); if (!o.group.visible) return;
      // 좌표 원점은 지금 단지이므로 옆 단지는 떨어진 만큼 옮겨 놓는다
      const [x, z] = f.toLocal(o.layout.frame.lon, o.layout.frame.lat); o.group.position.set(x, 0, z); o.group.updateMatrix(); o.group.updateMatrixWorld(true); o.catcher.visible = o === v; o.fade(o !== v);
    });
    this.view = v; for (const o of [v, ...this.beside]) o.track(this.angle); this.shadowKey = ''; this.select(null); this.onSite();
    this.map.triggerRepaint();
  }

  setSun(s: Sun, dni: number, track = 0, cloud = 30) {
    this.cloud = Math.min(1, cloud / 100);
    this.angle = track; if (this.view?.track(track)) { this.shadowKey = ''; this.mark(this.pick, this.picked); }
    this.sun = s; this.beam = Math.max(0.38, Math.min(1, dni / 650));
    this.map?.triggerRepaint();
  }

  private applySun() {
    const { alt } = this.sun, d = sunDir(this.sun), day = smooth(-6, 8, alt), warm = 1 - smooth(2, 22, alt);
    this.light.color.setRGB(1, 0.95 - 0.36 * warm, 0.86 - 0.62 * warm);
    this.light.intensity = 4.4 * smooth(-0.8, 7, alt) * this.beam;
    this.hemi.color.set('#bcd3ee').lerp(DUSK, warm * day); this.hemi.intensity = 0.55 * (1 - day) + 0.1 + 0.75 * day * (1.35 - 0.5 * this.beam);
    this.scene.environmentIntensity = 0.75;
    shadeK.value = smooth(0.2, 4, alt) * Math.min(1, this.beam + 0.25);
    for (const o of [this.view, ...this.beside]) o?.setNight(1 - smooth(-4, 4, alt));
    this.sky.set(d, alt, this.cloud);
    if (Math.abs(alt - this.envAlt) > (alt < 12 ? 0.4 : 1.2) || !this.envRT) {
      this.envAlt = alt;
      const old = this.envRT; this.envRT = this.sky.envMap(this.pmrem); this.scene.environment = this.envRT.texture; old?.dispose();
    }
    return d;
  }

  /** 화면에 보이는 영역에 맞춰 그림자 카메라를 맞추고, 바뀌었을 때만 섀도맵을 다시 그린다 */
  private fitShadow(d: THREE.Vector3, cx: number, cz: number, fwd: THREE.Vector3) {
    const r = Math.pow(1.22, Math.ceil(Math.log(Math.min(1150, Math.max(38, this.dist * 0.85))) / Math.log(1.22)));
    const texel = (2 * r) / 4096, c = new THREE.Vector3(cx + fwd.x * r * 0.35, 0, cz + fwd.z * r * 0.35);
    const z = d.clone(), x = new THREE.Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x);
    const a = Math.round(c.dot(x) / texel) * texel, b = Math.round(c.dot(y) / texel) * texel;
    c.copy(x).multiplyScalar(a).addScaledVector(y, b);
    const L = this.light, sc = L.shadow.camera;
    L.target.position.copy(c); L.position.copy(c).addScaledVector(d, 2100);
    L.target.updateMatrixWorld(); L.updateMatrixWorld();
    if (sc.right !== r) { sc.left = sc.bottom = -r; sc.right = sc.top = r; sc.updateProjectionMatrix(); }
    L.shadow.bias = -0.000025; L.shadow.normalBias = Math.max(0.02, texel * 1.1);
    const key = [a, b, r, d.x.toFixed(4), d.y.toFixed(4), this.view?.structs[0]?.visible, this.view?.layout.plant.id].join();
    if (key !== this.shadowKey) { this.shadowKey = key; this.renderer.shadowMap.needsUpdate = true; }
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
    const v = this.view, map = this.map;
    if (!v || map.getZoom() < MIN_ZOOM) return;
    const f = v.layout.frame;
    // 로컬(m) → 머케이터[0..1] → 클립
    const m = new THREE.Matrix4().set(f.s, 0, 0, f.o.x, 0, 0, f.s, f.o.y, 0, f.s, 0, 0, 0, 0, 0, 1);
    this.vp.fromArray(Array.from(args.defaultProjectionData.mainMatrix as ArrayLike<number>)).multiply(m);
    // 스페큘러·환경 반사가 맞도록 실제 카메라 위치를 분리해 준다
    const c = map.getCenter(), [cx, cz] = f.toLocal(c.lng, c.lat), p = map.getPitch() * R, b = map.getBearing() * R;
    this.dist = (0.5 * map.getCanvas().clientHeight) / Math.tan(args.fov / 2) / (512 * 2 ** map.getZoom() * f.s);
    const fwd = new THREE.Vector3(Math.sin(b), 0, -Math.cos(b)), cam = this.cam;
    cam.position.set(cx, 0, cz).addScaledVector(fwd, -Math.sin(p) * this.dist); cam.position.y = Math.cos(p) * this.dist;
    cam.up.copy(fwd).multiplyScalar(Math.cos(p)).setY(Math.sin(p)); cam.lookAt(cx, 0, cz); cam.updateMatrixWorld(true);
    cam.projectionMatrix.multiplyMatrices(this.vp, cam.matrixWorld);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    const near = this.dist < 900, shown = [v, ...this.beside];
    const T = (performance.now() - this.t0) / 1000, F = this.flow;
    for (const v of shown) {
      const on = F.on && v === this.view ? 1 : 0; // 계통 흐름은 선택된 단지에만 그린다
      v.structs.forEach((s) => (s.visible = near));
      v.power.update(T, this.dist, on * Math.min(1, F.gen * 6), 1);
      v.tail.update(T, this.dist, on * Math.min(1, F.grid * 6), 1);
      v.wires.update(T, on * Math.min(1, F.grid * 6));
      v.scada.update(T, this.dist, on * (this.dist < 1500 ? 0.75 : 0), 1);
      v.ess?.update(T, this.dist, on * Math.min(1, Math.abs(F.ess) * 6), F.ess >= 0 ? 1 : -1);
      v.dc?.update(T, this.dist, on * Math.min(1, Math.abs(F.ess) * 6), F.ess >= 0 ? 1 : -1);
    }

    const flashing = this.flash.update(v, this.still);
    const r = this.renderer, cv = map.getCanvas();
    r.resetState(); r.setRenderTarget(null);
    // MapLibre는 3D 레이어에 축소된 depthRange를 남긴다. 그대로 두면 섀도맵 깊이가 어긋나 패널이 스스로를 가린다
    gl.depthRange(0, 1);
    r.clearDepth(); // 위성사진 레이어가 남긴 깊이값에 모델이 가려지지 않게 비운다 (수직으로 내려다볼 때 사라지던 원인)
    const sun = this.applySun();
    r.setViewport(0, 0, cv.width, cv.height);
    this.sky.draw(r, cam, smooth(13, 14.4, map.getZoom()), this.still ? 0 : T);
    this.fitShadow(sun, cx, cz, fwd.multiplyScalar(Math.sin(p)));
    r.render(this.scene, cam);
    r.resetState();
    if ((flashing || (F.on && !this.still)) && !this.paused) map.triggerRepaint();
  }

  /** 내부 뷰어가 열려 있는 동안 지도 쪽 애니메이션을 멈춘다 */
  paused = false;
  /** 로컬 좌표 → 화면 px */
  project(x: number, y: number, z: number): [number, number] | null {
    const e = this.vp.elements, w = e[3] * x + e[7] * y + e[11] * z + e[15];
    if (w <= 0) return null;
    const c = this.map.getCanvas();
    return [((e[0] * x + e[4] * y + e[8] * z + e[12]) / w * 0.5 + 0.5) * c.clientWidth, (0.5 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w * 0.5) * c.clientHeight];
  }
  hit(px: number, py: number): { layout: Layout; block: Block; table: number; eq?: string; i?: number; n?: number } | null {
    if (!this.view || this.map.getZoom() < MIN_ZOOM) return null;
    const c = this.map.getCanvas(), rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((px / c.clientWidth) * 2 - 1, 1 - (py / c.clientHeight) * 2), this.cam);
    const shown = [this.view, ...this.beside], h = rc.intersectObjects(shown.flatMap((v) => v.pv), false)[0];
    const e = this.map.getZoom() >= 16.3 ? rc.intersectObjects(shown.flatMap((v) => v.equip), false)[0] : undefined;
    const layout = shown.find((v) => { const o = (e && (!h || e.distance < h.distance) ? e : h)?.object as THREE.InstancedMesh; return v.pv.includes(o) || v.equip.includes(o); })?.layout; if (!layout) return null;
    const bl = layout.blocks;
    if (e && (!h || e.distance < h.distance)) {
      const eq = e.object.userData.eq as string, i = e.instanceId!, per = bl[0].invs.length;
      return { layout, block: bl[eq === 'unit_transformer' ? i : eq === 'string_inverter' ? Math.floor(i / per) : 0], table: -1, eq, n: (e.object.userData.base as number) + i, i: eq === 'string_inverter' ? i % per : 0 };
    }
    return h ? { layout, block: bl[h.object.userData.block], table: h.instanceId! } : null;
  }
  private mark(l: THREE.LineSegments, s: { block: Block; table: number } | null) {
    l.visible = !!s; if (s) { const [x, z, sx, ry, sz, sy] = s.block.tables[s.table], tr = this.view?.layout.tracker; l.position.set(x, tr ? 0.35 : 0, z); l.scale.set(sx, sy, tr ? 0.7 : sz); l.rotation.y = ry; }
    this.map?.triggerRepaint();
  }
  select(s: { block: Block; table: number } | null) { this.picked = s; this.mark(this.pick, s); }
  hoverAt(s: { block: Block; table: number } | null) { if (!!s || this.hover.visible) this.mark(this.hover, s); }
}
