// 하늘: 태양 고도에 따라 낮 → 노을 → 박명 → 밤으로 바뀐다. 화면의 하늘과 패널에 비치는 하늘이 같은 식을 쓴다
import * as THREE from 'three';

const SKY = `
uniform vec3 sun; uniform float alt, cloud, drift;
float h2( vec2 p ) { p = fract( p * vec2( 127.34, 311.71 ) ); p += dot( p, p + 34.23 ); return fract( p.x * p.y ); }
float n2( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f ); return mix( mix( h2( i ), h2( i + vec2( 1, 0 ) ), f.x ), mix( h2( i + vec2( 0, 1 ) ), h2( i + 1. ), f.x ), f.y ); }
float fbm( vec2 p ) { float s = 0., a = .5; for ( int i = 0; i < 5; i ++ ) { s += a * n2( p ); p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p; a *= .5; } return s; }
vec3 sky( vec3 n, float discR ) {
  float h = max( n.y, 0. ), day = smoothstep( -5., 9., alt ), gold = smoothstep( -5., 1.5, alt ) * ( 1. - smoothstep( 6., 17., alt ) ), dusk = smoothstep( -11., -4., alt ) * ( 1. - smoothstep( -2., 3., alt ) );
  float c = dot( normalize( n.xz + 1e-5 ), normalize( sun.xz + 1e-5 ) ) * .5 + .5, near = c * c * ( .4 + .6 * c );   // 해가 있는 쪽일수록 1
  vec3 zen = mix( vec3( .005, .009, .024 ), vec3( .10, .25, .62 ), day ), hor = mix( vec3( .014, .022, .046 ), vec3( .62, .76, .92 ), day );
  zen = mix( zen, vec3( .055, .08, .19 ), gold ); hor = mix( hor, mix( vec3( .27, .17, .21 ), vec3( 1.05, .36, .06 ), near ), gold );
  zen = mix( zen, vec3( .035, .04, .11 ), dusk ); hor = mix( hor, mix( vec3( .10, .08, .16 ), vec3( .80, .22, .07 ), near ), dusk * .85 );
  vec3 mid = mix( vec3( .17, .13, .21 ), vec3( .56, .20, .12 ), near ); float g = max( gold, dusk * .55 );
  float t = pow( h, .45 ); vec3 col = mix( hor, zen, t ); col = mix( col, mid * mix( 1., .38, dusk ), g * smoothstep( .0, .22, t ) * ( 1. - smoothstep( .3, .8, t ) ) * .75 );
  float s = max( dot( n, sun ), 0. ), up = smoothstep( -1.2, .4, alt );
  vec3 sc = mix( vec3( 1., .42, .12 ), vec3( 1., .92, .8 ), smoothstep( 1., 18., alt ) );
  col += sc * ( pow( s, 12. ) * .14 * g + pow( s, 90. ) * mix( .3, .5, g ) + ( discR > 0. ? pow( s, 1400. ) * 1.7 : 0. ) ) * max( up, dusk * .4 );
  float w = 0.;
  if ( n.y > .004 ) {   // 구름: 멀수록 납작하게 겹쳐 보이는 띠구름
    vec2 q = n.xz / ( n.y + .09 ); float f = fbm( q * vec2( .55, .8 ) + drift ) * .72 + fbm( q * 2.3 - drift * 2. ) * .28, lo = mix( .56, .3, cloud );
    w = smoothstep( lo, lo + .24, f ) * smoothstep( .004, .05, n.y ) * .9;
    float thick = smoothstep( lo + .06, lo + .34, f ), rim = pow( s, 7. );
    vec3 lit = mix( mix( vec3( .02, .025, .045 ), vec3( .95, .97, 1. ), day ), mix( vec3( .27, .16, .20 ), vec3( 1.15, .38, .09 ), near ), g ), sh = mix( mix( vec3( .012, .016, .03 ), vec3( .52, .58, .66 ), day ), mix( vec3( .075, .065, .11 ), vec3( .16, .08, .085 ), near ), g );
    lit *= mix( 1., .5, dusk ); sh *= mix( 1., .45, dusk );
    col = mix( col, mix( lit, sh, thick ) + sc * rim * ( 1. - thick ) * 1.1 * g, w );
  }
  if ( discR > 0. ) col += sc * smoothstep( discR, discR * .8, acos( min( dot( n, sun ), 1. ) )  ) * mix( 26., 11., g ) * up * ( 1. - w * .72 );
  return col;
}`;
const uniforms = () => ({ sun: { value: new THREE.Vector3(0, 1, 0) }, alt: { value: 30 }, cloud: { value: 0.3 }, drift: { value: 0 } });
const QV = 'attribute vec3 ray; varying vec3 d; void main() { d = ray; gl_Position = vec4( position.xy, 0., 1. ); }';

