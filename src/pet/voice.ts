type Note = [number, number, number, number?, number?];

export type Phrase = 'happy' | 'hungry' | 'bite' | 'gulp' | 'refuse' | 'yawn' | 'wake' | 'petted' | 'dizzy'
  | 'greet' | 'notice' | 'boop' | 'sad';

const PHRASES: Record<Phrase, Note[]> = {
  happy: [[2350, 2750, 0.055, 0.035], [2900, 3450, 0.08]],
  greet: [[2300, 2700, 0.05, 0.03], [2650, 3050, 0.05, 0.03], [3050, 3700, 0.1]],
  notice: [[2500, 3300, 0.05]],
  hungry: [[2250, 1700, 0.17, 0.07, 14], [2050, 1450, 0.22, 0, 12]],
  bite: [[1750, 2250, 0.032]],
  gulp: [[1500, 2600, 0.06]],
  refuse: [[1750, 1650, 0.065, 0.05], [1550, 1300, 0.09]],
  yawn: [[2600, 1250, 0.5, 0, 5]],
  wake: [[1450, 2700, 0.22, 0.06], [2900, 3300, 0.05]],
  petted: [[2750, 3050, 0.03, 0.018], [3000, 3250, 0.03, 0.018], [2850, 3150, 0.03, 0.018], [3100, 3500, 0.06]],
  dizzy: [[2300, 1500, 0.55, 0, 9]],
  boop: [[3100, 2650, 0.04]],
  sad: [[1900, 1500, 0.28, 0, 6]],
};

export class Voice {
  private ctx: AudioContext | null = null;
  private bus: AudioNode | null = null;
  private master: GainNode | null = null;
  private wave: PeriodicWave | null = null;
  private busyUntil = 0;

  attach(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3000;
    bp.Q.value = 1.2;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1100;
    const g = ctx.createGain();
    g.gain.value = 0.09;
    bp.connect(hp).connect(g).connect(out);
    this.bus = bp;
    this.master = g;
    const n = 32, re = new Float32Array(n), im = new Float32Array(n);
    for (let k = 1; k < n; k++) re[k] = (2 * Math.sin(Math.PI * k * 0.3)) / (Math.PI * k);
    this.wave = ctx.createPeriodicWave(re, im);
  }

  get attached() { return !!this.ctx; }

  say(name: Phrase, force = false) {
    const ctx = this.ctx, bus = this.bus, wave = this.wave;
    if (!ctx || !bus || !wave || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (!force && now < this.busyUntil) return;
    let t = now + 0.01;
    for (const [f0, f1, dur, gap = 0, vib = 0] of PHRASES[name]) {
      const o = ctx.createOscillator();
      o.setPeriodicWave(wave);
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const e = ctx.createGain();
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(1, t + 0.004);
      e.gain.setValueAtTime(1, t + Math.max(0.005, dur - 0.018));
      e.gain.linearRampToValueAtTime(0, t + dur);
      o.connect(e).connect(bus);
      let lfo: OscillatorNode | null = null;
      if (vib > 0) {
        lfo = ctx.createOscillator();
        lfo.frequency.value = vib;
        const depth = ctx.createGain();
        depth.gain.value = f0 * 0.045;
        lfo.connect(depth).connect(o.frequency);
        lfo.start(t);
        lfo.stop(t + dur + 0.02);
      }
      o.start(t);
      o.stop(t + dur + 0.02);
      o.onended = () => { o.disconnect(); e.disconnect(); lfo?.disconnect(); };
      t += dur + gap;
    }
    this.busyUntil = t + 0.05;
  }

  dispose() {
    this.master?.disconnect();
    this.ctx = null;
    this.bus = null;
  }
}
