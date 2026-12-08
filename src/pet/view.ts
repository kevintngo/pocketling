import {
  BufferAttribute, BufferGeometry, Color, GLSL3, LinearFilter, Matrix3, Matrix4, Mesh, NearestFilter,
  OrthographicCamera, Scene, ShaderMaterial, SRGBColorSpace, UnsignedByteType, Vector3, Vector4,
  WebGLRenderTarget, ClampToEdgeWrapping, RGBAFormat,
} from 'three';
import type { WebGLRenderer, IUniform } from 'three';
import { COMPOSITE_FRAG, MARCH_FRAG, VERT } from './shaders';
import { CAM, groundY, PALETTE, PEBBLE_C, project, RES, srgbToLinear, TUFTS } from './world';
import { neutralPose, neutralProps } from './pose';
import type { Pose, Props, ShellPiece } from './pose';

export function allFinite(o: unknown): boolean {
  if (typeof o === 'number') return Number.isFinite(o);
  if (Array.isArray(o)) return o.every(allFinite);
  if (o && typeof o === 'object') return Object.values(o).every(allFinite);
  return true;
}

export class PetView {
  readonly target: WebGLRenderTarget;
  private readonly gbuf: WebGLRenderTarget;
  private readonly march: ShaderMaterial;
  private readonly comp: ShaderMaterial;
  private readonly fillMat: ShaderMaterial;
  private readonly scene3 = new Scene();
  private readonly scene1 = new Scene();
  private readonly scene2 = new Scene();
  private readonly cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly geo: BufferGeometry;
  private readonly u1: Record<string, IUniform>;
  private readonly u2: Record<string, IUniform>;
  private lastKey = '';
  drawn = false;

  private readonly sv = new Vector4();
  private readonly ss = new Vector4();
  private readonly sc = new Color();

  constructor() {
    this.target = new WebGLRenderTarget(RES, RES, {
      type: UnsignedByteType, format: RGBAFormat, colorSpace: SRGBColorSpace,
      minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false,
      wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, depthBuffer: false, stencilBuffer: false,
    });
    this.target.texture.name = 'pocketling-lcd';
    this.gbuf = new WebGLRenderTarget(RES, RES, {
      count: 2, type: UnsignedByteType, format: RGBAFormat,
      minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false,
    });

    this.geo = new BufferGeometry();
    this.geo.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

    const v4 = () => ({ value: new Vector4() });
    this.u1 = {
      uNight: { value: 0 },
      uCamPos: { value: CAM.pos.clone() }, uCamR: { value: CAM.right.clone() }, uCamU: { value: CAM.up.clone() },
      uCamF: { value: CAM.fwd.clone() }, uTanHalf: { value: CAM.tanHalf }, uPix: { value: CAM.pix },
      uCreInv: { value: new Matrix4() }, uCreBound: v4(), uBody: v4(),
      uHornL: { value: new Vector3() }, uHornR: { value: new Vector3() }, uArmL: { value: new Vector3() },
      uArmR: { value: new Vector3() }, uTailDir: { value: new Vector3() },
      uFootL: v4(), uFootR: v4(), uEye: v4(), uEye2: v4(), uMouth: v4(), uFace: v4(), uEgg: v4(),
      uShadow: v4(), uBerry: v4(), uBerryB: v4(), uBall: v4(), uBallRot: { value: new Matrix3() },
      uTuft: { value: TUFTS.map(() => new Vector4()) },
      uNear: { value: [new Vector4(), new Vector4(), new Vector4(), new Vector4(), new Vector4()] },
      uCapInv: { value: new Matrix4() }, uCupInv: { value: new Matrix4() }, uShell: v4(), uShellBound: v4(),
    };
    this.u2 = {
      uNight: { value: 0 }, tCol: { value: this.gbuf.textures[0] }, tAux: { value: this.gbuf.textures[1] },
      uHearts: { value: [new Vector4(), new Vector4(), new Vector4()] },
      uBubble: v4(), uDizzy: v4(), uBurst: v4(),
    };
    const common = { vertexShader: VERT, glslVersion: GLSL3, depthTest: false, depthWrite: false, toneMapped: false };
    this.march = new ShaderMaterial({ ...common, fragmentShader: MARCH_FRAG, uniforms: this.u1 });
    this.comp = new ShaderMaterial({ ...common, fragmentShader: COMPOSITE_FRAG, uniforms: this.u2 });
    this.fillMat = new ShaderMaterial({
      ...common, uniforms: { uCol: { value: new Vector3() } },
      fragmentShader: 'uniform vec3 uCol;\nout vec4 oCol;\nvoid main() { oCol = vec4(uCol, 1.0); }',
    });
    const m1 = new Mesh(this.geo, this.march), m2 = new Mesh(this.geo, this.comp), m3 = new Mesh(this.geo, this.fillMat);
    m1.frustumCulled = m2.frustumCulled = m3.frustumCulled = false;
    this.scene1.add(m1);
    this.scene2.add(m2);
    this.scene3.add(m3);

    const pt = { x: 0, y: 0, depth: 0 };
    TUFTS.forEach(([x, z, s], i) => {
      project(new Vector3(x, groundY(x, z) - 0.006, z), pt);
      const scale = (s * 0.0034) / (pt.depth * CAM.pix) ;
      (this.u1.uTuft.value as Vector4[])[i].set(pt.x, pt.y, pt.depth, scale);
    });
  }

