// 태양 위치 계산 (NOAA Solar Calculator 알고리즘) 및 일사 기하
const R = Math.PI / 180;

export interface Sun {
  /** 고도각(도) */ alt: number;
  /** 방위각(도, 북=0, 시계방향) */ az: number;
}

export function sunPosition(ms: number, lat: number, lon: number): Sun {
  const jd = ms / 86400000 + 2440587.5;
  const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * R) * (1.914602 - T * (0.004817 + 0.000014 * T))
    + Math.sin(2 * M * R) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * R) * 0.000289;
  const om = 125.04 - 1934.136 * T;
  const lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om * R);
  const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * R);
  const dec = Math.asin(Math.sin(eps * R) * Math.sin(lam * R));
  const y = Math.tan((eps / 2) * R) ** 2;
  const eqT = (4 / R) * (y * Math.sin(2 * L0 * R) - 2 * e * Math.sin(M * R) + 4 * e * y * Math.sin(M * R) * Math.cos(2 * L0 * R)
    - 0.5 * y * y * Math.sin(4 * L0 * R) - 1.25 * e * e * Math.sin(2 * M * R));
  const utcMin = (((ms / 60000) % 1440) + 1440) % 1440;
  const tst = (((utcMin + eqT + 4 * lon) % 1440) + 1440) % 1440;
  const ha = (tst / 4 - 180) * R;
  const la = lat * R;
  const sinAlt = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha);
  const alt = Math.asin(sinAlt);
  const az = Math.atan2(-Math.cos(dec) * Math.sin(ha), Math.sin(dec) * Math.cos(la) - Math.cos(dec) * Math.sin(la) * Math.cos(ha));
  // 대기 굴절 보정
  const h = alt / R;
  const refr = h > -0.575 && h < 85 ? 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * R) / 60 : 0;
  return { alt: h + refr, az: ((az / R) + 360) % 360 };
}

/** 남향 고정 경사면에 대한 입사각 코사인 */
export function cosIncidence(s: Sun, tilt: number) {
  const a = s.alt * R, b = tilt * R;
  return Math.sin(a) * Math.cos(b) + Math.cos(a) * Math.sin(b) * Math.cos((s.az - 180) * R);
}

/** 앞 열 그림자가 뒤 열 모듈 경사면을 가리는 비율 (0~1) */
export function rowShading(s: Sun, tilt: number, slope: number, pitch: number) {
  if (s.alt <= 0) return 0;
  const c = Math.cos((s.az - 180) * R);
  if (cosIncidence(s, tilt) <= 0) return 1;
  if (c <= 0.01) return 0;
  const T = Math.tan(s.alt * R) / c, b = tilt * R;
  const H = slope * Math.sin(b), d = slope * Math.cos(b);
  const t = (H - (pitch - d) * T) / (Math.sin(b) + Math.cos(b) * T);
  return Math.min(1, Math.max(0, t / slope));
}

/** 남북축 단축 추적기의 회전각(도, 동쪽 +). 앞뒤 열이 서로 가리지 않게 되돌림(backtracking) 적용 */
export function trackerAngle(s: Sun, gcr: number, max = 55) {
  if (s.alt <= 0) return 0;
  const e = Math.cos(s.alt * R) * Math.sin(s.az * R), th = Math.atan2(e, Math.sin(s.alt * R));
  const k = Math.cos(th) / gcr, back = k < 1 ? th - Math.sign(th) * Math.acos(k) : th;
  return Math.min(max, Math.max(-max, back / R));
}
/** 동서로 th도 기운 면에 대한 입사각 코사인 */
export const cosTracker = (s: Sun, th: number) => Math.sin(th * R) * Math.cos(s.alt * R) * Math.sin(s.az * R) + Math.cos(th * R) * Math.sin(s.alt * R);

/** 대기권 밖 수평면 일사 (W/m²) */
export function extraterrestrial(ms: number, s: Sun) {
  const doy = (ms / 86400000) % 365.2422;
  return Math.max(0, 1361 * (1 + 0.033 * Math.cos((2 * Math.PI * (doy - 3)) / 365.25)) * Math.sin(s.alt * R));
}

/** 청천(맑은 날) 모델: Meinel 직달 + 단순 산란 */
export function clearSky(s: Sun) {
  if (s.alt <= 0) return { ghi: 0, dni: 0, dhi: 0 };
  const am = 1 / (Math.sin(s.alt * R) + 0.50572 * (s.alt + 6.07995) ** -1.6364);
  const dni = 1361 * 0.7 ** (am ** 0.678);
  const dhi = 0.1 * dni + 12 * Math.min(1, s.alt / 10);
  return { dni, dhi, ghi: dni * Math.sin(s.alt * R) + dhi };
}

// 브라우저 시간대와 무관하게 KST로 다룬다
const KST = 9 * 3600000;
export const kst = (ms: number) => new Date(ms + KST);
export const kstDayStart = (ms: number) => Math.floor((ms + KST) / 86400000) * 86400000 - KST;
export const hhmm = (ms: number) => kst(ms).toISOString().slice(11, 16);
export const ymd = (ms: number) => kst(ms).toISOString().slice(0, 10);

/** 그날의 일출/일몰 (이분 탐색) */
export function sunTimes(ms: number, lat: number, lon: number) {
  const d0 = kstDayStart(ms), up = (t: number) => sunPosition(t, lat, lon).alt > -0.267; // 태양 윗변 기준(시반경)
  const find = (a: number, b: number) => {
    const ua = up(a);
    while (b - a > 20000) { const m = (a + b) / 2; if (up(m) === ua) a = m; else b = m; }
    return a;
  };
  return { rise: find(d0, d0 + 12.5 * 3600000), set: find(d0 + 12.5 * 3600000, d0 + 86399000) };
}
