// "지도에서 보기"로 찾아간 설비를 몇 초 동안 깜박여 알려 준다
import * as THREE from 'three';
import type { Layout } from '../layout';
import type { Unit } from '../ui/tree';
import type { SiteView } from './site';

/** 깜박이는 시간과 주기 (초). 이동하는 2.8초를 포함한다 */
const LAST = 8.7, PERIOD = 0.9;

export class Flash {
  group = new THREE.Group();
  private want: { l: Layout; u: Unit } | null = null;
  private src: { m: THREE.InstancedMesh; i: number } | null = null; private t0 = 0;
  private fill = new THREE.MeshBasicMaterial({ color: '#ffc94d', transparent: true, toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  /** 다른 설비에 가려도 위치를 알 수 있게 테두리는 항상 위에 그린다 */
  private line = new THREE.LineBasicMaterial({ color: '#fff0b8', transparent: true, depthTest: false, toneMapped: false });
  private edges?: THREE.LineSegments; private M = new THREE.Matrix4();

  start(l: Layout, u: Unit) { this.clear(); this.want = { l, u }; }
  private clear() { this.want = this.src = null; this.group.clear(); this.edges?.geometry.dispose(); this.edges = undefined; }

  /** 멀리서 이동해 오면 단지가 늦게 만들어지므로, 단지가 그려지는 첫 프레임에 설비를 찾는다 */
  private find(v: SiteView, u: Unit) {
    const per = v.layout.blocks[0].invs.length, n = u.eq === 'string_inverter' ? u.b * per + u.k : u.eq === 'unit_transformer' ? u.b : u.n;
    const ms = u.eq === 'pv_module' ? [v.pv[u.b]] : v.equip.filter((m) => m.userData.eq === u.eq && n >= m.userData.base && n < m.userData.base + m.count);
    if (!ms.length) return false;
    this.src = { m: ms[0], i: u.eq === 'pv_module' ? u.i : n - ms[0].userData.base };
    const box = new THREE.Box3(), size = new THREE.Vector3(), c = new THREE.Vector3();
    for (const { geometry: g } of ms) { if (!g.boundingBox) g.computeBoundingBox(); box.union(g.boundingBox!); this.group.add(new THREE.Mesh(g, this.fill)); }
    box.getSize(size).addScalar(0.15); box.getCenter(c);
    const b = new THREE.BoxGeometry(size.x, size.y, size.z).translate(c.x, c.y, c.z);
    this.edges = new THREE.LineSegments(new THREE.EdgesGeometry(b), this.line); b.dispose(); this.group.add(this.edges);
    this.group.children.forEach((o) => { o.matrixAutoUpdate = false; o.renderOrder = 21; });
    return true;
  }

  /** 매 프레임 호출. 아직 깜박이는 중이면 true */
  update(v: SiteView, still: boolean) {
    if (!this.want) return false;
    this.group.visible = v.layout === this.want.l;
    if (!this.group.visible) return false;
    const now = performance.now() / 1000;
    if (!this.src) { if (!this.find(v, this.want.u)) { this.clear(); return false; } this.t0 = now; }
    const t = now - this.t0; if (t > LAST) { this.clear(); return false; }
    const { m, i } = this.src!, k = still ? 0.6 : 0.5 - 0.5 * Math.cos((t / PERIOD) * 2 * Math.PI); // 움직임 줄이기 설정이면 켜 둔 채로 보여 준다
    this.fill.opacity = k * 0.8; this.line.opacity = k;
    m.getMatrixAt(i, this.M).premultiply(m.matrixWorld); // 추적식 어레이는 도는 중일 수 있어 매번 읽는다
    this.group.children.forEach((o) => { o.matrix.copy(this.M); o.matrixWorldNeedsUpdate = true; });
    return true;
  }
}
