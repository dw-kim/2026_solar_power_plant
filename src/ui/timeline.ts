import { hhmm, kst, kstDayStart, sunPosition, sunTimes, ymd } from '../sun';

/** 하단 태양 궤적 막대: 고도 곡선 위에서 시각을 끌어 옮긴다 */
export class Timeline {
  t = Date.now(); live = true; speed = 0;
  private key = ''; private lat = 34.7; private lon = 126.4;
  constructor(private el: HTMLElement, private change: () => void) {
    el.innerHTML = `<div class="ctl"><button id="live" aria-pressed="true">실시간</button><button id="play" aria-label="하루 재생">▶ 재생</button>
      <select id="day" aria-label="날짜 선택"><option value="today">오늘</option><option value="03-20">춘분</option><option value="06-21">하지</option><option value="09-23">추분</option><option value="12-22">동지</option></select></div>
      <div class="arc"><svg viewBox="0 0 1000 84" preserveAspectRatio="none" aria-hidden="true"></svg><i class="sun"></i><input type="range" min="0" max="1439" step="1" aria-label="시각"/><div class="ticks"></div></div>
      <div class="sunfo"></div>`;
    const inp = el.querySelector('input')!;
    inp.oninput = () => { this.live = false; this.speed = 0; this.t = kstDayStart(this.t) + +inp.value * 60000; this.sync(); };
    el.querySelector<HTMLButtonElement>('#live')!.onclick = () => { this.live = true; this.speed = 0; this.t = Date.now(); el.querySelector<HTMLSelectElement>('#day')!.value = 'today'; this.sync(); };
    el.querySelector<HTMLButtonElement>('#play')!.onclick = () => { this.speed = this.speed ? 0 : 1; if (this.speed) this.live = false; this.sync(); };
    el.querySelector<HTMLSelectElement>('#day')!.onchange = (e) => {
      const v = (e.target as HTMLSelectElement).value, tod = this.t - kstDayStart(this.t);
      this.live = false;
      const day = v === 'today' ? kstDayStart(Date.now()) : Date.parse(`${kst(Date.now()).getUTCFullYear()}-${v}T00:00:00+09:00`);
      this.t = day + tod; this.sync();
    };
  }
  at(lat: number, lon: number) { if (Math.abs(lat - this.lat) + Math.abs(lon - this.lon) > 0.01) { this.lat = lat; this.lon = lon; this.draw(); } }
  set(t: number) { this.live = false; this.t = t; this.sync(); }
  tick(dt: number) {
    if (this.live) { const n = Date.now(); if (n - this.t > 1000) { this.t = n; this.sync(); } }
    else if (this.speed) {
      const d0 = kstDayStart(this.t), { rise, set } = sunTimes(this.t, this.lat, this.lon);
      this.t += dt * 1200; // 1초에 20분
      if (this.t > set + 1800000 || this.t < rise - 1800000) this.t = Math.max(d0, rise - 1800000);
      this.sync();
    }
  }
  sync() { this.draw(); this.change(); }
  draw() {
    const { el, t, lat, lon } = this, d0 = kstDayStart(t), key = d0 + '|' + lat.toFixed(2) + lon.toFixed(2);
    const Y = (a: number) => 62 - a * 0.72;
    if (key !== this.key) {
      this.key = key;
      let p = ''; for (let m = 0; m <= 1440; m += 12) p += `${m ? 'L' : 'M'}${(m / 1.44).toFixed(1)} ${Y(Math.max(-24, sunPosition(d0 + m * 60000, lat, lon).alt)).toFixed(1)}`;
      const { rise, set } = sunTimes(t, lat, lon), a = (rise - d0) / 86400, b = (set - d0) / 86400;
      el.querySelector('svg')!.innerHTML = `<defs><clipPath id="up"><rect x="0" y="0" width="1000" height="62"/></clipPath></defs><path d="${p}L1000 62L0 62Z" clip-path="url(#up)" class="day"/><path d="${p}" class="curve" vector-effect="non-scaling-stroke"/><line x1="0" x2="1000" y1="62" y2="62" class="hor" vector-effect="non-scaling-stroke"/>`;
      el.querySelector('.ticks')!.innerHTML = `<span style="left:${a / 10}%">일출 ${hhmm(rise)}</span><span style="left:50%">12:00</span><span style="left:${b / 10}%">일몰 ${hhmm(set)}</span>`;
    }
    const f = (t - d0) / 86400000, s = sunPosition(t, lat, lon), dot = el.querySelector<HTMLElement>('.sun')!;
    dot.style.left = f * 100 + '%'; dot.style.top = (Y(Math.max(-24, s.alt)) / 84) * 100 + '%'; dot.classList.toggle('down', s.alt <= 0);
    const inp = el.querySelector('input')!; inp.value = String(Math.floor(f * 1440)); inp.setAttribute('aria-valuetext', hhmm(t));
    el.querySelector('#live')!.setAttribute('aria-pressed', String(this.live));
    el.querySelector('#play')!.textContent = this.speed ? '❚❚ 정지' : '▶ 재생';
    el.querySelector('.sunfo')!.innerHTML = `<strong>${hhmm(t)}</strong><span>${ymd(t)}</span><svg viewBox="-20 -20 40 40" aria-hidden="true"><circle r="17"/><text y="-9">N</text>${s.alt > 0 ? `<g transform="rotate(${s.az.toFixed(1)})"><line y1="0" y2="${(-17 * Math.cos((s.alt * Math.PI) / 180)).toFixed(1)}"/><circle class="s" cy="${(-17 * Math.cos((s.alt * Math.PI) / 180)).toFixed(1)}" r="3.6"/></g>` : ''}</svg><p>태양 고도 <b>${s.alt.toFixed(1)}°</b><br/>방위각 <b>${s.az.toFixed(1)}°</b></p>`;
  }
}
