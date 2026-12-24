import 'maplibre-gl/dist/maplibre-gl.css';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './style.css';
import { Map as MlMap, Marker, NavigationControl, ScaleControl, AttributionControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { Color } from 'three';
import { buildLayout, INV_PER_BLOCK, type Block, type Layout, type P2, type Table } from './layout';
import { blockMW, daySeries, sample, siteOf, stateAt } from './model';
import { PLANTS } from './plants';
import type { Mode } from './scene/site';
import { SolarLayer } from './scene/layer';
import { kst, sunPosition } from './sun';
import { bindCharts, fmt } from './ui/chart';
import { badge, dcac, LEVELS, renderPanel, tempNoise, type Ctx, type Sel } from './ui/panel';
import { EQ, Interior, type EqId } from './ui/interior';
import { invOf, type Unit } from './ui/tree';
import { Timeline } from './ui/timeline';
import { loadWeather, weatherAt, wxVersion, type Site } from './weather';

setWorkerUrl(workerUrl);
const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const layouts = PLANTS.map((p, i) => buildLayout(p, 100 + i));
/** 전남·전북 전체가 보이는 화면 */
const home = (): { center: [number, number]; zoom: number } => (innerWidth < 760 ? { center: [126.9, 34.5], zoom: 6.6 } : { center: [127.5, 35.05], zoom: 7.3 });
const byId = (id: string) => layouts.find((l) => l.plant.id === id)!;
const LV_ZOOM = [10.3, 13.6, 16, 18]; // 단계 경계
const LV_GO = [0, 12.4, 14.75, 17.2, 19.2];
const levelOf = (z: number) => LV_ZOOM.filter((k) => z >= k).length;

let cur: Layout = layouts[0], block: Block = cur.blocks[0], sel: Sel | null = null, mode: Mode = 'real', level = 0;
const osm = { n: 0, km2: 0 };
let regions: Site[] = [], jn: FeatureCollection<Polygon | MultiPolygon> | null = null;

// ── 지도
const map = new MlMap({
  container: 'map', ...home(), minZoom: 6.3, maxZoom: 22, maxPitch: 85, attributionControl: false,
  canvasContextAttributes: { antialias: true }, hash: 'v',
  style: {
    version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      sat: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 18, attribution: '위성영상 © Esri, Maxar, Earthstar Geographics' },
      dem: { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 12, encoding: 'terrarium' },
      osm: { type: 'geojson', data: '/data/osm-solar.geojson', attribution: '태양광 부지·송전선로 © OpenStreetMap contributors' },
      osmpt: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      jn: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: '기상 Open-Meteo' },
      site: { type: 'geojson', data: { type: 'FeatureCollection', features: layouts.map((l) => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: l.plant.rings.map((r) => [[...r, r[0]]]) } })) } },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#0d1417' } },
      { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 150 } },
      { id: 'hill', type: 'hillshade', source: 'dem', maxzoom: 13, paint: { 'hillshade-exaggeration': 0.35 } },
      { id: 'jn-fill', type: 'fill', source: 'jn', maxzoom: 12, paint: { 'fill-color': '#e76624', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.62, 11, 0] } },
      { id: 'jn-line', type: 'line', source: 'jn', maxzoom: 13, paint: { 'line-color': '#0d1417', 'line-opacity': 0.7, 'line-width': 1 } },
      { id: 'osm-pt', type: 'circle', source: 'osmpt', maxzoom: 12, paint: { 'circle-color': '#ffd25e', 'circle-opacity': 0.85, 'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'a']], 0, 1.2, 900, 5] } },
      { id: 'osm-fill', type: 'fill', source: 'osm', minzoom: 10, paint: { 'fill-color': '#ffd25e', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0, 11, 0.32, 14, 0.12] } },
      { id: 'osm-line', type: 'line', source: 'osm', minzoom: 10, maxzoom: 15, paint: { 'line-color': '#ffd25e', 'line-width': 1.2, 'line-opacity': 0.8 } },
      { id: 'site-line', type: 'line', source: 'site', minzoom: 9.5, maxzoom: 15, paint: { 'line-color': '#ffffff', 'line-width': 2 } },
    ],
  },
});
const solar = new SolarLayer();
solar.neighbors = (l) => layouts.filter((o) => o !== l && Math.hypot(...l.frame.toLocal(o.frame.lon, o.frame.lat)) < 5000);
map.addControl(new AttributionControl({ compact: true }), 'bottom-left');
map.addControl(new ScaleControl({ maxWidth: 90 }), 'bottom-left');
map.addControl(new NavigationControl({ visualizePitch: true }), 'top-left');
if (import.meta.env.DEV) Object.assign(window, { __app: { map, solar, get interior() { return interior; }, openEq, layouts, get tl() { return tl; }, get st() { return { cur: cur.plant.id, block: block.name, level }; } } });

