import {
  BufferAttribute, BufferGeometry, Color, DepthTexture, Matrix4, Mesh, NearestFilter, OrthographicCamera,
  PerspectiveCamera, Scene, ShaderMaterial, UnsignedIntType, Vector4, WebGLRenderer, WebGLRenderTarget,
  LinearFilter, MeshBasicMaterial, Material,
} from 'three';
import { KEY } from './studio';
import { NOISE } from './glsl';

const WALL_Z = -4.8;
const CURVE_Y = -3.2;
const CURVE_R = 9;
const WIDTH = 120;

function sweepGeometry() {
  const prof: [number, number, number, number][] = [];
  const top = 60;
  for (let i = 0; i <= 8; i++) prof.push([top + (CURVE_Y - top) * (i / 8), WALL_Z, 0, 1]);
  for (let i = 1; i <= 40; i++) {
    const a = (i / 40) * (Math.PI / 2);
    prof.push([CURVE_Y - Math.sin(a) * CURVE_R, WALL_Z + (1 - Math.cos(a)) * CURVE_R, Math.sin(a), Math.cos(a)]);
  }
  const fy = CURVE_Y - CURVE_R, fz = WALL_Z + CURVE_R;
  for (let i = 1; i <= 6; i++) prof.push([fy, fz + i * 15, 1, 0]);
  const cols = 24;
  const P: number[] = [], N: number[] = [], I: number[] = [];
  for (let r = 0; r < prof.length; r++) {
    const [y, z, ny, nz] = prof[r];
    for (let c = 0; c <= cols; c++) {
      P.push((c / cols - 0.5) * WIDTH, y, z);
      N.push(0, ny, nz);
    }
  }
  for (let r = 0; r < prof.length - 1; r++)
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c, b = a + cols + 1;
      I.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(N), 3));
  g.setIndex(I);
  return g;
}

const SHADOW_RES = 256;
const DEPTH_RES = 512;

export class Backdrop {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private readonly lightCam: PerspectiveCamera;
  private readonly depthRT: WebGLRenderTarget;
  private readonly shadowRT: WebGLRenderTarget;
  private readonly bakeScene = new Scene();
  private readonly bakeCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly bakeMat: ShaderMaterial;
  private readonly depthMat = new MeshBasicMaterial({ colorWrite: false });
  private readonly rect = new Vector4(-9, -12.5, 24, 24);

  constructor() {
    const geo = sweepGeometry();
    this.lightCam = new PerspectiveCamera(15, 1, 30, 90);
    this.lightCam.position.copy(KEY.shadowDir).multiplyScalar(KEY.dist);
    this.lightCam.lookAt(0, 0, 0);
    this.lightCam.updateMatrixWorld();

    this.depthRT = new WebGLRenderTarget(DEPTH_RES, DEPTH_RES, { depthBuffer: true });
    this.depthRT.depthTexture = new DepthTexture(DEPTH_RES, DEPTH_RES, UnsignedIntType);
    this.depthRT.depthTexture.minFilter = NearestFilter;
    this.depthRT.depthTexture.magFilter = NearestFilter;
    this.shadowRT = new WebGLRenderTarget(SHADOW_RES, SHADOW_RES, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });

