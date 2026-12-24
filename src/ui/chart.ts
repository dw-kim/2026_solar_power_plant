import { hhmm } from '../sun';
export interface S { name: string; color: string; v: number[]; area?: boolean }
export interface ChartOpt { t: number[]; series: S[]; now: number; unit: string; digits?: number; h?: number; max?: number; label: string }
export const fmt = (v: number, d = 1) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });

const W = 340, L = 34, RR = 8, T = 10, B = 20;
const live = new Map<string, ChartOpt>();
let seq = 0;
const nice = (m: number) => { const p = 10 ** Math.floor(Math.log10(m)); return ([1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].find((k) => k * p >= m) ?? 10) * p; };

export function lineChart(o: ChartOpt): string {
  const id = 'c' + (seq++ % 600); live.set(id, o);
  const H = o.h ?? 132, m = o.max ?? nice(Math.max(1, ...o.series.flatMap((s) => s.v))), t0 = o.t[0], t1 = o.t[o.t.length - 1];
  const x = (t: number) => L + ((t - t0) / (t1 - t0)) * (W - L - RR), y = (v: number) => T + (1 - v / m) * (H - T - B);
  const path = (v: number[]) => v.map((a, i) => `${i ? 'L' : 'M'}${x(o.t[i]).toFixed(1)} ${y(a).toFixed(1)}`).join('');
  const span = (t1 - t0) / 3600000, stepH = span > 30 ? 12 : 6;
  let g = '';
  for (const k of [0, 0.5, 1]) g += `<line class="${k ? 'grid' : 'base'}" x1="${L}" x2="${W - RR}" y1="${y(m * k)}" y2="${y(m * k)}"/><text x="${L - 6}" y="${y(m * k) + 3.5}" text-anchor="end">${(m * k).toLocaleString('ko-KR')}</text>`;
  for (let h = 0; h <= span + 0.01; h += stepH) g += `<text x="${x(t0 + h * 3600000)}" y="${H - 5}" text-anchor="${h === 0 ? 'start' : h >= span - 0.1 ? 'end' : 'middle'}">${h && h % 24 === 0 ? (span > 30 && h < span ? '익일' : '24시') : (h % 24) + '시'}</text>`;
  const now = o.now >= t0 && o.now <= t1 ? `<line class="now" x1="${x(o.now)}" x2="${x(o.now)}" y1="${T}" y2="${H - B}"/>` : '';
  const at = (s: S) => { const i = Math.min(o.t.length - 1.001, Math.max(0, (o.now - t0) / (o.t[1] - t0))), a = Math.floor(i); return s.v[a] + (s.v[a + 1] - s.v[a]) * (i - a); };
  const body = o.series.map((s) => (s.area ? `<path d="${path(s.v)}L${x(t1)} ${y(0)}L${x(t0)} ${y(0)}Z" fill="${s.color}" opacity=".13"/>` : '') + `<path d="${path(s.v)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`).join('');
  const dots = now ? o.series.map((s) => `<circle cx="${x(o.now)}" cy="${y(at(s))}" r="4" fill="${s.color}" class="ring"/>`).join('') : '';
  const legend = o.series.length > 1 ? `<div class="legend">${o.series.map((s) => `<span><i style="background:${s.color}"></i>${s.name}</span>`).join('')}</div>` : '';
  const every = Math.round(3600000 / (o.t[1] - t0)) * (span > 30 ? 3 : 1);
  const rows = o.t.map((t, i) => (i % every ? '' : `<tr><td>${hhmm(t)}</td>${o.series.map((s) => `<td>${fmt(s.v[i], o.digits)}</td>`).join('')}</tr>`)).join('');
  return `${legend}<svg class="chart" data-chart="${id}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${o.label}" tabindex="0">${g}${now}${body}${dots}<line class="cross" y1="${T}" y2="${H - B}" visibility="hidden"/></svg>
  <details data-k="${o.label}"><summary>표로 보기</summary><div class="scroll"><table><thead><tr><th>시각</th>${o.series.map((s) => `<th>${s.name} (${o.unit})</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

export function bindCharts(root: HTMLElement, tip: HTMLElement) {
  let key = -1;
  const show = (svg: SVGElement, i: number, cx: number, cy: number) => {
    const o = live.get(svg.dataset.chart!)!; i = Math.max(0, Math.min(o.t.length - 1, i)); key = i;
    const px = L + (i / (o.t.length - 1)) * (W - L - RR), c = svg.querySelector('.cross')!;
    c.setAttribute('x1', String(px)); c.setAttribute('x2', String(px)); c.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const h = document.createElement('p'); h.textContent = hhmm(o.t[i]); tip.append(h);
    for (const s of o.series) {
      const r = document.createElement('div'), k = document.createElement('i'), b = document.createElement('b'), n = document.createElement('span');
      k.style.background = s.color; b.textContent = `${fmt(s.v[i], o.digits)} ${o.unit}`; n.textContent = s.name; r.append(k, b, n); tip.append(r);
    }
    tip.hidden = false;
    const w = tip.offsetWidth; tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, cx - w - 14)) + 'px'; tip.style.top = Math.max(8, cy - 20) + 'px';
  };
  const hide = () => { tip.hidden = true; root.querySelectorAll('.cross').forEach((c) => c.setAttribute('visibility', 'hidden')); };
  root.addEventListener('pointermove', (e) => {
    const svg = (e.target as Element).closest<SVGElement>('svg.chart'); if (!svg) return hide();
    const o = live.get(svg.dataset.chart!), b = svg.getBoundingClientRect(); if (!o) return;
    show(svg, Math.round((((e.clientX - b.left) / b.width) * W - L) / (W - L - RR) * (o.t.length - 1)), e.clientX, e.clientY);
  });
  root.addEventListener('pointerleave', hide);
  root.addEventListener('focusout', hide);
  root.addEventListener('keydown', (e) => {
    const svg = e.target as SVGElement; if (!svg.dataset?.chart || !/^Arrow(Left|Right)$/.test(e.key)) return;
    const b = svg.getBoundingClientRect(); show(svg, (key < 0 ? 72 : key) + (e.key === 'ArrowRight' ? 3 : -3), b.left, b.top + 30); e.preventDefault();
  });
}
