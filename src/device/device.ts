import {
  Color, Group, Matrix4, Mesh, NeutralToneMapping, PerspectiveCamera, Scene,
  SRGBColorSpace, Vector3, Vector4, WebGLRenderer, Euler, Material, Vector2,
} from 'three';
import type { ButtonId, PetScreen, TouchPhase } from '../contract';
import { loadModel } from './assets';
import { makeProxy, type Dims, type ButtonDims } from './shape';
import { buildStudio } from './studio';
import { Backdrop } from './backdrop';
import { Lcd } from './lcd';
import { Post } from './post';
import { makeMaterials, shared } from './materials';
import { Chain } from './chain';
import { Rig } from './rig';
import { Sound } from './sound';

const DIST = 70;
const FRAME = { hx: 3.66, hy: 3.98, cx: 0.3, cy: 0.12, margin: 1.1 };

interface Key {
  id: ButtonId;
  dims: ButtonDims;
  mesh: Mesh;
  depth: number;
  vel: number;
  down: boolean;
  holders: Set<string>;
}

interface PointerState {
  mode: 'key' | 'screen' | 'drag';
  key?: ButtonId;
  x: number; y: number; t: number;
  vx: number; vy: number;
}

export class Device {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(10, 1, 30, 220);
  private readonly pivot = new Group();
  private post: Post | null = null;
  private backdrop!: Backdrop;
  private lcd!: Lcd;
  private chain!: Chain;
  private dims!: Dims;
  private readonly rig = new Rig();
  private readonly sound = new Sound();
  private keys: Key[] = [];
  private pet: PetScreen | null = null;
  private readonly pointers = new Map<number, PointerState>();
  private readonly canvas: HTMLCanvasElement;