    const lightVP = new Matrix4();
    this.bakeMat = new ShaderMaterial({
      uniforms: {
        tDepth: { value: this.depthRT.depthTexture },
        lightVP: { value: lightVP },
        lightNear: { value: this.lightCam.near },
        lightFar: { value: this.lightCam.far },
        tanHalf: { value: Math.tan((this.lightCam.fov * Math.PI) / 360) },
        lightSize: { value: KEY.size },
        rect: { value: this.rect },
      },
      vertexShader: `
        uniform vec4 rect;
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = vec4((w.xy - rect.xy) / rect.zw * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: `
        #include <packing>
        uniform sampler2D tDepth;
        uniform mat4 lightVP;
        uniform float lightNear, lightFar, tanHalf, lightSize;
        varying vec3 vWorld;
        float blockerZ(vec2 uv) {
          return -perspectiveDepthToViewZ(texture2D(tDepth, uv).r, lightNear, lightFar);
        }
        vec2 vogel(int i, int n, float rot) {
          float r = sqrt((float(i) + 0.5) / float(n));
          float a = float(i) * 2.39996323 + rot;
          return r * vec2(cos(a), sin(a));
        }
        void main() {
          vec4 lp = lightVP * vec4(vWorld, 1.0);
          vec2 uv = lp.xy / lp.w * 0.5 + 0.5;
          float zR = lp.w;
          float rot = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float zMin = lightNear + 20.0;
          float search = 0.5 * lightSize * (zR - zMin) / zR / (2.0 * zMin * tanHalf);
          float sum = 0.0, n = 0.0;
          for (int i = 0; i < 20; i++) {
            float z = blockerZ(uv + vogel(i, 20, rot) * search);
            if (z < zR - 0.3) { sum += z; n += 1.0; }
          }
          if (n < 0.5) { gl_FragColor = vec4(1.0); return; }
          float zB = sum / n;
          float radius = 0.5 * lightSize * (zR - zB) / zB / (2.0 * zR * tanHalf);
          float lit = 0.0;
          for (int i = 0; i < 36; i++) {
            float z = blockerZ(uv + vogel(i, 36, rot + 1.7) * radius);
            lit += z < zR - 0.3 ? 0.0 : 1.0;
          }
          gl_FragColor = vec4(vec3(lit / 36.0), 1.0);
        }`,
    });
    const bakeMesh = new Mesh(geo, this.bakeMat);
    bakeMesh.frustumCulled = false;
    this.bakeScene.add(bakeMesh);
    lightVP.multiplyMatrices(this.lightCam.projectionMatrix, this.lightCam.matrixWorldInverse);

    const paper = new Color('#F3CDB8');
    const keyPos = KEY.shadowDir.clone().multiplyScalar(KEY.dist);
    this.material = new ShaderMaterial({
      uniforms: {
        paper: { value: paper },
        keyPos: { value: keyPos },
        keyColor: { value: new Color(1.0, 0.96, 0.9).multiplyScalar(0.72) },
        ambient: { value: new Color(1.0, 0.97, 0.95).multiplyScalar(0.66) },
        tShadow: { value: this.shadowRT.texture },
        rect: { value: this.rect },
      },
      vertexShader: `
        varying vec3 vWorld; varying vec3 vN;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz; vN = normal;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: `
        uniform vec3 paper, keyPos, keyColor, ambient;
        uniform sampler2D tShadow;
        uniform vec4 rect;
        varying vec3 vWorld; varying vec3 vN;
        ${NOISE}
        void main() {
          vec3 n = normalize(vN);
          vec3 L = keyPos - vWorld;
          float dist = length(L);
          L /= dist;
          float ndl = max(dot(n, L), 0.0);
          float fall = pow(${KEY.dist.toFixed(1)} / dist, 2.0);
          vec2 suv = (vWorld.xy - rect.xy) / rect.zw;
          float sh = 1.0;
          if (all(greaterThan(suv, vec2(0.0))) && all(lessThan(suv, vec2(1.0)))) {
            sh = texture2D(tShadow, suv).r;
            vec2 e = smoothstep(vec2(0.0), vec2(0.08), suv) * smoothstep(vec2(1.0), vec2(0.92), suv);
            sh = mix(1.0, sh, e.x * e.y);
          }
          vec3 E = keyColor * ndl * fall * sh + ambient * (0.8 + 0.35 * n.y) ;
          float fib = pk_noise(vWorld * vec3(2.0, 2.0, 2.0)) * 0.012 + pk_noise(vWorld * 23.0) * 0.006;
          vec3 c = paper * E * (1.0 + fib);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
  }

  updateShadow(renderer: WebGLRenderer, scene: Scene) {
    const prevTarget = renderer.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevBg = scene.background;
    this.mesh.visible = false;
    scene.overrideMaterial = this.depthMat as Material;
    scene.background = null;
    renderer.setRenderTarget(this.depthRT);
    renderer.clear(true, true, false);
    renderer.render(scene, this.lightCam);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBg;
    this.mesh.visible = true;

    renderer.setRenderTarget(this.shadowRT);
    renderer.render(this.bakeScene, this.bakeCam);
    renderer.setRenderTarget(prevTarget);
  }
}
