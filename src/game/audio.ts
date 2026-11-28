// Small synthesised soundscape (no audio files): ambient drone, fold rumble and stop, a note for each joined path, the passage
// over an exit, UI blips and a clear chime.
import { joinNotes } from './foldFeel.ts';

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  muted = false;

  start() {
    if (this.ctx) return;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(ctx.destination);
    // drone: two detuned saws through a slow low-pass
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    lp.connect(g).connect(this.master);
    for (const f of [55, 82.4, 110.3]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 14;
      o.connect(lp);
      o.start();
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain).connect(lp.frequency);
    lfo.start();
    // wind
    const wind = this.noise(4);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 600;
    bp.Q.value = 0.6;
    const wg = ctx.createGain();
    wg.gain.value = 0.035;
    wind.loop = true;
    wind.connect(bp).connect(wg).connect(this.master);
    wind.start();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
  }

  private noise(seconds: number): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = last * 0.97 + (Math.random() * 2 - 1) * 0.03;
      d[i] = last * 6;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, when = 0, glide?: number) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  select() {
    this.tone(880, 0.12, 'sine', 0.08);
  }

  denied() {
    this.tone(160, 0.25, 'square', 0.05, 0, 110);
  }

  fold(seconds: number) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = this.noise(Math.max(1, seconds + 0.6));
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(90, t);
    lp.frequency.linearRampToValueAtTime(260, t + seconds * 0.6);
    lp.frequency.linearRampToValueAtTime(80, t + seconds + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds + 0.6);
    n.connect(lp).connect(g).connect(this.master);
    n.start(t);
    this.tone(55, seconds + 0.5, 'sine', 0.18, 0, 41);
    this.tone(1320, 0.6, 'sine', 0.04, 0.05, 1500);
  }

  /** The stop of a fold: stone coming to rest, a dull knock that falls away (the rumble of `fold` ends under it). */
  thud(gentle = false) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const k = gentle ? 0.5 : 1;
    this.tone(92, 0.42, 'sine', 0.2 * k, 0, 52);
    this.tone(196, 0.22, 'triangle', 0.045 * k);
    const n = this.noise(0.3);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.28 * k, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    n.connect(lp).connect(g).connect(this.master);
    n.start(t);
    n.stop(t + 0.3);
  }

  /** A swing on a thread: a rush of air that rises and falls over the swing, and the thread's thin note under it. */
  swing(seconds: number, gentle = false) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const len = Math.max(0.4, seconds);
    const n = this.noise(len + 0.3);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(500, t);
    bp.frequency.linearRampToValueAtTime(1500, t + len * 0.5);
    bp.frequency.linearRampToValueAtTime(700, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gentle ? 0.1 : 0.28, t + len * 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.1);
    n.connect(bp).connect(g).connect(this.master);
    n.start(t);
    n.stop(t + len + 0.3);
    this.tone(660, Math.min(0.3, len), 'sine', gentle ? 0.02 : 0.05, 0, 990);
  }

  /**
   * The clockwork's cue, a short beat before each motion: a soft, dry tick (a high blip over a small knock). It is sound, not
   * movement: reduceMotion keeps it.
   */
  tick() {
    this.tone(1568, 0.07, 'triangle', 0.05);
    this.tone(196, 0.06, 'sine', 0.05);
  }

  /** Tipped off a turning platform: a short fall of pitch, soft, and a thin low tone under it (nothing under reduceMotion but the first). */
  fall(gentle = false) {
    this.tone(392, 0.42, 'sine', gentle ? 0.035 : 0.06, 0, 98);
    if (!gentle) this.tone(98, 0.38, 'triangle', 0.05, 0.04, 55);
  }

  /** Coming down from a swing: a soft knock of a foot on stone. */
  land(gentle = false) {
    const k = gentle ? 0.5 : 1;
    this.tone(120, 0.2, 'sine', 0.14 * k, 0, 70);
    this.tone(240, 0.1, 'triangle', 0.03 * k);
  }

  /** The paths a fold joined: one note for each, each one step higher than the last (foldFeel.joinNotes); no path, no note. */
  joined(count: number) {
    joinNotes(count).forEach((f, i) => {
      this.tone(f, 0.7, 'triangle', 0.075, i * 0.1);
      this.tone(f * 2, 0.45, 'sine', 0.022, i * 0.1 + 0.01);
    });
  }

  /** Stepping over the threshold of an exit: a low bell and a thin high one over it, not the notes of a joined path. */
  passage() {
    this.tone(131, 1.6, 'sine', 0.13, 0, 124);
    this.tone(262, 1.2, 'sine', 0.05, 0.02);
    this.tone(1568, 0.8, 'sine', 0.03, 0.06);
  }

  chime() {
    [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 1.4, 'sine', 0.07, i * 0.12));
  }
}
