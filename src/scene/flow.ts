import * as THREE from 'three';
import type { P2 } from '../layout';

/** 흐름 표현 색: 전력은 청록빛, 154 kV 송전선로는 연두색, ESS 직류는 호박색, 통신은 보라색 */
export const FLOW = { power: '#27b4ff', line: '#4dff6a', dc: '#ff9a3a', data: '#8f6bff' };

type Look = 'fiber' | 'wave' | 'data';
const NOISE = 'float hash(float n){ return fract(sin(n*127.1+11.7)*43758.5453); }';
const raw = (c: string) => new THREE.Color(c).convertLinearToSRGB();
// 빛은 더하고 알파만큼 배경을 가린다 (한 번에 그리는 가산 + 어두운 바탕)
const GLOW = { transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor } as const;

/** 꺾이는 곳을 둥글리고 고르게 나눈 중심선 */
function smoothPath(p: P2[], radius: number, step: number): P2[] {
  const q = p.filter((v, i) => !i || Math.hypot(v[0] - p[i - 1][0], v[1] - p[i - 1][1]) > 0.5), out: P2[] = [];
  if (q.length < 2) return [];
  const add = (v: P2) => { const l = out[out.length - 1]; if (!l) return void out.push(v); const d = Math.hypot(v[0] - l[0], v[1] - l[1]), n = Math.ceil(d / step); for (let i = 1; i <= n; i++) out.push([l[0] + ((v[0] - l[0]) * i) / n, l[1] + ((v[1] - l[1]) * i) / n]); };
  add(q[0]);
  for (let i = 1; i < q.length - 1; i++) {
    const [a, b, c] = [q[i - 1], q[i], q[i + 1]], la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), r = Math.min(radius, la * 0.45, lc * 0.45);
    const s: P2 = [b[0] + ((a[0] - b[0]) * r) / la, b[1] + ((a[1] - b[1]) * r) / la], e: P2 = [b[0] + ((c[0] - b[0]) * r) / lc, b[1] + ((c[1] - b[1]) * r) / lc];
    for (let k = 0; k <= 7; k++) { const t = k / 7, u = 1 - t; add([u * u * s[0] + 2 * u * t * b[0] + t * t * e[0], u * u * s[1] + 2 * u * t * b[1] + t * t * e[1]]); }
  }
  add(q[q.length - 1]); return out;
}

const VERT = `uniform float uW,uY,uTime,uDir,uP,uAmp; attribute float aL; varying vec2 vU; varying float vE,vH;
  void main(){ vU=uv; vE=min(uv.x,aL-uv.x); vec3 p=position+normal*uv.y*uW; float h=0.;
    if(uAmp>0.){ // 선마다 물결 하나가 처음부터 끝까지 한 번 지나가고, 쉬었다가 다음 물결이 온다
      float run=clamp(aL/70.,3.5,9.),cyc=run+7.,t=mod(uTime+fract(sin(aL*12.9898)*437.58)*cyc,cyc)/run,W=min(uP*.85,aL*.3+uW);
      float c=mix(-W*1.6,aL+W*1.6,t),s=uDir>0.?uv.x:aL-uv.x,d=(s-c+uv.y*uW*1.4)/W; // 폭 방향으로 비스듬한 마루
      h=t<1.?exp(-d*d*2.6)*smoothstep(0.,uP*.2,vE):0.; }
    vH=h; p.y+=uY+h*uAmp; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`;