  private readonly m4 = new Matrix4();
  private readonly m4b = new Matrix4();
  private readonly m4c = new Matrix4();
  private readonly tmp = new Vector3();
  private readonly pr = { x: 0, y: 0, depth: 0 };

  invalidate() { this.lastKey = ''; this.drawn = false; }

  setPose(p: Pose, props: Props, night: boolean): boolean {
    if (!allFinite(p) || !allFinite(props)) return false;
    if (this.load(p, props, night)) return this.changed();
    this.load(neutralPose(), neutralProps(), night);
    return this.changed();
  }

  private changed(): boolean {
    const key = this.key();
    if (key === this.lastKey && this.drawn) return false;
    this.lastKey = key;
    return true;
  }

  private load(p: Pose, props: Props, night: boolean): boolean {
    const u = this.u1, w = this.u2;
    const gy = groundY(p.x, p.z);
    this.m4.makeTranslation(p.x, gy + p.hop, p.z)
      .multiply(this.m4b.makeRotationY(p.yaw))
      .multiply(this.m4b.makeRotationX(p.pitch))
      .multiply(this.m4b.makeRotationZ(-p.roll))
      .multiply(this.m4b.makeScale(p.scale, p.scale, p.scale));
    (u.uCreInv.value as Matrix4).copy(this.m4).invert();
    const c = this.tmp.set(0, 0.36 * p.sq, 0).applyMatrix4(this.m4);
    (u.uCreBound.value as Vector4).set(c.x, c.y, c.z, 0.53 * Math.max(p.sq, 1 / Math.sqrt(p.sq)) * p.scale);
    (u.uBody.value as Vector4).set(p.sq, p.scale, 0, 0);
    const horn = (v: Vector3, a: number) => v.set(Math.sin(a), Math.cos(a), 0.1).normalize();
    const arm = (v: Vector3, raise: number, swing: number) => v.set(Math.cos(raise - 0.6), Math.sin(raise - 0.6), 0.08 + swing).normalize();
    horn(u.uHornL.value as Vector3, p.hornL);
    horn(u.uHornR.value as Vector3, p.hornR);
    arm(u.uArmL.value as Vector3, p.armL, p.swingL);
    arm(u.uArmR.value as Vector3, p.armR, p.swingR);
    (u.uTailDir.value as Vector3).set(Math.sin(p.tail) * 0.9, 0.95 + p.tailLift, -1).normalize();
    (u.uFootL.value as Vector4).set(p.footL[0], p.footL[1], Math.cos(p.footL[2]), Math.sin(p.footL[2]));
    (u.uFootR.value as Vector4).set(p.footR[0], p.footR[1], Math.cos(p.footR[2]), Math.sin(p.footR[2]));
    (u.uEye.value as Vector4).set(p.eyeOpen, p.eyeMode, p.gazeX, p.gazeY);
    (u.uEye2.value as Vector4).set(p.lid, p.eyeSize, p.spin, 0);
    (u.uMouth.value as Vector4).set(p.mouthOpen, p.mouthCurve, p.mouthWide, p.tongue);
    (u.uFace.value as Vector4).set(p.blush, 0, 0, 0);
    (u.uEgg.value as Vector4).set(props.egg > 0 ? 1 : 0, Math.max(0, props.egg - 1), 0, 0);
    const shrink = Math.max(0.45, 1 - p.hop * 2.2);
    const sw = (props.egg > 0 ? 0.72 : 1) / Math.sqrt(p.sq);
    (u.uShadow.value as Vector4).set(p.x + 0.05, p.z - 0.03, 0.36 * shrink * sw * p.scale, 0.31 * shrink * sw * p.scale);

    const sh = props.shell;
    (u.uShell.value as Vector4).set(sh.on ? 1 : 0, sh.s, 0, 0);
    const piece = (pc: ShellPiece, inv: Matrix4, cy: number) => {
      this.m4c.makeTranslation(pc.x, pc.y, pc.z)
        .multiply(this.m4b.makeRotationZ(pc.rz))
        .multiply(this.m4b.makeRotationX(pc.rx))
        .multiply(this.m4b.makeScale(sh.s, sh.s, sh.s))
        .multiply(this.m4b.makeTranslation(-pc.px, -pc.py, 0));
      inv.copy(this.m4c).invert();
      return new Vector3(0, cy, 0).applyMatrix4(this.m4c);
    };
    const ca = piece(sh.cap, u.uCapInv.value as Matrix4, 0.42), cu = piece(sh.cup, u.uCupInv.value as Matrix4, 0.18);
    const sc = ca.clone().add(cu).multiplyScalar(0.5);
    (u.uShellBound.value as Vector4).set(sc.x, sc.y, sc.z, sh.on ? ca.distanceTo(cu) * 0.5 + 0.3 * sh.s : 0);

    const b = props.berry;
    (u.uBerry.value as Vector4).set(b.x, b.y, b.z, b.on ? b.scale : 0);
    (u.uBerryB.value as Vector4).set(b.bites, b.sq, b.biteYaw, 0);
    const ba = props.ball;
    (u.uBall.value as Vector4).set(ba.x, ba.y, ba.z, ba.on ? ba.r : 0);
    (u.uBallRot.value as Matrix3).fromArray(ba.rot);
    u.uNight.value = w.uNight.value = night ? 1 : 0;

    const near = u.uNear.value as Vector4[];
    const circle = (i: number, x: number, y: number, z: number, r: number, on: boolean) => {
      if (!on) { near[i].set(-1e4, -1e4, 0, 0); return; }
      project(this.tmp.set(x, y, z), this.pr);
      near[i].set(this.pr.x, this.pr.y, r / (this.pr.depth * CAM.pix) + 8, 0);
    };
    const cb = u.uCreBound.value as Vector4;
    circle(0, cb.x, cb.y, cb.z, cb.w + 0.04, true);
    circle(1, b.x, b.y + 0.08 * b.scale, b.z, 0.15 * b.scale, b.on);
    circle(2, ba.x, ba.y, ba.z, ba.r, ba.on);
    circle(3, PEBBLE_C.x, PEBBLE_C.y, PEBBLE_C.z, 0.09, true);
    const shb = u.uShellBound.value as Vector4;
    circle(4, shb.x, shb.y, shb.z, shb.w, sh.on);

    const pr = this.pr;
    const hearts = w.uHearts.value as Vector4[];
    props.hearts.forEach((h, i) => {
      if (!h.on) { hearts[i].set(0, 0, 0, 0); return; }
      project(this.tmp.set(h.x, h.y, h.z), pr);
      hearts[i].set(pr.x, pr.y, h.size / (pr.depth * CAM.pix), 1);
    });
    if (props.bubble > 0) {
      const nose = this.tmp.set(0.03, (0.34 + 0.0) * p.sq + 0.0, 0.31).applyMatrix4(this.m4);
      project(nose, pr);
      const rpx = props.bubble / (pr.depth * CAM.pix);
      (w.uBubble.value as Vector4).set(pr.x + rpx * 0.75, pr.y - rpx * 0.15, rpx, props.bubblePop);
    } else (w.uBubble.value as Vector4).set(0, 0, 0, 0);
    if (props.dizzy > 0) {
      const top = this.tmp.set(0, 0.66 * p.sq, 0).applyMatrix4(this.m4);
      project(top, pr);
      (w.uDizzy.value as Vector4).set(pr.x, pr.y, 0.27 / (pr.depth * CAM.pix), props.dizzy);
    } else (w.uDizzy.value as Vector4).set(0, 0, 0, 0);
    if (props.burst.age >= 0) {
      const c = this.tmp.set(props.burst.x, props.burst.y, props.burst.z);
      project(c, pr);
      (w.uBurst.value as Vector4).set(pr.x, pr.y, 0.01 / (pr.depth * CAM.pix), props.burst.age);
    } else (w.uBurst.value as Vector4).set(0, 0, 0, -1);

    return this.uniformsFinite();
  }