// ── 이동
function goLevel(i: number, l = cur) {
  if (i === 0) return map.flyTo({ ...home(), pitch: 0, bearing: 0, duration: 1400 });
  setCur(l);
  const off: [number, number] = innerWidth > 900 ? [-170, 0] : [0, -120];
  const at = (t: Table): P2 => [t[0], t[1]], b = sel?.block ?? block, c = i < 3 ? [l.frame.lon, l.frame.lat] as [number, number]
    : i === 3 ? l.frame.toLngLat([b.station[0], b.station[1] + 14]) : l.frame.toLngLat(at(sel ? sel.block.tables[sel.table] : b.tables[Math.min(8, b.tables.length - 1)]));
  map.flyTo({ center: c, zoom: i === 2 && solar.neighbors(l).length ? 14.3 : LV_GO[i], pitch: [0, 25, 58, 64, 66][i], bearing: [0, 0, -18, -28, -32][i], offset: off, duration: 1400 });
}
function setCur(l: Layout) { if (l !== cur) { cur = l; block = l.blocks[0]; sel = null; solar.select(null); } }
function goYard() { const y = cur.yard; map.flyTo({ center: cur.frame.toLngLat([y.x, y.z]), zoom: 17.75, pitch: 60, bearing: (-y.rot * 180) / Math.PI - 14, offset: innerWidth > 900 ? [-170, 40] : [0, -100], duration: 1200 }); }

$('#levels').innerHTML = LEVELS.map((n, i) => `<button data-lv="${i}">${n}</button>`).join('');
$('#levels').onclick = (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-lv]'); if (b) goLevel(+b.dataset.lv!); };

// ── 설비 내부 보기
const interior = new Interior();
// 팝업이 떠 있는 동안에는 지도와 뒤쪽 패널을 전혀 다시 그리지 않고, 닫을 때 밀린 변경을 한 번에 반영한다
let frozen = false;
const repaint = map.triggerRepaint.bind(map);
map.triggerRepaint = () => { if (!frozen) repaint(); };
interior.onToggle = (o) => { if (o) map.stop(); frozen = solar.paused = o; if (!o) { refresh(); map.triggerRepaint(); } };
function openEq(eq: EqId, b = sel?.block ?? block, k?: number, n = 0) {
  const i = sel?.block === b ? sel.table : 0, l = cur;
  interior.open({ eq, b: b.i, k: k ?? invOf(b, i), i, n }, (u) => { const d = daySeries(l, tl.t); return { l, b: l.blocks[u.b], k: u.k, i: u.i, n: u.n, s: stateAt(l, tl.t), ess: sample(d, 'ess', tl.t), soc: sample(d, 'soc', tl.t) }; });
}
const inBlock = (u: Unit) => u.eq === 'pv_module' || u.eq === 'string_inverter' || u.eq === 'unit_transformer';
/** 트리에서 고른 설비를 지도와 오른쪽 패널에도 반영한다 */
interior.onPick = (u) => {
  if (!inBlock(u)) return;
  block = cur.blocks[u.b]; sel = u.eq === 'pv_module' ? { block, table: u.i } : null; solar.select(sel); refresh();
};
/** 지도에서 보기의 확대 단계. 작은 설비일수록 더 당긴다 */
const EQ_ZOOM: Record<EqId, number> = { string_inverter: 22, unit_transformer: 21.2, mv_skid: 20.8, main_transformer: 20.6, switchboard: 20.6, bess_container: 20.6, pv_module: 20.4, control_room: 20, hv_switchgear: 19.8 };
interior.onLocate = (u) => {
  solar.flash.start(cur, u);
  const b = cur.blocks[u.b], t = b.tables[u.i], p: P2 = u.eq === 'pv_module' ? [t[0], t[1]] : u.eq === 'string_inverter' ? [b.invs[u.k].x, b.invs[u.k].z] : u.eq === 'unit_transformer' ? b.station : solar.view?.units[u.eq]?.[u.n] ?? [cur.yard.x, cur.yard.z];
  map.flyTo({ center: cur.frame.toLngLat(p), zoom: EQ_ZOOM[u.eq], pitch: 58, bearing: -25, offset: innerWidth > 900 ? [-170, 0] : [0, -120], duration: 2800 });
};

