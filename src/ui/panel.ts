import { INV_PER_BLOCK, type Block, type Layout } from '../layout';
import { blockCap, blockMW, daySeries, sample, stateAt, type State } from '../model';
import { extraterrestrial, hhmm, ymd } from '../sun';
import { wxError, wxFetchedAt } from '../weather';
import { fmt, lineChart } from './chart';

/** 내부 구조 보기 버튼 (main에서 data-eq를 받아 뷰어를 연다) */
const inside = (items: [string, string][]) => sec('상세·내부 보기', `<div class="open-eq">${items.map(([e, n]) => `<button data-eq="${e}">${n}</button>`).join('')}</div>`);
export const LEVELS = ['전남·전북', '발전소', '단지', '설비', '모듈'] as const;
export interface Sel { block: Block; table: number }
export interface Ctx { level: number; t: number; layouts: Layout[]; cur: Layout; block: Block; sel: Sel | null; osm: { n: number; km2: number } }

const C = { a: '#338ced', b: '#e76624', c: '#00a888' };
export const kv = (rows: [string, string][]) => `<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
export const sec = (h: string, body: string, note = '') => `<section><h3>${h}${note ? `<small>${note}</small>` : ''}</h3>${body}</section>`;
const hero = (label: string, v: string, unit: string, sub: string) => `<div class="hero"><p>${label}</p><strong>${v}<em>${unit}</em></strong><p>${sub}</p></div>`;
const FAULT = { none: ['good', '●', '정상'], trip: ['critical', '✕', '인버터 트립'], string: ['serious', '▲', '스트링 저하'], soil: ['warning', '◆', '오염 의심'] } as const;
export const badge = (f: keyof typeof FAULT) => `<span class="st ${FAULT[f][0]}"><i>${FAULT[f][1]}</i>${FAULT[f][2]}</span>`;
const DIR = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
const SIM = '시뮬레이션', EST = '기상 기반 추정';
const wxNote = (s: State) => (!wxFetchedAt && !wxError ? '기상 수신 중, 맑은 날 가정' : s.wx.live ? `Open-Meteo ${hhmm(wxFetchedAt)} 수신` : wxError ? '기상 수신 실패, 맑은 날 가정' : '예보 범위 밖, 맑은 날 가정');

export function dcac(s: State, l: Layout, b: Block, k: number) {
  const cap = (blockCap(l, b) * 1000) / INV_PER_BLOCK, ac = s.unit * b.soil * b.inv[k] * cap, on = ac > cap * 0.004;
  const vdc = on ? 1180 * (1 - 0.0028 * (s.tcell - 25)) * (0.9 + 0.1 * Math.min(1, s.poa / 500)) : 0;
  const dc = ac / 0.985, vac = 800 * (1 + 0.004 * Math.sin(b.i + k));
  return { cap, ac: on ? ac : 0, vdc, idc: on ? (dc * 1000) / vdc : 0, vac, iac: on ? (ac * 1000) / (vac * Math.sqrt(3)) : 0, dc: on ? dc : 0 };
}

function weather(s: State) {
  const w = s.wx;
  return sec('기상·환경', kv([
    ['수평면 일사량', `${fmt(w.ghi, 0)} W/m²`], ['경사면 일사량', `${fmt(s.poa, 0)} W/m²`],
    ['대기권 밖 일사량', `${fmt(w.toa || extraterrestrial(s.t, s.sun), 0)} W/m²`], ['운량', `${fmt(w.cloud, 0)} %`],
    ['외기 온도', `${fmt(w.temp)} °C`], ['습도', `${fmt(w.rh, 0)} %`],
    ['풍향·풍속', `${DIR[Math.round(w.wdir / 45) % 8]} ${fmt(w.wind)} m/s`], ['기압', `${fmt(w.press, 0)} hPa`],
    ['강수 / 적설', `${fmt(w.rain)} mm / ${fmt(w.snow)} cm`], ['시정', `${fmt(w.vis / 1000, 0)} km`],
  ]), wxNote(s));
}

function region(c: Ctx) {
  const st = c.layouts.map((l) => ({ l, s: stateAt(l, c.t), d: daySeries(l, c.t) }));
  const now = st.reduce((a, x) => a + x.s.acMW, 0), cap = st.reduce((a, x) => a + x.l.plant.capacityMW, 0), mwh = st.reduce((a, x) => a + sample(x.d, 'mwh', c.t), 0);
  const tot = st[0].d.t.map((_, i) => st.reduce((a, x) => a + x.d.ac[i], 0));
  return hero(`대상 발전소 ${c.layouts.length}곳 현재 출력`, fmt(now), 'MW', `설비용량 ${fmt(cap, 0)} MW의 ${fmt((now / cap) * 100, 0)} %, 오늘 누적 ${fmt(mwh, 0)} MWh`)
    + sec('발전소별 이용률', `<ul class="rank">${st.sort((a, b) => b.s.acMW / b.l.plant.capacityMW - a.s.acMW / a.l.plant.capacityMW).map(({ l, s }) => {
      const p = (s.acMW / l.plant.capacityMW) * 100;
      return `<li><button data-go="${l.plant.id}"><span>${l.plant.name}</span><b>${fmt(s.acMW)} MW</b><i class="bar"><i style="width:${Math.max(0, p)}%"></i></i><small>${l.plant.region.split(' ')[0]}, ${l.plant.type}</small><small>${fmt(p, 0)} %</small></button></li>`;
    }).join('')}</ul>`, EST)
    + sec('합산 출력 예측 (MW)', lineChart({ t: st[0].d.t, series: [{ name: '합산 출력', color: C.a, v: tot, area: true }], now: c.t, unit: 'MW', label: `${ymd(c.t)} 합산 출력 예측` }), wxNote(st[0].s))
    + sec('태양광 부지 분포', `<p>OpenStreetMap에 등록된 전남·전북 태양광 부지는 ${c.osm.n.toLocaleString()}곳, 면적 합계 ${fmt(c.osm.km2)} km²입니다. 지도에서 노란색으로 표시됩니다.</p>`);
}

function plant(c: Ctx) {
  const l = c.cur, p = l.plant, s = stateAt(l, c.t), d = daySeries(l, c.t), d2 = daySeries(l, c.t + 86400000);
  const total = d.mwh[144];
  return hero(`${p.name} 현재 출력`, fmt(s.acMW), 'MW', `설비용량 ${p.capacityMW} MW의 ${fmt((s.acMW / p.capacityMW) * 100, 0)} %`)
    + sec('발전량', kv([['오늘 누적', `${fmt(sample(d, 'mwh', c.t), 0)} MWh`], ['오늘 예상 합계', `${fmt(total, 0)} MWh`], ['내일 예상', `${fmt(d2.mwh[144], 0)} MWh`], ['발전시간 환산', `${fmt(total / p.capacityMW)} h`]]), EST)
    + sec('48시간 출력 예측 (MW)', lineChart({ t: [...d.t.slice(0, -1), ...d2.t], series: [{ name: '출력', color: C.a, v: [...d.ac.slice(0, -1), ...d2.ac], area: true }], now: c.t, unit: 'MW', label: '48시간 출력 예측' }))
    + weather(s)
    + sec('입지·계통', kv([
      ['위치', p.region], ['위·경도', `${l.frame.lat.toFixed(4)}, ${l.frame.lon.toFixed(4)}`], ['설치 유형', p.type], ['경계 면적', `${fmt(l.areaM2 / 1e6, 2)} km²`],
      ['준공', p.since], ['사업자', p.operator], ['ESS', p.essMWh ? `${p.essMWh} MWh` : '공개 자료 미확인'],
    ]) + `<p class="src">제원: ${p.source}. 부지 경계: ${p.footprintSource}.</p><p class="src">${p.layoutNote}</p>`);
}

function complex(c: Ctx) {
  const l = c.cur, p = l.plant, s = stateAt(l, c.t), d = daySeries(l, c.t), ess = sample(d, 'ess', c.t), soc = sample(d, 'soc', c.t);
  const n = (f: string) => l.blocks.filter((b) => b.fault === f).length;
  const bad = l.blocks.filter((b) => b.fault !== 'none');
  return hero(`${p.name} 단지 출력`, fmt(s.acMW), 'MW', `블록 ${l.blocks.length}개, 어레이 ${l.tableCount.toLocaleString()}기`)
    + sec('전력 흐름', `<ol class="flow"><li><span>태양광</span><b>${fmt(s.acMW)} MW</b></li>${p.essMWh ? `<li class="${ess < 0 ? 'out' : ''}"><span>ESS ${ess > 0.05 ? '충전' : ess < -0.05 ? '방전' : '대기'}</span><b>${fmt(Math.abs(ess))} MW</b><i class="bar"><i style="width:${soc * 100}%"></i></i><small>충전율 ${fmt(soc * 100, 0)} %</small></li>` : ''}<li><span>154 kV 계통 송전</span><b>${fmt(Math.max(0, s.acMW - ess))} MW</b></li></ol>`, p.essMWh ? 'ESS 운전은 ' + SIM : EST)
    + sec('일사량 (W/m²)', lineChart({ t: d.t, series: [{ name: '수평면 전일사', color: C.a, v: d.ghi }, { name: '직달', color: C.b, v: d.dni }, { name: '산란', color: C.c, v: d.dhi }], now: c.t, unit: 'W/m²', digits: 0, label: '일사량 구성' }), wxNote(s))
    + sec('블록 상태', `<p class="counts">${badge('none')} ${n('none')} ${badge('trip')} ${n('trip')} ${badge('string')} ${n('string')} ${badge('soil')} ${n('soil')}</p><ul class="list">${bad.map((b) => `<li><button data-block="${b.i}"><b>${b.name}</b>${badge(b.fault)}<span>${fmt(blockMW(l, b, s), 2)} MW</span></button></li>`).join('')}</ul>`, SIM)
    + inside([['switchboard', '배전반'], ['main_transformer', '주변압기'], ['hv_switchgear', '가스차단기'], ['control_room', '관제동'], ...(p.essMWh ? [['bess_container', 'BESS 컨테이너'], ['mv_skid', 'PCS 스키드']] as [string, string][] : [])]);
}

function equipment(c: Ctx) {
  const l = c.cur, b = c.block, s = stateAt(l, c.t), mw = blockMW(l, b, s), cap = blockCap(l, b);
  const rows = b.inv.map((_, k) => {
    const v = dcac(s, l, b, k), f = b.faultInv === k ? b.fault : 'none';
    return `<tr class="${f}"><td>INV-${k + 1}${f === 'none' ? '' : badge(f)}</td><td>${fmt(v.ac, 0)}</td><td>${fmt(v.vdc, 0)} / ${fmt(v.idc, 0)}</td><td>${v.ac ? fmt(v.vac, 0) : '0'} / ${fmt(v.iac, 0)}</td></tr>`;
  }).join('');
  const d = ymd(c.t - 86400000);
  const log: Record<string, string> = {
    none: `<li><b>${ymd(c.t - b.cleaned * 86400000)}</b> 패널 세척 완료</li><li><b>${ymd(c.t - 210 * 86400000)}</b> 정기 점검, 이상 없음</li>`,
    trip: `<li><b>${d} 14:22</b> INV-4 절연저항 저하로 트립</li><li><b>${d} 14:23</b> 자동 재기동 실패</li><li><b>${ymd(c.t - b.cleaned * 86400000)}</b> 패널 세척 완료</li>`,
    string: `<li><b>${d} 11:05</b> INV-6 스트링 3개 전류 편차 38 %</li><li><b>${d} 11:06</b> 아크 검출 없음, 퓨즈 점검 필요</li>`,
    soil: `<li><b>${ymd(c.t - b.cleaned * 86400000)}</b> 마지막 패널 세척 (${b.cleaned}일 경과)</li><li><b>${d}</b> 인접 블록 대비 출력 8 % 낮음</li>`,
  };
  return hero(`${l.plant.name} ${b.name} 블록`, fmt(mw * 1000, 0), 'kW', `정격 ${fmt(cap * 1000, 0)} kW, 어레이 ${b.tables.length}기 ${badge(b.fault)}`)
    + inside([['unit_transformer', '유닛 변압기'], ['string_inverter', '스트링 인버터'], ['pv_module', '모듈']])
    + sec('스트링 인버터', `<div><table class="inv"><thead><tr><th>기기</th><th>AC kW</th><th>DC V / A</th><th>AC V / A</th></tr></thead><tbody>${rows}</tbody></table></div>`, SIM)
    + sec('유닛 변압기', kv([['전압', '0.8 / 22.9 kV'], ['부하율', `${fmt((mw / cap) * 88, 0)} %`], ['유온', `${fmt(s.wx.temp + 18 + (mw / cap) * 32)} °C`], ['인버터 효율', mw > 0 ? '98.5 %' : '정지']]), SIM)
    + sec('이력', `<ul class="log">${log[b.fault]}</ul>`, SIM)
    + `<p class="hint">지도에서 설비를 누르면 상세·내부 창이 열립니다.</p>`;
}

/** 동서 단면: 추적기 회전각과 햇빛 방향 */
function trackFigure(l: Layout, s: State) {
  const r = Math.PI / 180, k = 15, w = (l.slope / 2) * k, y0 = 74, h = y0 - 1.9 * k, a = s.track * r, e = Math.cos(s.sun.alt * r) * Math.sin(s.sun.az * r), u = Math.sin(s.sun.alt * r);
  const one = (x: number) => `<path class="base" d="M${x} ${y0}V${h}"/><path class="mod" d="M${(x - w * Math.cos(a)).toFixed(1)} ${(h - w * Math.sin(a)).toFixed(1)}L${(x + w * Math.cos(a)).toFixed(1)} ${(h + w * Math.sin(a)).toFixed(1)}"/>${u > 0.02 ? `<path class="ray" d="M${x} ${h - 3}L${(x + e * 42).toFixed(1)} ${(h - 3 - u * 42).toFixed(1)}"/>` : ''}`;
  return `<svg class="fig" viewBox="0 0 340 92" role="img" aria-label="추적기 회전각 ${fmt(Math.abs(s.track), 0)}도"><line class="base" x1="8" x2="332" y1="${y0}" y2="${y0}"/>${[64, 170, 276].map(one).join('')}<text x="18" y="88">서</text><text x="322" y="88" text-anchor="end">동</text></svg>`;
}
function shadeFigure(l: Layout, shade: number, tilt: number, alt: number, az: number) {
  // 남북 단면: 앞 열 그림자가 뒤 열에 닿는 길이
  const r = Math.PI / 180, L = l.slope, P = l.pitch, k = 300 / (P + L), c = Math.cos(tilt * r), s = Math.sin(tilt * r), y0 = 74, g = Math.min(0.8, 1.6 / (k * 0.06 + 1));
  const p = (x: number, h: number) => `${(18 + x * k).toFixed(1)} ${(y0 - (h + g) * k * 0.9).toFixed(1)}`;
  const cd = Math.cos((az - 180) * r), T = alt > 0 && cd > 0 ? Math.tan(alt * r) / cd : 0, f = shade * L;
  const ray = T ? `<path class="ray" d="M${p(L * c - 1.2, L * s + 1.2 * T)}L${p(P + f * c, f * s || (L * s - (P - L * c) * T))}"/>` : '';
  return `<svg class="fig" viewBox="0 0 340 92" role="img" aria-label="앞 열이 뒤 열을 가리는 비율 ${fmt(shade * 100, 0)}퍼센트"><line class="base" x1="8" x2="332" y1="${y0}" y2="${y0}"/>${ray}<path class="mod" d="M${p(0, 0)}L${p(L * c, L * s)}"/><path class="mod" d="M${p(P, 0)}L${p(P + L * c, L * s)}"/>${f > 0.02 ? `<path class="shd" d="M${p(P, 0)}L${p(P + f * c, f * s)}"/>` : ''}<text x="18" y="88">남</text><text x="322" y="88" text-anchor="end">북</text></svg>`;
}

function module(c: Ctx) {
  const l = c.cur, sel = c.sel, b = sel?.block ?? c.block, i = sel?.table ?? 0, s = stateAt(l, c.t);
  const cap = (blockCap(l, b) * 1000) / b.tables.length, k = Math.min(INV_PER_BLOCK - 1, Math.floor((i / b.tables.length) * INV_PER_BLOCK));
  const e = dcac(s, l, b, k), kw = s.unit * b.soil * b.inv[k] * cap, T = s.tcell + tempNoise(b, i);
  const ideal = (cap * s.poa) / 1000, step = [['음영', s.lossShade], ['온도', s.lossTemp], ['오염', 1 - b.soil], ['설비·변환', 1 - 0.97 * 0.985 * 0.985 * b.inv[k]]] as const;
  const max = Math.max(0.1, ...step.map((x) => Math.abs(x[1])));
  return hero(`${b.name}, 어레이 ${i + 1}${sel ? '' : ' (예시)'}`, fmt(kw), 'kW', `일사량 기준 이론 출력 ${fmt(ideal)} kW, INV-${k + 1} 계통`)
    + inside([['pv_module', '모듈'], ['string_inverter', `INV-${k + 1}`]])
    + (l.tracker ? sec('태양 추적', trackFigure(l, s) + kv([['회전각', s.sun.alt > 0 ? `${s.track > 0.5 ? '동' : s.track < -0.5 ? '서' : ''}${s.track > 0.5 || s.track < -0.5 ? '쪽 ' : ''}${fmt(Math.abs(s.track), 0)}°` : '야간 수평'], ['앞 열 그림자', '되돌림 제어로 0 %']]), '태양 위치로 계산')
      : sec('앞 열 그림자', shadeFigure(l, s.shade, l.plant.tiltDeg, s.sun.alt, s.sun.az) + kv([['모듈이 가려진 비율', s.sun.alt > 0 ? `${fmt(s.shade * 100, 0)} %` : '일몰'], ['설치 경사', `${l.plant.tiltDeg}° 남향`]]), '태양 위치로 계산'))
    + sec('모듈', kv([['모듈 온도', `${fmt(T)} °C`], ['외기 온도', `${fmt(s.wx.temp)} °C`], ['스트링 전압', `${fmt(e.vdc, 0)} V`], ['스트링 전류', `${fmt(e.vdc ? (kw * 1000) / 0.985 / e.vdc : 0)} A`], ['구성', '21 × 2 모듈'], ['마지막 세척', ymd(c.t - b.cleaned * 86400000)]]), '전기값은 ' + SIM)
    + sec('손실 요인', s.poa > 5 ? `<ul class="loss">${step.map(([n, v]) => `<li><span>${n}</span><i class="bar"><i style="width:${Math.max(0, (v / max) * 100)}%"></i></i><b>${v < -0.0005 ? '+' + fmt(-v * 100) : fmt(v * 100)} %</b></li>`).join('')}</ul><p class="src">+는 저온으로 출력이 늘어난 경우입니다. 오염과 설비 손실은 ${SIM} 값입니다.</p>` : '<p>발전 시간이 아닙니다. 아래 시간 막대를 낮으로 옮기면 손실을 볼 수 있습니다.</p>')
    + `<p class="hint">${sel ? '어레이나 설비를 누르면 상세·내부 창이 열립니다.' : '어레이나 설비를 누르면 상세·내부 창이 열립니다.'}</p>`;
}
export const tempNoise = (b: Block, i: number) => { const h = Math.sin((b.i + 1) * 91.7 + i * 12.9898) * 43758.5453; return (h - Math.floor(h) - 0.5) * 3 + (b.fault === 'string' && i % 29 === 3 ? 14 : 0); };

export const renderPanel = (c: Ctx) => [region, plant, complex, equipment, module][c.level](c);