  private uniformsFinite(): boolean {
    const ok = (n: number) => Number.isFinite(n);
    for (const u of [this.u1, this.u2]) {
      for (const k in u) {
        const v = u[k].value;
        if (typeof v === 'number') { if (!ok(v)) return false; }
        else if (v && 'elements' in v) { if (!(v.elements as number[]).every(ok)) return false; }
        else if (v && 'x' in v) { if (![v.x, v.y, v.z, v.w ?? 0].every(ok)) return false; }
        else if (Array.isArray(v)) { if (!v.every((e: Vector4) => [e.x, e.y, e.z, e.w].every(ok))) return false; }
      }
    }
    return true;
  }

  private key(): string {
    let s = '';
    for (const u of [this.u1, this.u2]) {
      for (const k in u) {
        const v = u[k].value;
        if (typeof v === 'number') s += v.toFixed(4) + ',';
        else if (v && 'elements' in v) s += (v.elements as number[]).map((e) => e.toFixed(4)).join(',') + ';';
        else if (v && 'w' in v) s += `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)},${v.w.toFixed(3)};`;
        else if (v && 'z' in v) s += `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)};`;
        else if (Array.isArray(v)) s += v.map((e: Vector4) => `${e.x.toFixed(3)},${e.y.toFixed(3)},${e.z.toFixed(3)},${e.w.toFixed(3)}`).join(';');
      }
    }
    return s;
  }

