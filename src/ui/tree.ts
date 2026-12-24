// 단지의 모든 설비를 묶음별 트리로 보여 준다. 하위 항목은 펼칠 때 만든다 (어레이가 수천 기라 한 번에 만들지 않는다)
import { INV_PER_BLOCK, type Block, type Layout } from '../layout';
import type { EqId } from './interior';
import { badge } from './panel';

/** 설비 1대. b: 블록 번호, k: 인버터, i: 어레이, n: 변전소·ESS 설비의 순번 */
export interface Unit { eq: EqId; b: number; k: number; i: number; n: number }
export const invOf = (b: Block, i: number) => Math.min(INV_PER_BLOCK - 1, Math.floor((i / b.tables.length) * INV_PER_BLOCK));
const two = (n: number) => String(n + 1).padStart(2, '0');
export const PCS_N = 12, BESS_PER_PCS = 4;

export function unitName(l: Layout, u: Unit, short = false): string {
  const b = l.blocks[u.b].name;
  switch (u.eq) {
    case 'pv_module': return short ? `어레이 ${u.i + 1}` : `${b} 어레이 ${u.i + 1} 태양광 모듈`;
    case 'string_inverter': return short ? `INV-${u.k + 1}` : `${b} INV-${u.k + 1} 스트링 인버터`;
    case 'unit_transformer': return short ? '유닛 변압기' : `${b} 유닛 변압기`;
    case 'mv_skid': return short ? `PCS-${two(u.n)}` : `PCS-${two(u.n)} 승압 스키드`;
    case 'bess_container': { const c = `BESS-${two(Math.floor(u.n / BESS_PER_PCS))}-${(u.n % BESS_PER_PCS) + 1}`; return short ? c : `${c} 배터리 컨테이너`; }
    case 'main_transformer': return `주변압기 ${u.n + 1}호기`;
    case 'switchboard': return ['인입반 1호', '인입반 2호', '22.9 kV 모선', '22.9 kV 배전반'][u.n];
    case 'hv_switchgear': return '154 kV 가스차단기';
    case 'control_room': return '관제동 (SCADA)';
  }
}

const unit = (eq: EqId, o: Partial<Unit> = {}): Unit => ({ eq, b: 0, k: 0, i: 0, n: 0, ...o });
const keyOf = (u: Unit) => [u.eq, ...(u.eq === 'pv_module' ? [u.b, u.i] : u.eq === 'string_inverter' ? [u.b, u.k] : u.eq === 'unit_transformer' ? [u.b] : [u.n])].join('|');

interface Node { label: string; count?: number; unit?: Unit; mark?: string; kids?: () => Node[]; /** 이 묶음 안에 있는 설비인지 */ has?: (u: Unit) => boolean }
function nodes(l: Layout): Node[] {
  const leaf = (u: Unit, mark = ''): Node => ({ label: unitName(l, u, true), unit: u, mark });
  const arrays = (b: Block, k: number) => b.tables.map((_, i) => i).filter((i) => invOf(b, i) === k);
  const out: Node[] = [], blocks: Node = {
    label: '발전 블록', count: l.blocks.length, has: (u) => ['pv_module', 'string_inverter', 'unit_transformer'].includes(u.eq),
    kids: () => l.blocks.map((b): Node => ({
      label: `${b.name} 블록`, mark: b.fault === 'none' ? '' : badge(b.fault), has: (u) => u.b === b.i,
      kids: () => [leaf(unit('unit_transformer', { b: b.i })), ...b.invs.map((_, k): Node => ({
        ...leaf(unit('string_inverter', { b: b.i, k }), b.faultInv === k ? badge(b.fault) : ''), count: arrays(b, k).length, has: (u) => u.eq === 'pv_module' && u.k === k,
        kids: () => arrays(b, k).map((i) => leaf(unit('pv_module', { b: b.i, k, i }))),
      }))],
    })),
  };
  if (l.plant.essMWh) out.push({
    label: 'ESS', count: PCS_N * (1 + BESS_PER_PCS), has: (u) => u.eq === 'mv_skid' || u.eq === 'bess_container',
    kids: () => Array.from({ length: PCS_N }, (_, p): Node => ({
      ...leaf(unit('mv_skid', { n: p })), count: BESS_PER_PCS, has: (u) => u.eq === 'bess_container' && Math.floor(u.n / BESS_PER_PCS) === p,
      kids: () => Array.from({ length: BESS_PER_PCS }, (_, c) => leaf(unit('bess_container', { n: p * BESS_PER_PCS + c }))),
    })),
  });
  const sub = [...[0, 1, 2, 3].map((n) => unit('switchboard', { n })), ...[0, 1].map((n) => unit('main_transformer', { n })), unit('hv_switchgear')];
  out.push({ label: '변전소', count: sub.length, has: (u) => ['switchboard', 'main_transformer', 'hv_switchgear'].includes(u.eq), kids: () => sub.map((u) => leaf(u)) });
  out.push({ label: '감시 제어', count: 1, has: (u) => u.eq === 'control_room', kids: () => [leaf(unit('control_room'))] });
  // 블록이 수십 개라 마지막에 둔다
  out.push(blocks);
  return out;
}

