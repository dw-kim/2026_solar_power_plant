// 부지 경계 안에 어레이·블록·변전소 부지를 배치하는 순수 계산 (렌더링과 무관)
// 로컬 좌표: 원점 = 부지 중심, x = 동쪽(m), z = 남쪽(m)
import arrays from './arrays.json';
import type { Plant } from './plants';

export const TABLE_W = 24.6, SLOPE = 4.2, PITCH = 7.6;
const COLS = 6, ROWS = 14, NS_ROAD = 9, EW_ROAD = 15;
const BW = COLS * TABLE_W + NS_ROAD, BD = ROWS * PITCH + EW_ROAD;
export const INV_PER_BLOCK = 8;

const RAD = Math.PI / 180;
export function mercator(lon: number, lat: number) {
  return { x: (180 + lon) / 360, y: (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360 };
}
export class Frame {
  o: { x: number; y: number };
  s: number;
  constructor(public lon: number, public lat: number) {
    this.o = mercator(lon, lat);
    this.s = 1 / (2 * Math.PI * 6371008.8 * Math.cos(lat * RAD));
  }
  toLocal(lon: number, lat: number): P2 { const m = mercator(lon, lat); return [(m.x - this.o.x) / this.s, (m.y - this.o.y) / this.s]; }
  toLngLat([x, z]: P2): [number, number] {
    const mx = this.o.x + x * this.s, my = this.o.y + z * this.s;
    return [mx * 360 - 180, (360 / Math.PI) * Math.atan(Math.exp((180 - my * 360) * RAD)) - 90];
  }
}
export type P2 = [number, number];
/** 어레이 1기: 중심 x, z, 길이 배율, 회전(rad), 경사면 배율, 높이 배율 */
export type Table = [x: number, z: number, sx: number, ry: number, sz: number, sy: number];
export interface Spot { x: number; z: number; ry: number }

export type Fault = 'none' | 'trip' | 'string' | 'soil';
export interface Block {
  i: number; name: string; x: number; z: number; w: number; d: number; station: P2;
  tables: Table[]; /** 패널 면적 비중 */ area: number; stationRy: number; invs: Spot[]; factor: number; soil: number; fault: Fault; faultInv: number; inv: number[]; cleaned: number; row: number;
}
export interface Yard { compact: boolean; x: number; z: number; w: number; d: number; rot: number }
export interface Layout {
  plant: Plant; frame: Frame; rings: P2[][]; blocks: Block[]; tableCount: number; areaM2: number; yard: Yard;
  bounds: [number, number, number, number]; avgFactor: number; trunkX: number;
  /** 위성영상에서 판독한 배치인지 */ mapped: boolean; feeders: P2[][]; tracker: boolean; pitch: number; slope: number; pvArea: number;
}

const inRing = (r: P2[], x: number, z: number) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
};
export function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** 부지 로컬(변전소) → 단지 로컬 */
export function yardToWorld(y: Yard, x: number, z: number): P2 {
  const c = Math.cos(y.rot), s = Math.sin(y.rot);
  return [y.x + x * c + z * s, y.z - x * s + z * c];
}

