// Open-Meteo 기상 데이터. 범위를 벗어난 날짜는 청천 모델로 대체한다.
import { clearSky, extraterrestrial, kst, sunPosition } from './sun';

const VARS = {
  temp: 'temperature_2m', rh: 'relative_humidity_2m', rain: 'precipitation', snow: 'snowfall', cloud: 'cloud_cover',
  press: 'surface_pressure', vis: 'visibility', wind: 'wind_speed_10m', wdir: 'wind_direction_10m',
  ghi: 'shortwave_radiation_instant', dni: 'direct_normal_irradiance_instant', dhi: 'diffuse_radiation_instant',
  toa: 'terrestrial_radiation_instant',
} as const;
type Key = keyof typeof VARS;
export type Wx = Record<Key, number> & { live: boolean };

interface Series { t0: number; n: number; v: Partial<Record<Key, number[]>> }
const store = new Map<string, Series>();
export let wxVersion = 0;
export let wxFetchedAt = 0;
export let wxError = '';

export interface Site { key: string; lat: number; lon: number }

async function fetchSites(sites: Site[], keys: Key[]) {
  const q = new URLSearchParams({
    latitude: sites.map((s) => s.lat.toFixed(3)).join(), longitude: sites.map((s) => s.lon.toFixed(3)).join(),
    hourly: keys.map((k) => VARS[k]).join(), past_days: '1', forecast_days: '3',
    wind_speed_unit: 'ms', timeformat: 'unixtime', timezone: 'Asia/Seoul',
  });
  const r = await fetch('https://api.open-meteo.com/v1/forecast?' + q);
  if (!r.ok) throw new Error('Open-Meteo ' + r.status);
  const j = await r.json();
  (Array.isArray(j) ? j : [j]).forEach((d, i) => {
    const v: Series['v'] = {};
    for (const k of keys) v[k] = d.hourly[VARS[k]];
    store.set(sites[i].key, { t0: d.hourly.time[0] * 1000, n: d.hourly.time.length, v });
  });
}

export async function loadWeather(plants: Site[], regions: Site[]) {
  try {
    await Promise.all([
      fetchSites(plants, Object.keys(VARS) as Key[]),
      fetchSites(regions, ['ghi', 'cloud', 'temp']),
    ]);
    wxFetchedAt = Date.now();
    wxError = '';
  } catch (e) {
    wxError = (e as Error).message;
  }
  wxVersion++;
}

const T_CLIM = [2, 3.5, 7.5, 13, 18, 21.5, 25.5, 26.5, 22, 16.5, 10, 4]; // 전남·전북 월평균 기온 근사(℃)

export function weatherAt(site: Site, ms: number): Wx {
  const s = store.get(site.key);
  const sun = sunPosition(ms, site.lat, site.lon);
  const i = s ? (ms - s.t0) / 3600000 : -1;
  if (s && i >= 0 && i <= s.n - 1) {
    const a = Math.min(Math.floor(i), s.n - 2), f = i - a;
    const g = (k: Key) => { const v = s.v[k]; return v ? (v[a] ?? 0) * (1 - f) + (v[a + 1] ?? v[a] ?? 0) * f : 0; };
    const o = { live: true } as Wx;
    for (const k of Object.keys(VARS) as Key[]) o[k] = g(k);
    o.wdir = s.v.wdir?.[Math.round(i)] ?? 0;
    if (sun.alt <= 0) o.ghi = o.dni = o.dhi = o.toa = 0;
    return o;
  }
  const d = kst(ms), h = d.getUTCHours() + d.getUTCMinutes() / 60;
  return {
    ...clearSky(sun), live: false, toa: extraterrestrial(ms, sun), cloud: 0, rain: 0, snow: 0, rh: 60, press: 1013,
    vis: 20000, wind: 2.5, wdir: 0, temp: T_CLIM[d.getUTCMonth()] + 4.5 * Math.cos(((h - 14.5) / 12) * Math.PI),
  };
}
