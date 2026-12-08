import {
  BackSide, Color, Mesh, PlaneGeometry, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, Texture, Vector3,
  WebGLRenderer, DoubleSide,
} from 'three';

export const KEY = {
  dir: new Vector3(-0.36, 0.42, 0.83).normalize(),
  dist: 55,
  size: 15,
  shadowDir: new Vector3(-0.27, 0.34, 0.9).normalize(),
};

const PAPER = new Color('#F3CDB8');

const roomMat = new ShaderMaterial({
  side: BackSide,
  depthWrite: false,
  uniforms: { paper: { value: PAPER } },
  vertexShader: `
    varying vec3 vDir;
    void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform vec3 paper;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      vec3 room = mix(vec3(0.030, 0.027, 0.024), vec3(0.012, 0.012, 0.013), smoothstep(0.0, 0.9, d.y));
      float behind = smoothstep(0.05, -0.35, d.z);
      float floorUnder = smoothstep(-0.15, -0.55, d.y) * smoothstep(0.85, 0.2, d.z);
      float lit = 0.42 + 0.25 * smoothstep(-0.6, 0.5, d.y) + 0.12 * smoothstep(0.2, -0.8, d.x);
      vec3 sweep = paper * lit;
      vec3 c = mix(room, sweep, max(behind, floorUnder * 0.8));
      gl_FragColor = vec4(c, 1.0);
    }`,
});

function softbox(scene: Scene, dir: Vector3, dist: number, w: number, h: number, color: Color, intensity: number, roll = 0, grad = 0) {
  const mat = new ShaderMaterial({
    side: DoubleSide,
    uniforms: { grad: { value: grad }, color: { value: color.clone().multiplyScalar(intensity) }, edge: { value: [0.06 * Math.min(w, h) / w, 0.06 * Math.min(w, h) / h] } },
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 color; uniform vec2 edge; uniform float grad;
      varying vec2 vUv;
      void main() {
        vec2 q = abs(vUv - 0.5) * 2.0;
        float m = (1.0 - smoothstep(1.0 - edge.x, 1.0, q.x)) * (1.0 - smoothstep(1.0 - edge.y, 1.0, q.y));
        float hot = 1.0 + 0.18 * (1.0 - dot(q, q) * 0.5);
        gl_FragColor = vec4(color * m * hot * mix(1.0, vUv.y * vUv.y, grad), 1.0);
      }`,
  });
  const m = new Mesh(new PlaneGeometry(w, h), mat);
  m.position.copy(dir).normalize().multiplyScalar(dist);
  m.lookAt(0, 0, 0);
  m.rotateZ(roll);
  scene.add(m);
  return m;
}

export function buildStudio(renderer: WebGLRenderer, size = 512): Texture {
  const scene = new Scene();
  scene.add(new Mesh(new SphereGeometry(90, 48, 24), roomMat));
  const warm = new Color(1.0, 0.93, 0.84), cool = new Color(0.86, 0.93, 1.05), neutral = new Color(0.97, 0.98, 1.0);
  softbox(scene, KEY.dir, 50, 34, 27, warm, 10);
  softbox(scene, new Vector3(0.1, 0.55, 0.83), 52, 64, 4.2, neutral, 9, 0.06);
  softbox(scene, new Vector3(0.9, 0.1, -0.42), 50, 5.5, 62, cool, 11);
  softbox(scene, new Vector3(0.05, 0.93, 0.36), 50, 44, 10, neutral, 2.6);
  softbox(scene, new Vector3(-0.94, 0.02, -0.34), 50, 4.5, 48, warm, 4);
  softbox(scene, new Vector3(-0.05, 0.07, 1.0), 52, 40, 40, neutral, 2.0, 0, 1);
  softbox(scene, new Vector3(-0.19, 0.21, 0.96), 52, 13, 17, warm, 5.5, -0.12);
  softbox(scene, new Vector3(0.18, -0.62, 0.76), 50, 52, 20, cool, 0.55);
  softbox(scene, new Vector3(0.75, -0.05, 0.66), 50, 18, 30, neutral, 0.3);

  const pmrem = new PMREMGenerator(renderer);
  const rt = pmrem.fromScene(scene, 0, 1, 200, { size });
  pmrem.dispose();
  scene.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) { m.geometry.dispose(); (m.material as ShaderMaterial).dispose(); }
  });
  return rt.texture;
}
