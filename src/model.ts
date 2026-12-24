// 발전량 추정 모델: 기상(Open-Meteo) → 경사면 일사 → 모듈 온도 → DC/AC 출력
import type { Block, Layout } from './layout';
import { cosIncidence, cosTracker, kstDayStart, rowShading, sunPosition, trackerAngle, type Sun } from './sun';
import { weatherAt, wxVersion, type Site, type Wx } from './weather';

const GAMMA = -0.0035;      // 결정질 실리콘 최대출력 온도계수 (/℃)
const WIRING = 0.97;        // 배선·미스매치
const INV_EFF = 0.985, TR_EFF = 0.985;

export interface State {
  t: number; sun: Sun; wx: Wx; beam: number; diff: number; poa: number; shade: number; /** 추적기 회전각(도, 동쪽 +) */ track: number; tcell: number;
  /** 블록 계수를 곱하기 전, 정격 대비 AC 출력 비율 */ unit: number;
  acMW: number; lossTemp: number; lossShade: number;
}

export const siteOf = (l: Layout): Site => ({ key: l.plant.id, lat: l.frame.lat, lon: l.frame.lon });

export function stateAt(l: Layout, t: number): State {
  const { plant } = l, sun = sunPosition(t, l.frame.lat, l.frame.lon), wx = weatherAt(siteOf(l), t);
  const track = l.tracker ? trackerAngle(sun, l.slope / l.pitch) : 0;
  const tilt = ((l.tracker ? Math.abs(track) : plant.tiltDeg) * Math.PI) / 180;
  const beam = sun.alt > 0 ? wx.dni * Math.max(0, l.tracker ? cosTracker(sun, track) : cosIncidence(sun, plant.tiltDeg)) : 0;
  const diff = (wx.dhi * (1 + Math.cos(tilt))) / 2 + (wx.ghi * 0.2 * (1 - Math.cos(tilt))) / 2;
  const shade = l.tracker ? 0 : rowShading(sun, plant.tiltDeg, l.slope, l.pitch);
  const poa = beam + diff, eff = beam * (1 - shade) + diff;
  const tcell = wx.temp + eff / (25 + 6.84 * wx.wind) - (plant.type === '수상 부유식' && eff > 50 ? 2 : 0); // Faiman
  const kT = 1 + GAMMA * (tcell - 25);
  const unit = Math.min(1, (eff / 1000) * kT * WIRING * INV_EFF * TR_EFF);
  return { t, sun, wx, beam, diff, poa, shade, track, tcell, unit, acMW: unit * l.avgFactor * plant.capacityMW, lossTemp: 1 - kT, lossShade: poa > 1 ? 1 - eff / poa : 0 };
}

export const blockCap = (l: Layout, b: Block) => (l.plant.capacityMW * b.area) / l.pvArea;
export const blockMW = (l: Layout, b: Block, s: State) => s.unit * b.factor * blockCap(l, b);

export interface Day { t0: number; step: number; t: number[]; ac: number[]; poa: number[]; ghi: number[]; dni: number[]; dhi: number[]; mwh: number[]; ess: number[]; soc: number[]; live: boolean }
const cache = new Map<string, Day>();
export function daySeries(l: Layout, ms: number): Day {
  const t0 = kstDayStart(ms), key = `${l.plant.id}|${t0}|${wxVersion}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (cache.size > 80) cache.clear();
  const step = 600000, d: Day = { t0, step, t: [], ac: [], poa: [], ghi: [], dni: [], dhi: [], mwh: [], ess: [], soc: [], live: true };
  const cap = l.plant.essMWh ?? 0, pmax = l.plant.essMW ?? 0;
  let e = 0, soc = cap * 0.12;
  for (let i = 0; i <= 144; i++) {
    const t = t0 + i * step, s = stateAt(l, t), h = i / 6;
    if (i < 144) d.live &&= s.wx.live;
    d.t.push(t); d.ac.push(s.acMW); d.poa.push(s.poa); d.ghi.push(s.wx.ghi); d.dni.push(s.wx.dni); d.dhi.push(s.wx.dhi);
    d.mwh.push(e); d.soc.push(cap ? soc / cap : 0);
    // ESS 운전 가정: 10~16시 충전, 17~22시 방전 (양수 = 충전)
    let p = 0;
    if (cap && h >= 10 && h < 16) p = Math.min(pmax, s.acMW * 0.7, (cap * 0.95 - soc) * 6);
    if (cap && h >= 17 && h < 22) p = -Math.min(pmax, (soc - cap * 0.1) / Math.max(1 / 6, 22 - h));
    d.ess.push(p);
    soc += (p / 6) * (p > 0 ? 0.96 : 1.02);
    e += s.acMW / 6;
  }
  cache.set(key, d);
  return d;
}
export function sample(d: Day, k: 'ac' | 'mwh' | 'ess' | 'soc' | 'poa' | 'ghi' | 'dni' | 'dhi', t: number) {
  const i = Math.min(143.999, Math.max(0, (t - d.t0) / d.step)), a = Math.floor(i);
  return d[k][a] + (d[k][a + 1] - d[k][a]) * (i - a);
}
