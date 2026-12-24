import * as THREE from 'three';
import { rng } from '../layout';

function canvas(size: number, paint: (c: CanvasRenderingContext2D, r: () => number) => void, repeat: number) {
  const el = document.createElement('canvas'); el.width = el.height = size;
  paint(el.getContext('2d')!, rng(size + repeat));
  const t = new THREE.CanvasTexture(el);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / repeat, 1 / repeat); // UV 단위 = m
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const speck = (base: string, tones: string[], n: number, max: number) => (c: CanvasRenderingContext2D, r: () => number) => {
  c.fillStyle = base; c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < n; i++) {
    c.globalAlpha = 0.15 + r() * 0.4; c.fillStyle = tones[Math.floor(r() * tones.length)];
    const s = 1 + r() * max, x = r() * 512, y = r() * 512;
    for (const dx of [0, -512]) for (const dy of [0, -512]) { c.beginPath(); c.ellipse(x + dx + 256 * 0, y + dy, s, s * (0.5 + r() * 0.5), 0, 0, 7); c.fill(); }
  }
  c.globalAlpha = 1;
};
export const grassTex = () => canvas(512, speck('#6d7048', ['#59633a', '#7f7c54', '#8b8460', '#4d5834', '#75794a'], 5200, 6), 36);
export const gravelTex = () => canvas(512, speck('#8f8d86', ['#a5a39b', '#77756f', '#b3b0a6', '#696862'], 7000, 3), 14);
export const roadTex = () => canvas(512, speck('#a39a84', ['#b3aa94', '#8f8671', '#999078'], 4200, 4), 22);

/** 데이터 색상 모드용: 셀은 흰색, 프레임만 어두운 모듈 격자 */
export function gridTex() {
  const el = document.createElement('canvas'); el.width = 1024; el.height = 256;
  const c = el.getContext('2d')!; c.fillStyle = '#fff'; c.fillRect(0, 0, 1024, 256);
  c.fillStyle = '#8a8a8a';
  for (let i = 0; i <= 21; i++) c.fillRect((i * 1024) / 21 - 1.5, 0, 3, 256);
  for (const y of [0, 126, 253]) c.fillRect(0, y, 1024, 4);
  const t = new THREE.CanvasTexture(el); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false;
  return t;
}