export class Sky {
  private u = uniforms(); private v = { h: { value: 100 }, fade: { value: 1 }, tint: { value: new THREE.Color(1, 1, 1) } };
  private env = new THREE.Scene(); private cam = new THREE.Camera(); private rays = new THREE.BufferAttribute(new Float32Array(12), 3); private quad: THREE.Mesh; private inv = new THREE.Matrix4();
  // 위성사진에 노을빛을 곱한다
  private grade = new THREE.ShaderMaterial({ uniforms: this.v, vertexShader: QV, fragmentShader: 'uniform vec3 tint; uniform float fade; void main() { gl_FragColor = vec4( mix( vec3( 1. ), tint, fade ), 1. ); }', depthTest: false, depthWrite: false, transparent: true, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  // 지평선 위는 하늘, 아래는 거리에 따라 짙어지는 연무
  private dome = new THREE.ShaderMaterial({
    uniforms: { ...this.u, ...this.v }, vertexShader: QV, depthTest: false, depthWrite: false, transparent: true,
    fragmentShader: `varying vec3 d; uniform float h, fade; ${SKY}
      void main() { vec3 n = normalize( d ); float a = 1., R = .0068;
        if ( n.y < 0. ) { float L = h / max( -n.y, 1e-5 ); a = 1. - exp( -pow( L / 5200., 1.35 ) ); a *= fade; if ( a < .004 ) discard; n = normalize( vec3( n.x, .0, n.z ) ); R = 0.; }
        gl_FragColor = vec4( sky( n, R ), 1. );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb += ( fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - .5 ) / 255.; gl_FragColor = vec4( gl_FragColor.rgb * a, a ); }`,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  constructor() {
    const g = new THREE.PlaneGeometry(2, 2); g.setAttribute('ray', this.rays); this.quad = new THREE.Mesh(g); this.quad.frustumCulled = false;
    this.env.add(new THREE.Mesh(new THREE.SphereGeometry(50, 64, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: this.u, vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }',
      fragmentShader: `varying vec3 d; ${SKY} void main() { vec3 n = normalize( d ), c = sky( vec3( n.x, max( n.y, 0. ), n.z ), .035 ); if ( n.y < 0. ) c = mix( c, vec3( .16, .15, .11 ) * smoothstep( -5., 9., alt ), smoothstep( 0., -.12, n.y ) ); gl_FragColor = vec4( min( c, 18. ), 1. ); }`,
    })));
  }
  set(dir: THREE.Vector3, alt: number, cloud: number) {
    this.u.sun.value.copy(dir); this.u.alt.value = alt; this.u.cloud.value = cloud;
    // 지면에 곱하는 빛깔: 낮 → 금빛 → 해 질 녘 → 밤
    const K: [number, number, number, number][] = [[-9, 0.5, 0.56, 0.78], [-4, 0.56, 0.5, 0.62], [0, 0.82, 0.58, 0.48], [5, 1, 0.78, 0.55], [16, 1, 1, 1]];
    let i = 0; while (i < 3 && alt > K[i + 1][0]) i++; const a = K[i], b = K[i + 1], t = Math.min(1, Math.max(0, (alt - a[0]) / (b[0] - a[0])));
    this.v.tint.value.setRGB(a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, THREE.LinearSRGBColorSpace);
  }
  envMap(p: THREE.PMREMGenerator) { return p.fromScene(this.env, 0, 0.1, 100); }
  /** 모델보다 먼저 화면에 깐다. fade: 축소했을 때 원래 지도 색으로 돌아가는 정도 */
  draw(r: THREE.WebGLRenderer, cam: THREE.PerspectiveCamera, fade: number, time: number) {
    const v = new THREE.Vector3(); this.inv.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
    [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([x, y], i) => { v.set(x, y, 0.5).applyMatrix4(this.inv).sub(cam.position).normalize(); this.rays.setXYZ(i, v.x, v.y, v.z); });
    // 모서리 방향을 같은 깊이 평면 위로 맞춰야 화면 안에서 직선으로 보간된다
    const f = new THREE.Vector3(); for (let i = 0; i < 4; i++) f.add(v.fromBufferAttribute(this.rays, i)); f.normalize();
    for (let i = 0; i < 4; i++) { v.fromBufferAttribute(this.rays, i); v.divideScalar(v.dot(f)); this.rays.setXYZ(i, v.x, v.y, v.z); }
    this.rays.needsUpdate = true; this.v.h.value = cam.position.y; this.v.fade.value = fade; this.u.drift.value = time * 0.0025;
    for (const m of [this.grade, this.dome]) { this.quad.material = m; r.render(this.quad, this.cam); }
  }
}
