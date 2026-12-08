export class Sound {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  petBus: AudioNode | null = null;

  start(): boolean {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return false;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.002; comp.release.value = 0.12;
    const master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(comp).connect(ctx.destination);
    this.master = master;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 480; hp.Q.value = 0.7;
    const res = ctx.createBiquadFilter(); res.type = 'peaking'; res.frequency.value = 2900; res.Q.value = 2.2; res.gain.value = 5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6500; lp.Q.value = 0.5;
    const bus = ctx.createGain(); bus.gain.value = 0.9;
    bus.connect(hp).connect(res).connect(lp).connect(master);
    this.petBus = bus;
    const len = Math.floor(ctx.sampleRate * 0.05);
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    if (ctx.state === 'suspended') void ctx.resume();
    return true;
  }

  tick(down: boolean, pitch = 1) {
    const ctx = this.ctx, out = this.master;
    if (!ctx || !out || !this.noise || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.002;
    const amp = down ? 0.55 : 0.22;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = (down ? 2300 : 3400) * pitch; bp.Q.value = 2.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.0012);
    g.gain.exponentialRampToValueAtTime(0.001, t + (down ? 0.018 : 0.012));
    src.connect(bp).connect(g).connect(out);
    src.start(t, Math.random() * 0.02, 0.03);
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime((down ? 210 : 320) * pitch, t);
    o.frequency.exponentialRampToValueAtTime((down ? 120 : 220) * pitch, t + 0.03);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0, t);
    og.gain.linearRampToValueAtTime(amp * (down ? 0.9 : 0.35), t + 0.002);
    og.gain.exponentialRampToValueAtTime(0.001, t + (down ? 0.04 : 0.025));
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.06);
  }

  suspend() { if (this.ctx?.state === 'running') void this.ctx.suspend(); }
  resume() { if (this.ctx?.state === 'suspended') void this.ctx.resume(); }
}