// ── 위성영상 판독 배치 (arrays.json: 좌표는 줌 18 영상 픽셀, o·e는 (0,0)·(1000,1000) 픽셀의 경위도)
interface Mapped { o: P2; e: P2; pitch: number; depth: number[]; ns: boolean; seg: number[]; stations: { p: P2[]; r: number; s: number }[]; feeders: P2[][] }
const toLocal = (A: Mapped, f: Frame) => { const a = f.toLocal(...A.o), b = f.toLocal(...A.e); return (x: number, y: number): P2 => [a[0] + ((b[0] - a[0]) * x) / 1000, a[1] + ((b[1] - a[1]) * y) / 1000]; };
function mappedBlocks(A: Mapped, frame: Frame, tilt: number, blocked: (x: number, z: number) => boolean) {
  const L = toLocal(A, frame), D0 = A.ns ? 2.9 : SLOPE * Math.cos((tilt === 12 ? 12 : 20) * RAD), T0 = tilt === 12 ? 12 : 20;
  // 열을 어레이 길이로 나눈다. end: 열의 끝(도로 쪽)에 있는 어레이의 바깥 방향
  interface T { t: Table; set: number; end: P2 | null }
  const all: T[] = [];
  for (let i = 0; i < A.seg.length; i += 5) {
    const a = L(A.seg[i], A.seg[i + 1]), b = L(A.seg[i + 2], A.seg[i + 3]), set = A.seg[i + 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(len / TABLE_W)), sz = A.depth[set] / D0, ry = -Math.atan2(b[1] - a[1], b[0] - a[0]), u: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const sy = A.ns ? 1 : (sz * Math.tan(tilt * RAD)) / Math.tan(T0 * RAD);
    // 남북 열은 북쪽 끝이 +X가 되도록 돌려, 회전축 양의 방향이 동쪽 기울기가 되게 한다
    for (let k = 0; k < n; k++) { const f = (k + 0.5) / n; all.push({ t: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, len / n / TABLE_W, A.ns ? ry + Math.PI : ry, sz, sy], set, end: k === 0 ? [-u[0], -u[1]] : k === n - 1 ? u : null }); }
  }
  // 변전소 부지·변압기 자리에 걸치거나 서로 겹치게 판독된 어레이는 뺀다
  const pads = A.stations.flatMap((s) => s.p.map((q) => ({ q: L(...q), h: Math.abs(Math.sin(s.r * RAD)) > 0.5 ? [1.9, 3.7] : [3.7, 1.9] })));
  const ext = (a: T): P2 => { const l = 11.9 * a.t[2], d = A.depth[a.set] / 2; return A.ns ? [d, l] : [l, d]; }, kept = new Map<string, T[]>();
  for (let i = all.length - 1; i >= 0; i--) {
    const a = all[i], [x, z] = a.t, [w, d] = ext(a), near: T[] = [];
    for (const dx of [-30, 0, 30]) for (const dz of [-30, 0, 30]) near.push(...(kept.get(`${Math.floor((x + dx) / 30)},${Math.floor((z + dz) / 30)}`) ?? []));
    if (blocked(x, z) || pads.some((p) => Math.abs(p.q[0] - x) < w + p.h[0] && Math.abs(p.q[1] - z) < d + p.h[1]) || near.some((o) => { const e = ext(o); return Math.abs(o.t[0] - x) < (w + e[0]) * (A.ns ? 0.8 : 1) - (A.ns ? 0 : 1) && Math.abs(o.t[1] - z) < (d + e[1]) * (A.ns ? 1 : 0.8) - (A.ns ? 1 : 0); })) { all.splice(i, 1); continue; }
    const k = `${Math.floor(x / 30)},${Math.floor(z / 30)}`; kept.set(k, [...(kept.get(k) ?? []), a]);
  }
  const cell = new Map<string, T[]>(), key = (x: number, z: number) => `${Math.floor(x / 30)},${Math.floor(z / 30)}`;
  for (const a of all) { const k = key(a.t[0], a.t[1]); cell.set(k, [...(cell.get(k) ?? []), a]); }
  /** 어레이 위가 아닌 자리인지 */
  const free = (x: number, z: number) => [-30, 0, 30].every((dx) => [-30, 0, 30].every((dz) => (cell.get(key(x + dx, z + dz)) ?? []).every(({ t: [tx, tz, sx, ry], set }) => {
    const u = Math.cos(ry), v = Math.sin(ry), ax = x - tx, az = z - tz;
    return Math.abs(ax * u - az * v) > 11.9 * sx + 0.45 || Math.abs(ax * v + az * u) > A.depth[set] / 2 + 0.7;
  })));
  const sts = A.stations.map((s) => ({ ...s, p: s.p.map((q) => L(...q)) })), mine: T[][] = sts.map(() => []);
  for (const a of all) {
    let bi = 0, bd = Infinity;
    sts.forEach((s, i) => { if (s.s !== a.set) return; const c = s.p[s.p.length >> 1], d = Math.hypot(a.t[0] - c[0], a.t[1] - c[1]) / Math.sqrt(s.p.length); if (d < bd) { bd = d; bi = i; } });
    mine[bi].push(a);
  }
  const split = (ts: T[], n: number): T[][] => {
    if (n <= 1) return [ts];
    const rg = (k: 0 | 1) => { let a = Infinity, b = -Infinity; for (const x of ts) { a = Math.min(a, x.t[k]); b = Math.max(b, x.t[k]); } return b - a; }, ax = rg(0) > rg(1) ? 0 : 1, m = n >> 1;
    const s = [...ts].sort((p, q) => p.t[ax] - q.t[ax]), c = Math.round((s.length * m) / n);
    return [...split(s.slice(0, c), m), ...split(s.slice(c), n - m)];
  };
  return sts.flatMap((s, i) => {
    const parts = split(mine[i], s.p.length).filter((p) => p.length), rest = [...s.p];
    return parts.map((p) => {
      const xs = p.map((q) => q.t[0]), zs = p.map((q) => q.t[1]), half = (TABLE_W / 2) * p[0].t[2];
      const x0 = Math.min(...xs) - (A.ns ? 2 : half), x1 = Math.max(...xs) + (A.ns ? 2 : half), z0 = Math.min(...zs) - (A.ns ? half : 2), z1 = Math.max(...zs) + (A.ns ? half : 2), c: P2 = [(x0 + x1) / 2, (z0 + z1) / 2];
      const st = rest.splice(rest.reduce((b, q, k) => (Math.hypot(q[0] - c[0], q[1] - c[1]) < Math.hypot(rest[b][0] - c[0], rest[b][1] - c[1]) ? k : b), 0), 1)[0];
      // 인버터 순번대로 어레이를 묶고, 각 묶음에서 변압기에 가까운 열 끝에 스트링 인버터를 세운다
      const ax = A.ns ? 0 : 1; p.sort((a, b) => a.t[ax] - b.t[ax] || a.t[1 - ax] - b.t[1 - ax]);
      const invs = Array.from({ length: INV_PER_BLOCK }, (_, k): Spot => {
        const g = p.slice(Math.floor((k * p.length) / INV_PER_BLOCK), Math.max(Math.floor((k * p.length) / INV_PER_BLOCK) + 1, Math.floor(((k + 1) * p.length) / INV_PER_BLOCK))), near = (a: T, b: T) => Math.hypot(a.t[0] - st[0], a.t[1] - st[1]) - Math.hypot(b.t[0] - st[0], b.t[1] - st[1]);
        const spot = (q: T): Spot => { const u = q.end ?? [1, 0], h = (TABLE_W / 2) * q.t[2] + 0.9; return { x: q.t[0] + u[0] * h, z: q.t[1] + u[1] * h, ry: A.ns ? 0 : u[0] > 0 ? Math.PI / 2 : -Math.PI / 2 }; };
        const e = [g, p].flatMap((l) => l.filter((q) => q.end).sort(near)).map(spot);
        return e.find((q) => free(q.x, q.z) && Math.hypot(q.x - st[0], q.z - st[1]) > 5) ?? e[0] ?? spot(p[0]);
      });
      return { x: c[0], z: c[1], w: x1 - x0, d: z1 - z0, station: st, stationRy: s.r * RAD, tables: p.map((q) => q.t), area: p.reduce((a, q) => a + q.t[2] * A.depth[q.set], 0), invs };
    });
  });
}

