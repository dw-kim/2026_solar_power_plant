// 틈새 음영(ambient occlusion): 깊이만으로 부품이 맞닿은 곳을 어둡게 해 입체감을 살린다
import * as THREE from 'three';

const VS = 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const AO = `
varying vec2 u; uniform sampler2D tD; uniform mat4 iP; uniform vec2 px; uniform float R, K;
vec3 at(vec2 q) { vec4 p = iP * vec4(vec3(q, textureLod(tD, q, 0.0).x) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
void main() {
  if (textureLod(tD, u, 0.0).x > 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 P = at(u), a = at(u + vec2(px.x, 0.0)) - P, b = P - at(u - vec2(px.x, 0.0)), c = at(u + vec2(0.0, px.y)) - P, d = P - at(u - vec2(0.0, px.y));
  vec3 N = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(d.z) ? c : d));
  float ph = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2832, sr = K * R / -P.z, sum = 0.0;
  for (int i = 0; i < 28; i++) {
    float t = (float(i) + 0.5) / 28.0, w = ph + float(i) * 2.39996; vec2 o = vec2(cos(w), sin(w)) * t * sr;
    vec3 v = at(u + o * px) - P; float vv = dot(v, v), f = max(R * R - vv, 0.0) / (R * R);
    sum += f * f * max(dot(v, N) - 0.004 * R - 0.0008 * -P.z, 0.0) / (sqrt(vv) + 0.001 * R) * (0.35 + 0.65 * t);
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - sum / 28.0 * 3.4, 0.0, 1.0)), 1.0);
}`;
const MIX = `
varying vec2 u; uniform sampler2D tC, tD, tA; uniform vec2 px; uniform mat4 iP; uniform float on;
float z(vec2 q) { vec4 p = iP * vec4(vec3(q, textureLod(tD, q, 0.0).x) * 2.0 - 1.0, 1.0); return p.z / p.w; }
void main() {
  vec4 c = textureLod(tC, u, 0.0); float k = 1.0;
  if (on > 0.5) { float z0 = z(u), s = 0.0, w = 0.0; for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) { vec2 q = u + vec2(float(i), float(j)) * px * 1.5; float g = exp(-abs(z(q) - z0) / (0.004 * -z0)); s += textureLod(tA, q, 0.0).x * g; w += g; } k = s / w; }
  // 완전히 검어지지 않게 하고 그늘에는 살짝 차가운 색을 남긴다
  gl_FragColor = vec4(c.rgb * mix(vec3(0.07, 0.085, 0.1), vec3(1.0), k), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class AoRenderer {
  enabled = true;
  /** 음영이 퍼지는 거리 (m) */ radius = 0.1;
  private rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
  private ra = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); private cam = new THREE.Camera();
  private ao = this.mat(AO, { tD: { value: this.rt.depthTexture }, R: { value: 1 }, K: { value: 1 } }, false);
  private mix = this.mat(MIX, { tC: { value: this.rt.texture }, tD: { value: this.rt.depthTexture }, tA: { value: this.ra.texture }, on: { value: 1 } }, true);
  private mat(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, toneMapped: boolean) { return new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms: { iP: { value: new THREE.Matrix4() }, px: { value: new THREE.Vector2() }, ...uniforms }, depthTest: false, depthWrite: false, toneMapped }); }
  constructor(private r: THREE.WebGLRenderer) { this.quad.frustumCulled = false; }

  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera) {
    const s = this.r.getDrawingBufferSize(new THREE.Vector2());
    if (this.rt.width !== s.x || this.rt.height !== s.y) { this.rt.setSize(s.x, s.y); this.ra.setSize(s.x, s.y); }
    this.r.setRenderTarget(this.rt); this.r.render(scene, cam);
    for (const m of [this.ao, this.mix]) { m.uniforms.iP.value.copy(cam.projectionMatrixInverse); m.uniforms.px.value.set(1 / s.x, 1 / s.y); }
    this.ao.uniforms.R.value = this.radius; this.ao.uniforms.K.value = (cam.projectionMatrix.elements[5] * s.y) / 2; this.mix.uniforms.on.value = this.enabled ? 1 : 0;
    if (this.enabled) { this.quad.material = this.ao; this.r.setRenderTarget(this.ra); this.r.render(this.quad, this.cam); }
    this.quad.material = this.mix; this.r.setRenderTarget(null); this.r.render(this.quad, this.cam);
  }
}
