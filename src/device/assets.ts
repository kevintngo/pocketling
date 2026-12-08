import { BufferAttribute, BufferGeometry, Mesh, Sphere, Box3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Dims } from './shape';

interface Model {
  parts: Map<string, BufferGeometry>;
  dims: Dims;
}

export async function loadModel(url: string): Promise<Model> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const parts = new Map<string, BufferGeometry>();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!(o as Mesh).isMesh) return;
    const mesh = o as Mesh;
    const src = mesh.geometry;
    const pos = src.getAttribute('position');
    const out = new Float32Array(pos.count * 3);
    const e = mesh.matrixWorld.elements;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      out[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
      out[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      out[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(out, 3));
    g.setAttribute('normal', src.getAttribute('normal'));
    const bake = src.getAttribute('_bake');
    if (bake) g.setAttribute('bake', bake);
    g.setIndex(src.getIndex());
    g.boundingBox = new Box3().setFromBufferAttribute(g.getAttribute('position') as BufferAttribute);
    g.boundingSphere = g.boundingBox.getBoundingSphere(new Sphere());
    parts.set(mesh.name || o.name, g);
  });
  const dims = (gltf.scene.userData.dims ?? (gltf.scenes[0]?.userData as { dims?: Dims }).dims) as Dims;
  return { parts, dims };
}