export function buildLayout(plant: Plant, seed: number): Layout {
  const all = plant.rings.flat();
  const lons = all.map((p) => p[0]), lats = all.map((p) => p[1]);
  const frame = new Frame((Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2);
  const rings = plant.rings.map((r) => r.map((p) => frame.toLocal(p[0], p[1])));
  const xs = rings.flat().map((p) => p[0]), zs = rings.flat().map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const inside = (x: number, z: number) => rings.some((r) => inRing(r, x, z));
  const rectIn = (cx: number, cz: number, w: number, d: number) => {
    for (const fx of [-0.5, 0, 0.5]) for (const fz of [-0.5, 0, 0.5]) if (!inside(cx + fx * w, cz + fz * d)) return false;
    return true;
  };

  const compact = !!plant.yard?.compact;
  const yard: Yard = { compact, x: 0, z: 0, w: plant.essMWh ? 262 : compact ? 112 : 190, d: plant.essMWh ? 112 : compact ? 50 : 84, rot: 0 };
  if (plant.yard) {
    [yard.x, yard.z] = frame.toLocal(plant.yard.lon, plant.yard.lat);
    yard.rot = -plant.yard.rotDeg * RAD;
  } else {
    // 부지 안에서 남동쪽에 가장 가까운 빈 사각형
    let best = -Infinity;
    for (let x = x0; x <= x1; x += 20) for (let z = z0; z <= z1; z += 20) {
      const s = x * 0.6 + z;
      if (s > best && rectIn(x, z, yard.w + 24, yard.d + 24)) { best = s; yard.x = x; yard.z = z; }
    }
  }
  const nearYard = (x: number, z: number, mx: number, mz: number) => {
    const c = Math.cos(yard.rot), s = Math.sin(yard.rot), dx = x - yard.x, dz = z - yard.z;
    return Math.abs(dx * c - dz * s) < yard.w / 2 + mx && Math.abs(dx * s + dz * c) < yard.d / 2 + mz;
  };

  const r = rng(seed), blocks: Block[] = [];
  const extra = () => ({ fault: 'none' as Fault, faultInv: -1, factor: 1, soil: 0.965 + r() * 0.025, inv: Array.from({ length: INV_PER_BLOCK }, () => 0.975 + r() * 0.025), cleaned: 6 + Math.floor(r() * 60) });
  const A = (arrays as unknown as Record<string, Mapped>)[plant.id];
  let tableCount = 0, row = 0, prev: P2[] = [];
  if (A) for (const u of mappedBlocks(A, frame, plant.tiltDeg, (x, z) => nearYard(x, z, 13, 4))) { blocks.push({ ...u, i: 0, name: '', row: 0, ...extra() }); tableCount += u.tables.length; }
  else for (let z = z0 + 4; z < z1; z += BD, row++) {
    const cells: P2[][] = [];
    for (let x = x0 + 4; x < x1; x += BW) {
      const tables: P2[] = [];
      for (let i = 0; i < ROWS; i++) for (let j = 0; j < COLS; j++) {
        const tx = x + (j + 0.5) * TABLE_W, tz = z + EW_ROAD + (i + 0.5) * PITCH;
        if (rectIn(tx, tz, TABLE_W + 5, 9) && !nearYard(tx, tz, 26, 14)) tables.push([tx, tz]);
      }
      cells.push(tables);
    }
    // 자투리는 옆 블록에 합친다
    for (let i = 0; i < cells.length; i++) {
      if (!cells[i].length || cells[i].length >= 34) continue;
      const [a, b] = [cells[i - 1]?.length ?? 0, cells[i + 1]?.length ?? 0], j = a >= b ? i - 1 : i + 1;
      if (Math.max(a, b) > 0) { cells[j].push(...cells[i]); cells[i] = []; }
    }
    for (const tables of cells) {
      if (tables.length < 12) continue;
      const tx = tables.map((t) => t[0]), tz = tables.map((t) => t[1]);
      const ax = Math.min(...tx) - TABLE_W / 2, bx = Math.max(...tx) + TABLE_W / 2, az = Math.min(...tz) - PITCH / 2, bz = Math.max(...tz) + PITCH / 2;
      // 변전소 부지나 다른 어레이와 겹치지 않는 자리 중 블록 중앙에 가장 가까운 곳을 고른다
      const mid = (ax + bx) / 2, rowsZ = [...new Set(tz)].sort((a, b) => a - b);
      const free = (x: number, z: number) => !nearYard(x, z, 17, 5) && [...cells.flat(), ...prev].every((t) => Math.abs(t[0] - x) > TABLE_W / 2 + 15 || Math.abs(t[1] - z) > SLOPE / 2 + 3);
      let sx = mid, sz = az - EW_ROAD * 0.45, found = false;
      for (const rz of rowsZ) {
        const z = rz - PITCH / 2 - EW_ROAD * 0.45;
        const c = tables.filter((t) => t[1] === rz).flatMap((t) => [t[0], t[0] + TABLE_W / 2]).filter((x) => free(x, z)).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
        if (c.length) { sx = c[0]; sz = z; found = true; break; }
      }
      if (!found) console.warn('스테이션 자리를 찾지 못함', plant.id, blocks.length + 1);
      blocks.push({
        i: blocks.length, name: '', row, x: (ax + bx) / 2, z: (az + bz) / 2, w: bx - ax, d: bz - az, station: [sx, sz],
        tables: tables.map(([x, z]) => [x, z, 1, 0, 1, 1]), area: tables.length, stationRy: 0,
        invs: Array.from({ length: INV_PER_BLOCK }, (_, k) => { const h = INV_PER_BLOCK / 2, side = k < h ? -1 : 1; return { x: sx + side * (4.2 + (k < h ? h - k : k - h + 1) * 2.1), z: sz, ry: 0 }; }),
        ...extra(),
      });
      tableCount += tables.length;
    }
    prev = cells.flat();
  }
  blocks.forEach((b, i) => { b.i = i; b.name = 'B' + String(i + 1).padStart(2, '0'); });
  // 시뮬레이션 이상 상황 3종
  const pick = (k: number) => blocks[Math.floor(blocks.length * k)];
  const t = pick(0.31 + r() * 0.1), s = pick(0.55 + r() * 0.1), d = pick(0.8 + r() * 0.1);
  t.fault = 'trip'; t.faultInv = 3; t.inv[3] = 0;
  s.fault = 'string'; s.faultInv = 5; s.inv[5] *= 0.62;
  d.fault = 'soil'; d.soil = 0.885; d.cleaned = 148;
  let sum = 0, pvArea = 0;
  for (const b of blocks) {
    b.factor = b.soil * (b.inv.reduce((a, v) => a + v, 0) / INV_PER_BLOCK);
    sum += b.factor * b.area; pvArea += b.area;
  }
  let areaM2 = 0;
  for (const g of rings) { let a = 0; g.forEach((p, i) => { const q = g[(i + 1) % g.length]; a += p[0] * q[1] - q[0] * p[1]; }); areaM2 += Math.abs(a / 2); }
  // 집전 간선: 변전소에 가깝고 여러 블록 줄을 가로지르는 남북 도로
  const roads: number[] = [];
  for (let x = x0 + 4 - NS_ROAD / 2; x < x1 + BW; x += BW) roads.push(x);
  const span = [...new Set(blocks.map((b) => b.row))].map((k) => blocks.filter((b) => b.row === k)).map((g) => [Math.min(...g.map((b) => b.x - b.w / 2)), Math.max(...g.map((b) => b.x + b.w / 2))]);
  const score = (x: number) => (span.filter(([a, b]) => x > a - 5 && x < b + 5).length / span.length) * 3000 - Math.abs(x - yard.x);
  const trunkX = roads.reduce((a, b) => (score(b) > score(a) ? b : a));
  return { plant, frame, rings, blocks, tableCount, areaM2, yard, bounds: [x0, z0, x1, z1], avgFactor: sum / pvArea, trunkX, pvArea,
    mapped: !!A, feeders: A ? A.feeders.map((f) => f.map(([x, y]) => toLocal(A, frame)(x, y))) : [], tracker: !!A?.ns, pitch: A?.pitch ?? PITCH, slope: A ? A.depth[0] / Math.cos(plant.tiltDeg * RAD) : SLOPE };
}