// ── 도구: 표시 방식
$('#tools').innerHTML = `<div class="seg" role="group" aria-label="어레이 색상">${([['real', '실사'], ['output', '출력'], ['temp', '모듈 온도']] as const).map(([k, n]) => `<button data-mode="${k}" aria-pressed="${k === 'real'}">${n}</button>`).join('')}</div>
  <button id="flow" aria-pressed="true">계통 흐름</button><button id="yard">변전소 보기</button><div id="legend"></div>`;
$('#tools').onclick = (e) => {
  const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
  if (b.dataset.mode) { mode = b.dataset.mode as Mode; document.querySelectorAll<HTMLElement>('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); paintKey = ''; }
  if (b.id === 'flow') { solar.flow.on = !solar.flow.on; b.setAttribute('aria-pressed', String(solar.flow.on)); }
  if (b.id === 'yard') goYard();
  map.triggerRepaint(); refresh();
};

// 순차 색상: 한 색상의 밝기 단계 (낮음 → 높음)
const RAMP = { output: ['#0e3d7e', '#2370cd', '#6aabf1', '#cce3fd'], temp: ['#4a1f0a', '#a3441a', '#f08a4b', '#ffe3cf'], ghi: ['#3a1c0c', '#9a4318', '#ee8443', '#ffe0c9'] };
const lerp = (r: string[], f: number, out = new Color()) => { const x = Math.min(0.9999, Math.max(0, f)) * (r.length - 1), i = Math.floor(x); return out.set(r[i]).lerp(new Color(r[i + 1]), x - i); };
const legendBar = (t: string, r: string[], a: string, b: string) => `<p>${t}</p><i style="background:linear-gradient(90deg,${r.join()})"></i><span>${a}</span><span>${b}</span>`;

// ── 발전소 마커
const markers = layouts.map((l, i) => {
  // 바로 옆 단지와 이름표가 겹치면 한쪽을 아래로 내린다
  const below = layouts.slice(0, i).some((o) => { const [x, z] = l.frame.toLocal(o.frame.lon, o.frame.lat); return Math.abs(x) < 35000 && Math.abs(z) < 10000; });
  const el = document.createElement('button'); el.className = 'pin'; el.onclick = () => goLevel(level === 0 ? 1 : 2, l);
  return { l, el, m: new Marker({ element: el, anchor: below ? 'top' : 'bottom' }).setLngLat([l.frame.lon, l.frame.lat]).addTo(map) };
});

// ── 3D 이름표 (겹치면 우선순위가 낮은 것을 숨김)
interface Lab { el: HTMLElement; x: number; y: number; z: number; pri: number; min: number; max: number; html: () => string; w: number }
let labs: Lab[] = [];
function buildTags() {
  const box = $('#tags'); box.replaceChildren(); labs = [];
  const v = solar.view; if (!v) return;
  const mk = (cls: string, o: Omit<Lab, 'el' | 'w'>, click?: () => void) => { const el = document.createElement('div'); el.className = 'tag ' + cls; if (click) { el.onclick = click; el.dataset.open = ''; } box.append(el); labs.push({ ...o, el, w: 0 }); };
  for (const t of v.tags) mk('eq', { ...t, html: () => t.text }, t.eq ? () => openEq(t.eq as EqId, block, 0, t.n) : t.min < 14 ? goYard : undefined);
  for (const b of v.layout.blocks) {
    const go = () => { block = b; sel = null; solar.select(null); goLevel(3); };
    const st = () => stateAt(v.layout, tl.t);
    mk('blk ' + b.fault, { x: b.x, y: 3, z: b.z, pri: b.fault === 'none' ? 6 : 1.5, min: 14, max: 16, html: () => `${b.fault === 'none' ? '' : badge(b.fault)}<b>${fmt(blockMW(v.layout, b, st()), 2)}</b> MW` }, go);
    mk('eq', { x: b.station[0], y: 4.6, z: b.station[1], pri: 3, min: 16, max: 30, html: () => `${b.name} 유닛 변압기 <b>${fmt(blockMW(v.layout, b, st()) * 1000, 0)} kW</b>` }, () => (map.getZoom() >= 17 ? openEq('unit_transformer', b) : go()));
    for (let k = 0; k < INV_PER_BLOCK; k++) { const p = b.invs[k], bad = b.faultInv === k; mk('inv', { x: p.x, y: 2.9, z: p.z, pri: bad ? 2 : 7, min: bad ? 16.6 : 17.6, max: 30, html: () => `${bad ? badge(b.fault) : 'INV-' + (k + 1)} <b>${fmt(dcac(st(), v.layout, b, k).ac, 0)}</b> kW` }, () => openEq('string_inverter', b, k)); }
  }
  for (const { layout: l } of solar.beside) { const [x, z] = v.layout.frame.toLocal(l.frame.lon, l.frame.lat); mk('eq', { x, y: 20, z, pri: 0, min: 13.2, max: 16, html: () => l.plant.name }, () => goLevel(2, l)); }
  tagKey = '';
}
let tagKey = '';
function placeTags() {
  const z = map.getZoom(), low = map.getPitch() > 74, on = !!solar.view && z >= 13.2, W = innerWidth, H = innerHeight;
  $('#tags').hidden = !on; if (!on) return;
  const k = [Math.floor(tl.t / 60000), wxVersion, cur.plant.id].join(), re = k !== tagKey; tagKey = k;
  const boxes: number[][] = [], vis: { l: Lab; p: [number, number] }[] = [];
  for (const l of labs) {
    const p = z >= l.min && z < l.max && !(low && l.el.classList.contains('inv')) ? solar.project(l.x, l.y, l.z) : null;
    if (!p || p[0] < 0 || p[0] + l.w / 2 > W - (W > 760 ? 392 : 0) || p[1] < 86 || p[1] > (W > 760 ? H - 158 : H * 0.62 - 90)) { l.el.style.display = 'none'; continue; }
    if (re || !l.w) l.el.innerHTML = l.html();
    vis.push({ l, p });
  }
  if (re) labs.forEach((l) => { if (!vis.some((v) => v.l === l)) l.w = 0; });
  vis.sort((a, b) => a.l.pri - b.l.pri || b.p[1] - a.p[1]);
  for (const { l, p } of vis) {
    l.el.style.display = '';
    if (!l.w) l.w = l.el.offsetWidth;
    const b = [p[0] - l.w / 2 - 3, p[1] - 30, p[0] + l.w / 2 + 3, p[1]];
    if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) { l.el.style.display = 'none'; continue; }
    boxes.push(b); l.el.style.transform = `translate(${p[0].toFixed(1)}px,${p[1].toFixed(1)}px) translate(-50%,-100%)`;
  }
}

// ── 상태 반영
const tl = new Timeline($('#time'), () => refresh());
const panel = $('#panel');
bindCharts(panel, $('#tip'));
panel.onclick = (e) => {
  const b = (e.target as Element).closest<HTMLElement>('[data-go],[data-block],[data-eq]'); if (!b) return;
  if (b.dataset.eq) return openEq(b.dataset.eq as EqId);
  if (b.dataset.go) goLevel(2, byId(b.dataset.go));
  else { block = cur.blocks[+b.dataset.block!]; sel = null; solar.select(null); goLevel(3); }
};
let panelKey = '', paintKey = '', mapKey = '';
function refresh() {
  if (frozen) return;
  const t = tl.t, min = Math.floor(t / 60000), s = stateAt(cur, t);
  // 3D 조명: 태양 위치는 연속으로 반영
  solar.setSun(s.sun, s.wx.dni, s.track, s.wx.cloud);
  const d = daySeries(cur, t), ess = sample(d, 'ess', t), cap = cur.plant.capacityMW;
  Object.assign(solar.flow, { gen: s.acMW / cap, ess: ess / cap, grid: Math.max(0, s.acMW - ess) / cap });

  const pk = [min, level, cur.plant.id, block.i, sel?.block.i, sel?.table, wxVersion, osm.n].join();
  if (pk !== panelKey) {
    const same = panelKey.split(',')[1] === String(level); panelKey = pk;
    const open = [...panel.querySelectorAll<HTMLDetailsElement>('details[open]')].map((x) => x.dataset.k), top = panel.scrollTop;
    const ctx: Ctx = { level, t, layouts, cur, block, sel, osm };
    panel.innerHTML = renderPanel(ctx);
    panel.querySelectorAll<HTMLDetailsElement>('details').forEach((x) => { if (open.includes(x.dataset.k)) x.open = true; });
    panel.scrollTop = same ? top : 0;
    const k = kst(Date.now()); $('#clock').textContent = `${k.toISOString().slice(0, 10)} ${k.toISOString().slice(11, 16)} KST`;
  }
  const qk = [mode, cur.plant.id, mode === 'real' ? 0 : Math.floor(min / 5), mode === 'real' ? 0 : wxVersion].join();
  if (solar.view && solar.view.layout === cur && qk !== paintKey) {
    paintKey = qk;
    solar.view.paint(mode, (b, i, out) => (mode === 'output' ? lerp(RAMP.output, s.unit * b.factor, out).multiplyScalar(0.5) : lerp(RAMP.temp, (s.tcell + tempNoise(b, i) + 10) / 75, out).multiplyScalar(0.5)));
    for (const v of solar.beside) { const s = stateAt(v.layout, t); v.paint(mode, (b, i, out) => (mode === 'output' ? lerp(RAMP.output, s.unit * b.factor, out).multiplyScalar(0.5) : lerp(RAMP.temp, (s.tcell + tempNoise(b, i) + 10) / 75, out).multiplyScalar(0.5))); }
    map.triggerRepaint();
  }
  const mk = [Math.floor(min / 5), wxVersion].join();
  if (mk !== mapKey) {
    mapKey = mk;
    for (const { l, el } of markers) { const x = stateAt(l, t); el.innerHTML = `<b>${l.plant.name}</b><span>${fmt(x.acMW)} MW</span><i style="width:${(x.acMW / l.plant.capacityMW) * 100}%"></i>`; }
    if (jn && map.getSource('jn')) {
      jn.features.forEach((f, i) => { f.properties!.c = '#' + lerp(RAMP.ghi, weatherAt(regions[i], t).ghi / 900).getHexString(); });
      map.getSource<GeoJSONSource>('jn')!.setData(jn); map.setPaintProperty('jn-fill', 'fill-color', ['get', 'c']);
    }
    const alt = sunPosition(t, 35.1, 126.9).alt, k = Math.min(1, Math.max(0, (alt + 6) / 14));
    if (map.getLayer('sat')) {
      map.setPaintProperty('sat', 'raster-brightness-max', 0.3 + 0.65 * k); map.setPaintProperty('sat', 'raster-saturation', -0.35 + 0.25 * k);
      const mix = (a: string, b: string) => '#' + new Color(a).lerp(new Color(b), k).getHexString();
      map.setSky({ 'sky-color': mix('#0a1020', '#5f93cf'), 'horizon-color': mix('#1a2434', alt < 14 ? '#f0b98a' : '#cfdfee'), 'fog-color': mix('#0f161d', alt < 14 ? '#c9a68c' : '#b9c7cf'), 'fog-ground-blend': 0.75, 'horizon-fog-blend': 0.6, 'sky-horizon-blend': 0.7, 'atmosphere-blend': 0 });
    }
  }
  const three = map.getZoom() >= 13;
  $('#tools').classList.toggle('low', !three);
  $('#legend').innerHTML = !three ? (level === 0 ? legendBar('수평면 일사량 (W/m²)', RAMP.ghi, '0', '900') : '')
    : mode === 'output' ? legendBar('정격 대비 출력', RAMP.output, '0 %', '100 %') : mode === 'temp' ? legendBar('모듈 온도', RAMP.temp, '-10 °C', '65 °C')
      : solar.flow.on ? `<p class="lines"><i class="pw"></i>전력 흐름${cur.plant.lineBearing === null ? '' : '<i class="tl"></i>송전선로'}<i class="dash"></i>SCADA 통신${cur.plant.essMWh ? '<i class="dc"></i>ESS 직류' : ''}</p>` : '';
}

// ── 지도 이벤트
function onMove(ev?: { type: string; originalEvent?: unknown }) {
  const z = map.getZoom(), c = map.getCenter(), lv = levelOf(z);
  if (z >= 9.8) {
    // 이동할 때 패널을 피해 비켜 놓은 만큼 보정한 중심. 새만금 1·3호처럼 붙어 있는 단지를 바르게 고른다
    const q = map.getCanvas(), c = map.unproject(innerWidth > 900 ? [q.clientWidth / 2 - 170, q.clientHeight / 2] : [q.clientWidth / 2, q.clientHeight / 2 - 120]);
    // 단지의 중심점이 아니라 블록·변전소까지의 거리로 비교하고, 경계에서 왔다 갔다 하지 않게 150m 여유를 둔다
    const far = (l: Layout) => { const [x, y] = l.frame.toLocal(c.lng, c.lat); return Math.min(...[...l.blocks, l.yard].map((b) => Math.hypot(Math.max(0, Math.abs(b.x - x) - b.w / 2), Math.max(0, Math.abs(b.z - y) - b.d / 2)))); };
    const near = layouts.reduce((a, l) => { const d = far(l); return d < a.d ? { l, d } : a; }, { l: cur, d: far(cur) - 150 }).l;
    if (near !== cur && (!ev || ev.type === "moveend" || ev.originalEvent)) setCur(near);
  }
  if (z > 12) solar.setSite(cur);
  tl.at(cur.frame.lat, cur.frame.lon);
  if (lv >= 3 && !sel) { // 화면 중심에 가장 가까운 블록
    const [x, y] = cur.frame.toLocal(c.lng, c.lat);
    const dist = (b: Block) => Math.min(Math.hypot(b.x - x, b.z - y), Math.hypot(b.station[0] - x, b.station[1] + 14 - y)); block = cur.blocks.reduce((a, b) => (dist(b) < dist(a) ? b : a));
  }
  if (lv !== level) { level = lv; document.body.dataset.level = String(lv); }
  document.querySelectorAll('[data-lv]').forEach((b, i) => b.toggleAttribute('aria-current', i === level));
  markers.forEach(({ el }) => (el.style.display = z < 14 ? '' : 'none'));
  refresh();
}
map.on('move', onMove);
map.on('moveend', onMove);
// 마우스 휠은 직접 처리한다. 지도 라이브러리는 첫 휠에서 장치를 판별하느라 40ms를 기다리고 200ms에 걸쳐 따라와 늦게 느껴진다.
// 값이 잘게 들어오는 트랙패드와 두 손가락 확대(ctrlKey)는 라이브러리에 맡긴다.
let wheelAt = 0, wheelMouse = false, wheelTo = 0;
const onWheel = (e: WheelEvent) => {
  const now = performance.now(), d = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY, fresh = now - wheelAt > 250; wheelAt = now;
  if (fresh) { wheelMouse = !e.ctrlKey && Math.abs(d) >= 40; wheelTo = map.getZoom(); }
  const tag = e.currentTarget !== map.getCanvasContainer(); // 이름표는 지도 바깥 요소라서, 그 위에서 굴린 휠도 지도로 넘긴다
  if (!wheelMouse) { if (tag) { e.preventDefault(); map.getCanvas().dispatchEvent(new WheelEvent('wheel', e)); } return; }
  e.preventDefault(); e.stopPropagation(); if (!d) return;
  const z = map.getZoom(); if ((wheelTo - z) * d > 0) wheelTo = z; // 방향을 바꾸면 남은 이동을 버린다
  wheelTo = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), wheelTo - Math.sign(d) * Math.min(0.6, Math.abs(d) * 0.003)));
  const q = map.getCanvas().getBoundingClientRect();
  map.easeTo({ zoom: wheelTo, around: map.unproject([e.clientX - q.left, e.clientY - q.top]), duration: 130, easing: (t) => 1 - (1 - t) ** 3 }, { originalEvent: e });
};
map.getCanvasContainer().addEventListener('wheel', onWheel, { passive: false, capture: true });
$('#tags').addEventListener('wheel', onWheel, { passive: false });
map.on('render', placeTags);
map.on('click', (e) => {
  const h = solar.hit(e.point.x, e.point.y), p = e.lngLat;
  // 옆 단지는 설비 사이 빈 곳을 눌러도 그 단지로 바꾼다
  const other = h ? (h.layout !== cur ? h.layout : null) : solar.beside.map((v) => v.layout).find((l) => { const [x, z] = l.frame.toLocal(p.lng, p.lat); return l.blocks.some((b) => Math.abs(b.x - x) < b.w / 2 + 8 && Math.abs(b.z - z) < b.d / 2 + 8); });
  if (other) return goLevel(2, other);
  if (!h) return;
  if (h.eq) return openEq(h.eq as EqId, ['string_inverter', 'unit_transformer'].includes(h.eq) ? h.block : block, h.i, h.eq === 'string_inverter' || h.eq === 'unit_transformer' ? 0 : h.n);
  const near = map.getZoom() >= 18;
  sel = h; block = h.block; solar.select(h);
  if (!near) return goLevel(4);
  refresh(); openEq('pv_module');
});
let hov = 0;
map.on('mousemove', (e) => { if (map.getZoom() < 16.5 || hov) return; hov = requestAnimationFrame(() => { hov = 0; const h = solar.hit(e.point.x, e.point.y); solar.hoverAt(!h || h.eq || h.layout !== cur ? null : h); map.getCanvas().style.cursor = h ? 'pointer' : ''; map.getCanvas().title = h?.eq ? `${EQ[h.eq as EqId].name} 내부 보기` : ''; }); });
solar.onSite = () => { paintKey = ''; buildTags(); refresh(); };