const FRAG: Record<Look, string> = {
  // 광섬유 다발: 가닥마다 주기·속도·위상이 다른 혜성 꼬리가 달린다
  fiber: `void main(){ float v=vU.y,px=fwidth(v),end=smoothstep(0.,uW*1.2,vE),bed=pow(max(0.,1.-v*v),1.5); vec3 g=uColor*pow(1.-abs(v),2.5)*.34; float hot=0.;
      for(int i=0;i<11;i++){ float k=float(i),r=hash(k),r2=hash(k+40.),P=uP*(.75+r*.9);
        float c=((k+.5)/11.*2.-1.)*.74+.09*sin(vU.x/uP*(1.6+r*2.2)+k*2.4+uTime*uDir*.35);
        float w=.018+.02*r2,l=smoothstep(w+px*1.1,max(0.,w-px*.6),abs(v-c))*min(1.,(w*1.7)/max(px,.001)+.35);
        float f=fract(vU.x/P*uDir-uTime*(.42+.4*r2)+r*7.),tail=pow(f,5.),head=smoothstep(.955,.985,f)*smoothstep(1.,.992,f);
        float dx=(1.-f)*P-.02*P,q=exp(-(dx*dx+pow((v-c)*uW,2.))/(uW*uW*.022));
        g+=(uColor*(.2+.95*tail)+vec3(.55,.9,1.)*tail*tail*.45)*l*(.55+.6*r2); hot+=head*l+q*.55*step(.35,r2); }
      g+=mix(uColor,vec3(1.),.72)*hot; gl_FragColor=vec4(g*end*uLevel,bed*.6*end*uLevel); }`,
  // 점 물결: 마루가 밝고 가장자리로 갈수록 흩어진다
  wave: `void main(){ if(vH<.02) discard; vec2 q=vec2(vU.x/uC-uTime*uDir*2.2,(vU.y*.5+.5)*13.),id=floor(q),c=fract(q)-.5,fw=fwidth(q);
      float r=hash(id.x*1.31+id.y*17.7),edge=pow(1.-abs(vU.y),.7)*smoothstep(.02,.4,vH),crest=smoothstep(.42,1.,vH);
      float R=.17+.14*crest+.07*r,aa=max(fw.x,fw.y),d=length(c*vec2(min(1.,uC*13./(2.*uW)),1.)),dt=smoothstep(R+aa*.6,max(0.,R-aa*.6),d)*min(1.,.5/max(aa,.001)*.8);
      float run=vH*vH*.5,tw=.65+.35*sin(uTime*4.+r*40.),glint=step(.965,r);
      vec3 col=mix(uColor*vec3(.45,.62,1.),mix(uColor,vec3(.85,1.,1.),.55),clamp(crest*.8+run*.6,0.,1.));
      vec3 g=col*dt*(.42+1.05*crest+.9*run)*tw+vec3(.8,.97,1.)*glint*exp(-dot(c,c)*26.)*1.2+uColor*(.05+.12*run)*crest;
      gl_FragColor=vec4(g*edge*uLevel,.3*edge*(.35+crest)*uLevel); }`,
  // 통신: 가는 선 위를 작은 데이터 조각이 오간다
  data: `void main(){ float v=vU.y,av=abs(v),px=fwidth(v),end=smoothstep(0.,uW,vE); float line=smoothstep(.1+px,.05,av);
      float x=vU.x/uP*5.-uTime*uDir*2.4,id=floor(x),f=fract(x),on=step(.42,hash(id)),len=.25+.5*hash(id+9.);
      float pk=on*smoothstep(0.,.06,f)*smoothstep(len+.06,len,f)*smoothstep(.34+px,.24,av),halo=on*pow(1.-av,2.)*smoothstep(len+.3,len*.5,f)*.35;
      gl_FragColor=vec4((uColor*(line*.3*(1.-pk)+halo*(1.-pk))+mix(uColor,vec3(1.),.22)*pk*.95)*end*uLevel,(pow(1.-av,1.5)*.45+pk*.55)*end*uLevel); }`,
};

/** 전력/통신 흐름: 카메라 거리와 무관하게 비슷한 화면 두께를 갖는 빛의 띠 */
export class Flow {
  mesh = new THREE.Group();
  private u: Record<string, THREE.IUniform>[] = [];
  /** scale: 띠 폭 배율. wave를 켜면 점 물결을 위에 띄운다 */
  constructor(paths: P2[][], color: string, private opt: { look?: 'fiber' | 'data'; scale?: number; wave?: boolean } = {}) {
    const k = opt.scale ?? 1, lines = paths.map((p) => smoothPath(p, 9 * k, 4));
    this.add(lines, opt.look ?? 'fiber', color, 1); if (opt.wave) this.add(lines, 'wave', color, 8);
  }
  private add(lines: P2[][], look: Look, color: string, cols: number) {
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], al: number[] = [], idx: number[] = [];
    for (const p of lines) {
      if (p.length < 2) continue;
      const s = [0]; for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
      const L = s[s.length - 1], k0 = pos.length / 3;
      p.forEach(([x, z], i) => {
        const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        for (let c = 0; c <= cols; c++) { pos.push(x, 0, z); nor.push(-(b[1] - a[1]) / l, 0, (b[0] - a[0]) / l); uv.push(s[i], (c / cols) * 2 - 1); al.push(L); }
        if (i) for (let c = 0; c < cols; c++) { const n = k0 + i * (cols + 1) + c, m = n - cols - 1; idx.push(m, m + 1, n, m + 1, n + 1, n); }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aL', new THREE.Float32BufferAttribute(al, 1)); g.setIndex(idx);
    const u = Object.fromEntries(['uTime', 'uW', 'uY', 'uLevel', 'uDir', 'uP', 'uC', 'uAmp'].map((n) => [n, { value: 1 }])) as Record<string, THREE.IUniform>; u.uColor = { value: raw(color) };
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ ...GLOW, uniforms: u, vertexShader: VERT, fragmentShader: `uniform float uTime,uLevel,uDir,uP,uW,uC; uniform vec3 uColor; varying vec2 vU; varying float vE,vH; ${NOISE} ${FRAG[look]}` }));
    m.frustumCulled = false; m.renderOrder = look === 'wave' ? 11 : 10; this.mesh.add(m); this.u.push(u);
  }
  update(time: number, dist: number, level: number, dir = 1) {
    const k = this.opt.scale ?? 1, data = this.opt.look === 'data', w = Math.min(13, Math.max(0.5, dist * 0.0078)) * k * (data ? 0.3 : 1);
    this.u.forEach((u, i) => {
      const W = i ? w * 2.2 : w;
      u.uTime.value = time; u.uW.value = W; u.uLevel.value = level; u.uDir.value = dir;
      // 주기는 2배 단위로만 바꿔, 확대하는 동안 무늬가 미끄러지지 않게 한다
      u.uP.value = 2 ** Math.round(Math.log2(Math.min(150, Math.max(16, dist * 0.13)))); u.uC.value = 2 ** Math.round(Math.log2((2 * W) / 13));
      u.uY.value = (dist > 650 ? 3.4 : 0.35) + (i ? w * 0.35 : 0); u.uAmp.value = i ? w * 2.7 : 0;
    });
    this.mesh.visible = level > 0.02;
  }
}