export class Tree {
  private l?: Layout; private roots: { n: Node; open: (u: Unit) => void }[] = [];
  constructor(private el: HTMLElement, private pick: (u: Unit) => void) {}

  /** 고른 설비까지 펼치고 표시한다 */
  show(l: Layout, u: Unit) {
    if (l !== this.l) { this.l = l; this.el.replaceChildren(); this.roots = nodes(l).map((n) => this.add(this.el, n, 0));
      this.el.querySelectorAll<HTMLElement>(':scope > .row').forEach((r, i) => { r.classList.add('root'); r.style.top = `${i * 30}px`; }); this.el.scrollTop = 0; }
    this.roots.forEach((r) => r.open(u));
    this.el.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const b = this.el.querySelector<HTMLElement>(`[data-u="${keyOf(u)}"]`); if (!b) return;
    b.setAttribute('aria-current', 'true');
    const r = b.getBoundingClientRect(), p = this.el.getBoundingClientRect();
    if (r.top < p.top + this.roots.length * 30 + 8 || r.bottom > p.bottom - 8) this.el.scrollTop += r.top - p.top - p.height * 0.4;
  }
  private add(to: HTMLElement, n: Node, depth: number) {
    const row = document.createElement('div'), box = document.createElement('div'); row.className = 'row'; row.style.paddingLeft = `${depth * 14}px`; box.className = 'kids'; box.hidden = true;
    let subs: { n: Node; open: (u: Unit) => void }[] | null = null, tog: HTMLButtonElement | null = null;
    const set = (on: boolean) => { if (on && !subs) subs = n.kids!().map((k) => this.add(box, k, depth + 1)); box.hidden = !on; tog!.setAttribute('aria-expanded', String(on)); };
    const text = `<span>${n.label}</span>${n.mark ?? ''}${n.count ? `<small>${n.count}</small>` : ''}`;
    if (n.kids) {
      tog = document.createElement('button'); tog.className = 'tog'; tog.setAttribute('aria-expanded', 'false'); tog.onclick = () => set(!!box.hidden);
      if (n.unit) tog.setAttribute('aria-label', `${n.label} 하위 설비`); else tog.innerHTML = text;
      row.append(tog);
    }
    if (n.unit) { const b = document.createElement('button'), u = n.unit; b.className = n.kids ? 'leaf' : 'leaf end'; b.dataset.u = keyOf(u); b.innerHTML = text; b.onclick = () => this.pick(u); row.append(b); }
    to.append(row, box);
    return { n, open: (u: Unit) => { if (n.kids && n.has!(u)) { set(true); subs!.forEach((s) => s.open(u)); } } };
  }
}