  private cssW = 1; private cssH = 1;
  private frame = { fov: 10, ox: 0, oy: 0 };
  private frameTarget = { fov: 10, ox: 0, oy: 0 };
  private framed = false;
  private dirty = true;
  private shadowDirty = true;
  private last = 0;
  private running = false;
  private quality = { level: 0, slow: 0, ema: 1 / 60, since: 0 };
  private drawn = 0;
  private resizePending = true;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.setClearColor(new Color('#f3cdb8'));
    const rm = matchMedia('(prefers-reduced-motion: reduce)');
    this.rig.sway = !rm.matches;
    rm.addEventListener('change', () => { this.rig.sway = !rm.matches; });
    if (Post.supported(this.renderer)) {
      try { this.post = new Post(this.renderer, 4); } catch { this.post = null; }
    }
    this.camera.position.set(FRAME.cx, FRAME.cy, DIST);
    this.camera.lookAt(FRAME.cx, FRAME.cy, 0);
    this.scene.add(this.pivot);
  }

  async load(url: string) {
    const model = await loadModel(url);
    const dims = (this.dims = model.dims);
    this.scene.environment = buildStudio(this.renderer, 512);
    const mats = makeMaterials(dims.BTNS);
    {
      const L = shared.uLensRect.value as Vector4, B = shared.uLensBox.value as Vector4;
      L.set(dims.BX, dims.BY, dims.WW / 2 - 0.006, dims.WR - 0.006);
      const P = new Vector3(dims.BX, dims.BY, dims.LENS_T), cam = new Vector3(FRAME.cx, FRAME.cy, DIST);
      const R = P.clone().sub(cam).normalize().reflect(new Vector3(0, 0, 1));
      const planeZ = DIST + 12;
      const H = P.clone().addScaledVector(R, (planeZ - P.z) / R.z);
      B.set(H.x, H.y, planeZ, B.w);
    }
    this.lcd = new Lcd(dims, this.renderer);
    const matFor: Record<string, Material> = {
      shell_front: mats.shellFront, shell_back: mats.shellBack, battery_door: mats.shellBack, bezel: mats.bezel,
      mask: mats.mask, lcd: this.lcd.material, lens: mats.lens, btn_a: mats.btnA, btn_b: mats.btnB, btn_c: mats.btnC,
    };
    for (const [name, geo] of model.parts) {
      const mesh = new Mesh(geo, matFor[name] ?? mats.zinc);
      mesh.name = name;
      if (name === 'lens') mesh.renderOrder = 10;
      this.pivot.add(mesh);
      const b = dims.BTNS.find((k) => 'btn_' + k.id === name);
      if (b) this.keys.push({ id: b.id, dims: b, mesh, depth: 0, vel: 0, down: false, holders: new Set() });
    }
    this.keys.sort((a, b) => a.id.localeCompare(b.id));
    this.backdrop = new Backdrop();
    this.scene.add(this.backdrop.mesh);
    this.chain = new Chain(mats.chain, dims.HOLE, makeProxy(dims), 26);
    this.scene.add(this.chain.group);
    this.applyPose();
    this.chain.reset(this.pivot.matrixWorld, 3);
    this.chain.sync();
    this.bindInput();
    this.resize();
    this.renderer.compile(this.scene, this.camera);
  }

  setPet(pet: PetScreen) {
    this.pet = pet;
    this.lcd.setSource(pet.texture, pet.cells);
    if (this.sound.ctx && this.sound.petBus) pet.attachAudio(this.sound.ctx, this.sound.petBus);
    this.dirty = true;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.renderer.setAnimationLoop((t) => this.tick(t));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.renderer.setAnimationLoop(null);
        this.sound.suspend();
      } else {
        this.last = performance.now();
        this.dirty = true;
        this.renderer.setAnimationLoop((t) => this.tick(t));
        this.sound.resume();
      }
    });
  }

  private tick(now: number) {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.resizePending) this.resize();

    let moving = this.rig.update(dt);
    this.applyPose();
    const pet = this.pet;
    if (pet) {
      pet.motion(this.rig.out.roll, this.rig.out.pitch, this.rig.spin);
      if (pet.update(dt)) {
        this.lcd.refresh();
        this.dirty = true;
      }
      this.lcd.setBacklight(pet.backlight);
    }
    if (this.stepKeys(dt)) moving = true;
    this.chain.step(this.pivot.matrixWorld, dt);
    const chainMoving = this.chain.motion > 0.0005;
    if (chainMoving || moving) this.chain.sync();
    if (this.stepFrame(dt)) this.dirty = true;
    if (moving || chainMoving) { this.dirty = true; this.shadowDirty = true; }

    if (!this.dirty) return;
    this.dirty = false;
    if (this.shadowDirty) {
      this.backdrop.updateShadow(this.renderer, this.scene);
      this.shadowDirty = false;
    }
    if (this.post) this.post.render(this.scene, this.camera, this.drawn);
    else this.renderer.render(this.scene, this.camera);
    this.drawn++;
    if (this.drawn === 2) this.canvas.classList.add('ready');
    this.watchQuality(dt);
  }

  private applyPose() {
    const o = this.rig.out;
    this.pivot.rotation.copy(new Euler(o.pitch, o.yaw, o.roll, 'XYZ'));
    this.pivot.updateMatrixWorld(true);
  }

  private stepKeys(dt: number) {
    let moving = false;
    const travel = this.dims.TRAVEL;
    const steps = Math.max(1, Math.ceil(dt / (1 / 480)));
    const h = dt / steps;
    for (const k of this.keys) {
      const target = k.down ? travel : 0;
      const w = k.down ? 70 : 55, z = k.down ? 1.0 : 0.42;
      for (let i = 0; i < steps; i++) {
        k.vel += (w * w * (target - k.depth) - 2 * z * w * k.vel) * h;
        k.depth += k.vel * h;
      }
      k.mesh.position.z = -k.depth;
      const sink = (k.mesh.material as Material).userData.sink;
      if (sink) sink.value.set(k.depth, k.dims.zs);
      if (Math.abs(k.vel) > 1e-4 || Math.abs(target - k.depth) > 1e-5) moving = true;
    }
    return moving;
  }

  private stepFrame(dt: number) {
    const f = this.frame, t = this.frameTarget;
    const k = this.framed ? 1 - Math.exp(-dt * 7) : 1;
    this.framed = true;
    let changed = false;
    for (const key of ['fov', 'ox', 'oy'] as const) {
      const d = t[key] - f[key];
      if (Math.abs(d) > 1e-5 * (key === 'fov' ? 1 : 10)) { f[key] += d * k; changed = true; }
      else f[key] = t[key];
    }
    if (changed || this.dirty) {
      const cam = this.camera;
      cam.fov = f.fov;
      cam.position.set(FRAME.cx, FRAME.cy, DIST);
      cam.lookAt(FRAME.cx, FRAME.cy, 0);
      cam.setViewOffset(this.cssW, this.cssH, -f.ox, -f.oy, this.cssW, this.cssH);
      cam.updateProjectionMatrix();
    }
    return changed;
  }

  private insets() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string) => parseFloat(cs.getPropertyValue(n)) || 0;
    return { t: v('--sat'), r: v('--sar'), b: v('--sab'), l: v('--sal') };
  }

  private resize() {
    this.resizePending = false;
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * this.qualityScale();
    this.cssW = w; this.cssH = h;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.post?.setSize(Math.floor(w * dpr), Math.floor(h * dpr));
    this.camera.aspect = w / h;
    const s = this.insets();
    const aw = Math.max(50, w - s.l - s.r), ah = Math.max(50, h - s.t - s.b);
    const margin = FRAME.margin + 0.28 * Math.min(1, Math.max(0, (Math.min(aw, ah) - 480) / 400));
    const cmPerPx = Math.max((2 * FRAME.hx * margin) / aw, (2 * FRAME.hy * margin) / ah);
    const visH = h * cmPerPx;
    this.frameTarget.fov = (2 * Math.atan(visH / 2 / DIST) * 180) / Math.PI;
    this.frameTarget.ox = (s.l - s.r) / 2;
    this.frameTarget.oy = (s.t - s.b) / 2;
    this.dirty = true;
  }

  private qualityScale() { return [1, 0.85, 0.72, 0.6, 0.5][Math.min(this.quality.level, 4)]; }

  private watchQuality(dt: number) {
    const q = this.quality;
    q.since += dt;
    if (dt <= 0 || dt > 0.2 || q.since < 2.5) return;
    q.ema += (dt - q.ema) * 0.05;
    if (q.ema > 1 / 48) q.slow += dt; else q.slow = Math.max(0, q.slow - dt * 0.5);
    if (q.slow > 1.5) {
      q.slow = 0; q.since = 0; q.ema = 1 / 60;
      q.level++;
      if (q.level === 3 && this.post) this.post.bloom = false;
      if (q.level === 5 && this.post) this.post.setSamples(2);
      if (q.level <= 4) this.resizePending = true;
    }
  }

  private bindInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.onDown(e));
    c.addEventListener('pointermove', (e) => this.onMove(e));
    c.addEventListener('pointerup', (e) => this.onUp(e, 'up'));
    c.addEventListener('pointercancel', (e) => this.onUp(e, 'cancel'));
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { this.rig.leanX = 0; this.rig.leanY = 0; } });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const ev of ['gesturestart', 'gesturechange', 'dblclick', 'selectstart']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    const unlock = () => this.unlockAudio();
    window.addEventListener('touchend', unlock, { passive: true });
    window.addEventListener('click', unlock);
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.releaseAll());
    const schedule = () => { this.resizePending = true; this.dirty = true; };
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    new ResizeObserver(schedule).observe(c);
  }

  private unlockAudio() {
    if (this.sound.start() && this.pet && this.sound.ctx && this.sound.petBus) this.pet.attachAudio(this.sound.ctx, this.sound.petBus);
  }

  private onKey(e: KeyboardEvent, down: boolean) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const map: Record<string, ButtonId> = { a: 'a', s: 'b', d: 'c', '1': 'a', '2': 'b', '3': 'c' };
    const id = map[e.key.toLowerCase()];
    if (!id) return;
    e.preventDefault();
    if (e.repeat) return;
    if (down) this.unlockAudio();
    this.setKey(id, 'key', down);
  }

  private onDown(e: PointerEvent) {
    e.preventDefault();
    this.unlockAudio();
    this.canvas.setPointerCapture(e.pointerId);
    const now = performance.now();
    const st: PointerState = { mode: 'drag', x: e.clientX, y: e.clientY, t: now, vx: 0, vy: 0 };
    const key = this.hitKey(e.clientX, e.clientY);
    if (key) {
      st.mode = 'key'; st.key = key;
      this.setKey(key, 'p' + e.pointerId, true);
    } else {
      const uv = this.hitScreen(e.clientX, e.clientY, false);
      if (uv) {
        st.mode = 'screen';
        this.pet?.touch('down', uv.x, uv.y);
        this.rig.idle = 0;
      } else {
        st.mode = 'drag';
        this.rig.grab();
      }
    }
    this.pointers.set(e.pointerId, st);
  }

  private onMove(e: PointerEvent) {
    const st = this.pointers.get(e.pointerId);
    if (!st) {
      if (e.pointerType === 'mouse') {
        const w = this.cssW, h = this.cssH;
        this.rig.leanX = Math.max(-1, Math.min(1, (e.clientX / w - 0.5) * 2));
        this.rig.leanY = Math.max(-1, Math.min(1, (e.clientY / h - 0.5) * 2));
      }
      return;
    }
    const now = performance.now();
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    const dtm = Math.max(1, now - st.t) / 1000;
    st.x = e.clientX; st.y = e.clientY; st.t = now;
    if (st.mode === 'drag') {
      const k = 2.7 / Math.max(320, Math.min(this.cssW, this.cssH));
      this.rig.drag(dx * k, dy * k);
      const a = Math.min(1, dtm / 0.05);
      st.vx += ((dx * k) / dtm - st.vx) * a;
      st.vy += ((dy * k) / dtm - st.vy) * a;
    } else if (st.mode === 'screen') {
      const uv = this.hitScreen(e.clientX, e.clientY, true);
      if (uv) this.pet?.touch('move', uv.x, uv.y);
    } else if (st.mode === 'key' && st.key) {
      if (this.hitKey(e.clientX, e.clientY, 1.9) !== st.key) {
        this.setKey(st.key, 'p' + e.pointerId, false);
        st.mode = 'drag';
        this.rig.grab();
      }
    }
  }

  private onUp(e: PointerEvent, phase: TouchPhase) {
    const st = this.pointers.get(e.pointerId);
    if (!st) return;
    this.pointers.delete(e.pointerId);
    if (st.mode === 'key' && st.key) this.setKey(st.key, 'p' + e.pointerId, false);
    else if (st.mode === 'screen') {
      const uv = this.hitScreen(e.clientX, e.clientY, true);
      this.pet?.touch(phase, uv?.x ?? 0.5, uv?.y ?? 0.5);
    } else if (st.mode === 'drag') {
      const fresh = performance.now() - st.t < 90;
      this.rig.release(fresh ? st.vx : 0, fresh ? st.vy : 0);
    }
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
  }

  private releaseAll() {
    for (const k of this.keys) { k.holders.clear(); if (k.down) this.setKey(k.id, '', false); }
    this.pointers.clear();
    this.rig.release(0, 0);
  }

  private setKey(id: ButtonId, holder: string, down: boolean) {
    const k = this.keys.find((x) => x.id === id);
    if (!k) return;
    if (down) k.holders.add(holder); else k.holders.delete(holder);
    const now = k.holders.size > 0;
    if (now === k.down) return;
    k.down = now;
    this.sound.tick(now, id === 'b' ? 0.92 : id === 'a' ? 1.04 : 1.1);
    const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if (now && ua?.isActive && 'vibrate' in navigator) navigator.vibrate(8);
    this.pet?.button(id, now);
    if (now) this.rig.kick(k.dims.x * 0.012, -0.02);
    this.dirty = true;
  }

  private project(local: Vector3) {
    const p = this.pivot.localToWorld(local.clone()).project(this.camera);
    return new Vector2((p.x * 0.5 + 0.5) * this.cssW, (0.5 - p.y * 0.5) * this.cssH);
  }

  private facing() {
    const n = new Vector3(0, 0, 1).applyQuaternion(this.pivot.quaternion);
    return n.z;
  }

  private hitKey(x: number, y: number, slack = 1): ButtonId | null {
    if (this.facing() < 0.3) return null;
    const rect = this.canvas.getBoundingClientRect();
    const px = x - rect.left, py = y - rect.top;
    let best: ButtonId | null = null, bestD = Infinity;
    for (const k of this.keys) {
      const b = k.dims;
      const top = new Vector3(b.x, b.y, b.zs + 0.15);
      const c = this.project(top);
      const edge = this.project(new Vector3(b.x + b.r, b.y, b.zs + 0.15));
      const r = Math.max(c.distanceTo(edge) * 1.3, 24) * slack;
      const d = Math.hypot(px - c.x, py - c.y) / r;
      if (d < 1 && d < bestD) { best = k.id; bestD = d; }
    }
    return best;
  }

  private hitScreen(x: number, y: number, clampAlways: boolean): Vector2 | null {
    if (this.facing() < 0.2) return clampAlways ? new Vector2(0.5, 0.5) : null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(((x - rect.left) / this.cssW) * 2 - 1, -(((y - rect.top) / this.cssH) * 2 - 1));
    const inv = new Matrix4().copy(this.pivot.matrixWorld).invert();
    const o = this.camera.position.clone().applyMatrix4(inv);
    const p = new Vector3(ndc.x, ndc.y, 0.5).unproject(this.camera).applyMatrix4(inv);
    const d = p.sub(o).normalize();
    if (d.z >= -1e-4) return null;
    const t = (this.dims.LCD_Z - o.z) / d.z;
    const hx = o.x + d.x * t, hy = o.y + d.y * t;
    const half = this.dims.LCD_ACTIVE / 2;
    const u = (hx - (this.dims.BX - half)) / this.dims.LCD_ACTIVE;
    const v = (hy - (this.dims.BY - half)) / this.dims.LCD_ACTIVE;
    const m = 0.03;
    if (!clampAlways && (u < -m || u > 1 + m || v < -m || v > 1 + m)) return null;
    return new Vector2(Math.max(0, Math.min(1, u)), Math.max(0, Math.min(1, v)));
  }
}
