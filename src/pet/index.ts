import type { ButtonId, CreatePetScreen, PetScreen, TouchPhase } from '../contract';
import { PetView, allFinite } from './view';
import { Brain, FPS } from './brain';
import { Care, GREET_AFTER_H, MAX_AWAY_H } from './care';
import { Voice } from './voice';
import { CELLS } from './world';

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const fin = (x: number, or = 0) => (Number.isFinite(x) ? x : or);

export const createPetScreen: CreatePetScreen = (renderer) => {
  const care = new Care();
  care.load();
  const voice = new Voice();
  const brain = new Brain(care, voice);
  const view = new PetView();

  let animT = 0;
  let sinceStep = 1;
  let kick = true;
  let dirty = false;
  let spin = 0;
  let saveT = 0;

  if (!care.fresh && care.awayHours > GREET_AFTER_H && care.lights) brain.greet();

  const save = () => care.save();
  let hiddenAt = 0;
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') { save(); hiddenAt = Date.now(); return; }
    if (hiddenAt) {
      const hours = clamp(fin((Date.now() - hiddenAt) / 3.6e6), 0, MAX_AWAY_H);
      if (!brain.egg) care.advance(hours);
      if (hours > GREET_AFTER_H && care.lights && !brain.egg) brain.greet();
      hiddenAt = 0;
    }
    view.invalidate();
    dirty = true;
  };
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', onVisibility);
  const canvas = renderer.domElement;
  const onRestored = () => { view.invalidate(); dirty = true; fillPending = true; };
  canvas.addEventListener('webglcontextrestored', onRestored);
  let fillPending = false;

  const drawNow = (): boolean => {
    if (fillPending) { fillPending = false; view.fill(renderer, !care.lights); }
    if (!allFinite(brain.pose) || !allFinite(brain.props)) { brain.recover(); brain.step(); }
    if (!view.setPose(brain.pose, brain.props, !care.lights)) {
      if (view.drawn) return false;
      view.fill(renderer, !care.lights);
      return true;
    }
    view.draw(renderer);
    return true;
  };

  const nudge = () => { kick = true; };

  view.fill(renderer, !care.lights);
  brain.step();
  drawNow();
  animT = brain.frame / FPS;

  const screen: PetScreen = {
    texture: view.target.texture,
    cells: CELLS,
    get backlight() { return care.lights ? 1 : 0.46; },

    update(dt: number): boolean {
      dt = clamp(fin(dt), 0, 1);
      if (!brain.egg) care.advance(dt / 3600);
      saveT += dt;
      if (saveT > 10) { saveT = 0; save(); }
      const s = Math.abs(spin);
      brain.dizzyMeter = Math.max(0, brain.dizzyMeter + (s > 5 ? (s - 5) * 0.12 * dt : -0.5 * dt));
      if (brain.dizzyMeter > 1) { brain.dizzyMeter = 0; if (brain.act?.name !== 'dizzy') { brain.dizzy(); kick = true; } }

      animT += dt;
      if (!Number.isFinite(animT) || !Number.isFinite(brain.frame)) { brain.recover(); animT = brain.frame / FPS; }
      sinceStep += dt;
      let target = Math.floor(animT * FPS + 1e-6);
      if (kick && target <= brain.frame && sinceStep >= 0.5 / FPS) { target = brain.frame + 1; animT = target / FPS; }
      kick = false;
      if (target <= brain.frame && !dirty) return false;
      dirty = false;
      let n = 0;
      while (brain.frame < target && n < 3) { brain.step(); n++; }
      brain.frame = Math.max(brain.frame, target);
      sinceStep = 0;
      return drawNow();
    },

    button(id: ButtonId, down: boolean) {
      if (!down) return;
      if (id === 'a') brain.feed();
      else if (id === 'b') brain.play();
      else brain.lights();
      nudge();
    },

    touch(phase: TouchPhase, u: number, v: number) {
      if (!Number.isFinite(u) || !Number.isFinite(v)) return;
      brain.touch(phase, clamp(u, 0, 1), clamp(v, 0, 1));
      if (phase !== 'move') nudge();
    },

    motion(roll: number, pitch: number, sp: number) {
      brain.tiltRoll = clamp(-fin(roll) * 0.45, -0.3, 0.3);
      brain.tiltPitch = clamp(fin(pitch) * 0.25, -0.18, 0.18);
      spin = clamp(fin(sp), -100, 100);
    },

    attachAudio(ctx: AudioContext, out: AudioNode) {
      if (!voice.attached) voice.attach(ctx, out);
    },

    dispose() {
      save();
      removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      voice.dispose();
      view.dispose();
    },
  };
  return screen;
};