  fill(renderer: WebGLRenderer, night: boolean) {
    const c = PALETTE.paper[night ? 2 : 0];
    (this.fillMat.uniforms.uCol.value as Vector3).set(srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2]));
    this.pass(renderer, () => {
      renderer.setRenderTarget(this.target);
      renderer.render(this.scene3, this.cam);
    });
  }

  draw(renderer: WebGLRenderer) {
    this.pass(renderer, () => {
      renderer.setRenderTarget(this.gbuf);
      renderer.render(this.scene1, this.cam);
      renderer.setRenderTarget(this.target);
      renderer.render(this.scene2, this.cam);
    });
    this.drawn = true;
  }

  private pass(renderer: WebGLRenderer, body: () => void) {
    const prevTarget = renderer.getRenderTarget();
    const prevFace = renderer.getActiveCubeFace();
    const prevMip = renderer.getActiveMipmapLevel();
    const prevAuto = renderer.autoClear;
    const prevScissorTest = renderer.getScissorTest();
    const prevAlpha = renderer.getClearAlpha();
    renderer.getViewport(this.sv);
    renderer.getScissor(this.ss);
    renderer.getClearColor(this.sc);
    renderer.autoClear = false;
    try {
      body();
    } finally {
      renderer.setRenderTarget(prevTarget, prevFace, prevMip);
      renderer.setViewport(this.sv);
      renderer.setScissor(this.ss);
      renderer.setScissorTest(prevScissorTest);
      renderer.setClearColor(this.sc, prevAlpha);
      renderer.autoClear = prevAuto;
    }
  }

  dispose() {
    this.target.dispose();
    this.gbuf.dispose();
    this.march.dispose();
    this.comp.dispose();
    this.fillMat.dispose();
    this.geo.dispose();
  }
}