const loadOsm = async () => {
  const [a, b] = await Promise.all(['/data/osm-solar.geojson', '/data/regions.geojson'].map((u) => fetch(u).then((r) => r.json())));
  osm.n = a.features.length; osm.km2 = a.features.reduce((s: number, f: any) => s + f.properties.a, 0) / 1e6;
  const center = (g: any) => { const p = (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates.reduce((m: any, q: any) => (q[0].length > m[0].length ? q : m))[0]) as number[][]; return [0, 1].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length); };
  const pts = { type: 'FeatureCollection', features: a.features.map((f: any) => ({ type: 'Feature', properties: f.properties, geometry: { type: 'Point', coordinates: center(f.geometry) } })) };
  jn = b; regions = b.features.map((f: any) => { const c = center(f.geometry); return { key: 'r' + f.properties.code, lon: c[0], lat: c[1] }; });
  return pts as FeatureCollection;
};
const osmReady = loadOsm();
map.on('load', async () => {
  map.addLayer(solar); onMove();
  const pts = await osmReady; map.getSource<GeoJSONSource>('osmpt')!.setData(pts);
  mapKey = ''; refresh();
  const wx = async () => { await loadWeather(layouts.map(siteOf), regions); refresh(); };
  await wx(); setInterval(wx, 10 * 60000);
});
document.body.dataset.level = '0';
let last = performance.now();
(function loop(n: number) { tl.tick(Math.min(100, n - last)); last = n; requestAnimationFrame(loop); })(last);