/** 가공 송전선을 따라 흐르는 전력: 처진 전선 곡선을 카메라 쪽으로 세운 띠에, 전선을 감고 도는 빛줄기를 그린다 */
export class WireFlow {
  mesh: THREE.Mesh;
  private u: Record<string, THREE.IUniform>;
  /** wires: 전선별 점 목록(송전 방향 순서), phase: 0~1 위상차(3상) */
  constructor(wires: { pts: THREE.Vector3[]; phase: number }[], color: string) {
    const pos: number[] = [], tan: number[] = [], uv: number[] = [], ph: number[] = [], idx: number[] = [];
    for (const { pts, phase } of wires) {
      let len = 0; const k0 = pos.length / 3;
      pts.forEach((p, i) => {
        const t = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(i - 1, 0)]).normalize();
        if (i) len += p.distanceTo(pts[i - 1]);
        for (const s of [-1, 1]) { pos.push(p.x, p.y, p.z); tan.push(t.x, t.y, t.z); uv.push(len, s); ph.push(phase); }
        if (i) { const k = k0 + i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aTan', new THREE.Float32BufferAttribute(tan, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aPh', new THREE.Float32BufferAttribute(ph, 1)); g.setIndex(idx);
    this.u = { uTime: { value: 0 }, uPx: { value: 0.0056 }, uLevel: { value: 1 }, uColor: { value: raw(color) } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      ...GLOW, uniforms: this.u,
      // 폭은 카메라 거리에 비례시켜 멀리서도 같은 굵기로 보인다
      vertexShader: `attribute vec3 aTan; attribute float aPh; uniform float uPx; varying vec2 vU; varying float vP,vW;
        void main(){ vU=uv; vP=aPh; vec3 wp=(modelMatrix*vec4(position,1.)).xyz,e=cameraPosition-wp; float d=length(e); vec3 s=cross(aTan,e/d); s/=max(length(s),.05); vW=max(.3,d*uPx);
          gl_Position=projectionMatrix*viewMatrix*vec4(wp+s*uv.y*vW,1.); }`,
      fragmentShader: `uniform float uTime,uLevel; uniform vec3 uColor; varying vec2 vU; varying float vP,vW; ${NOISE}
        void main(){ float v=vU.y,av=abs(v),px=fwidth(v),halo=pow(1.-av,3.); vec3 g=uColor*(halo*.12+smoothstep(.09+px,.02,av)*.4);
          for(int i=0;i<3;i++){ float k=float(i),P=150.*(1.+.27*k),f=fract(vU.x/P-uTime*(.4+.07*k)+vP+k*.37+hash(k+vP*9.)*.4),tail=pow(f,7.);
            float c=.42*sin(vU.x*.16-uTime*2.2+k*2.094+vP*6.28)*smoothstep(1.,.75,f),l=smoothstep(.09+px,.02,abs(v-c));
            float dx=(1.-f)*P-vW*1.2,q=exp(-(dx*dx*.5+pow((v-c)*vW,2.))/(vW*vW*.035));
            g+=(uColor*(.08+1.05*tail)+mix(uColor,vec3(1.),.6)*tail*tail*.3)*l+uColor*halo*tail*.55+mix(uColor,vec3(1.),.8)*q; }
          gl_FragColor=vec4(g*uLevel,halo*.42*uLevel); }`,
    }));
    this.mesh.renderOrder = 12; this.mesh.frustumCulled = false;
  }
  update(t: number, level: number) { this.u.uTime.value = t; this.u.uLevel.value = level; this.mesh.visible = level > 0.01; }
}
