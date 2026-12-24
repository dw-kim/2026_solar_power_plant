import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Blender에서 만든 GLB를 (지오메트리, 재질) 묶음으로 읽어 인스턴싱에 쓴다 */
export type Part = { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial };
export type Assets = Record<string, Part[]>;

export async function loadAssets(url: string): Promise<Assets> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const out: Assets = {}, mats = new Map<string, THREE.MeshStandardMaterial>();
  for (const node of gltf.scene.children) {
    const parts: Part[] = [];
    node.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const m = o.material as THREE.MeshStandardMaterial;
      if (!mats.has(m.name)) { mats.set(m.name, m); if (m.map) m.map.anisotropy = 16; }
      parts.push({ geo: o.geometry, mat: mats.get(m.name)! });
    });
    out[node.name] = parts;
  }
  return out;
}

export interface Placement { x: number; z: number; ry?: number; y?: number; s?: number; /** x, y, z 배율 */ sv?: [number, number, number] }
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
export function instances(parts: Part[], at: Placement[], cast = true): THREE.InstancedMesh[] {
  return parts.map(({ geo, mat }) => {
    const m = new THREE.InstancedMesh(geo, mat, at.length);
    at.forEach((p, i) => m.setMatrixAt(i, M.compose(new THREE.Vector3(p.x, p.y ?? 0, p.z), Q.setFromAxisAngle(UP, p.ry ?? 0), p.sv ? new THREE.Vector3(...p.sv) : new THREE.Vector3(p.s ?? 1, p.s ?? 1, p.s ?? 1))));
    m.castShadow = cast; m.receiveShadow = true;
    m.computeBoundingSphere();
    return m;
  });
}
