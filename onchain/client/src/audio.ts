/** Every sound is synthesised: drums, plucked strings, steel. No files to load. */
const SCALE = [0, 1, 5, 7, 10]; // in-sen, the scale of old koto tunings
const note = (i: number, root = 146.83) => root * 2 ** ((SCALE[((i % 5) + 5) % 5] + 12 * Math.floor(i / 5)) / 12);

export class Audio {
  private c: AudioContext | null = null; private out!: GainNode; private mus!: GainNode; private sfx!: GainNode; private noise!: AudioBuffer; private string!: AudioBuffer; private verb!: ConvolverNode;
  private next = 0; private beat = 0; private timer = 0; private lastKill = 0; private ladder = 0;
  /** 0 quiet, 4 everything. */
  level = 0; boss = false; muted = false;
  constructor() {
    try { this.muted = localStorage.getItem("omb.mute") === "1"; } catch { /* session only */ }
  }
  /** Browsers only allow sound after a gesture. */
  wake() {
    if (this.c) { void this.c.resume(); return; }
    const c = this.c = new AudioContext({ latencyHint: "interactive" }), comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.16;
    this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.85; this.out.connect(comp).connect(c.destination); this.mus = c.createGain(); this.mus.gain.value = 0.5; this.sfx = c.createGain(); this.sfx.gain.value = 0.8; this.mus.connect(this.out); this.sfx.connect(this.out);
    const sr = c.sampleRate; this.noise = c.createBuffer(1, sr, sr); const n = this.noise.getChannelData(0); for (let i = 0; i < sr; i++) n[i] = Math.random() * 2 - 1;
    // one plucked string, re-pitched for every note
    const N = Math.round(sr / note(0)), L = sr * 2; this.string = c.createBuffer(1, L, sr); const s = this.string.getChannelData(0); for (let i = 0; i < N; i++) s[i] = (Math.random() * 2 - 1) * (i < N * 0.5 ? 1 : 0.6); for (let i = N; i < L; i++) s[i] = (s[i - N] * 0.62 + s[i - N + 1] * 0.38) * 0.9965; for (let i = 0; i < L; i++) s[i] *= 1 - i / L;
    const ir = c.createBuffer(2, sr * 1.8, sr); for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3.2; } this.verb = c.createConvolver(); this.verb.buffer = ir; const vg = c.createGain(); vg.gain.value = 0.22; this.verb.connect(vg).connect(this.out);
    this.next = c.currentTime + 0.1; this.timer = window.setInterval(() => this.pump(), 40);
  }
  mute(v: boolean) {
    this.muted = v;
    if (this.c) this.out.gain.setTargetAtTime(v ? 0 : 0.85, this.c.currentTime, 0.03);
    try { localStorage.setItem("omb.mute", v ? "1" : "0"); } catch { /* session only */ }
  }
  /** Muffle the band while time is slow or a menu is up. */
  private env(v: number, t: number, a: number, d: number, dest: AudioNode) { const g = this.c!.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v), t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); g.connect(dest); return g; }
  private tone(type: OscillatorType, f0: number, f1: number, v: number, d: number, t = this.c!.currentTime, dest: AudioNode = this.sfx, a = 0.002) { const o = this.c!.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + d); const g = this.env(v, t, a, d, dest); o.connect(g); o.start(t); o.stop(t + d + a + 0.05); return g; }
  private hiss(f0: number, f1: number, q: number, v: number, d: number, t = this.c!.currentTime, dest: AudioNode = this.sfx, type: BiquadFilterType = "bandpass", a = 0.003) { const c = this.c!, s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.noise; s.loop = true; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + d); s.connect(f).connect(this.env(v, t, a, d, dest)); s.start(t, Math.random() * 0.8); s.stop(t + d + a + 0.05); }
  private pluck(i: number, v: number, t = this.c!.currentTime, dest: AudioNode = this.mus) { const c = this.c!, s = c.createBufferSource(), g = c.createGain(); s.buffer = this.string; s.playbackRate.value = note(i) / note(0); g.gain.value = v; s.connect(g); g.connect(dest); g.connect(this.verb); s.start(t); }
  private taiko(v: number, f: number, t: number) { this.tone("sine", f * 2.1, f, v, 0.34, t, this.mus); this.hiss(900, 160, 0.7, v * 0.5, 0.07, t, this.mus, "lowpass"); }

  private pump() {
    const c = this.c!; if (c.state !== "running") return; if (this.next < c.currentTime - 0.3) this.next = c.currentTime + 0.05;
    const step = 60 / (this.boss ? 138 : 112 + this.level * 4) / 4;
    while (this.next < c.currentTime + 0.14) { this.bar(this.beat++, this.next); this.next += step; }
  }
  private bar(n: number, t: number) {
    const s = n % 16, b = Math.floor(n / 16) % 8, L = this.level, B = this.boss ? 1 : 0;
    if (L >= 1) { if ([0, 6, 10].includes(s)) this.taiko(s ? 0.5 : 0.85, 62, t); if (b % 4 === 3 && s >= 12) this.taiko(0.3 + (s - 12) * 0.12, 78, t); }
    if (L >= 2) { if (s % 4 === 2) this.taiko(0.24, 150, t); if (s === 4 || s === 12) { this.tone("triangle", 420, 250, 0.2, 0.09, t, this.mus); this.hiss(2400, 1400, 1.4, 0.2, 0.08, t, this.mus); } }
    if (L >= 3) { this.hiss(8200, 7000, 2.2, s % 4 === 2 ? 0.1 : 0.045, 0.035, t, this.mus, "highpass"); const r = [0, 0, 3, 0, 0, 4, 3, 1][b]; if (s % 2 === 0) { const f = note(r - 10); this.tone("sawtooth", f, f * 0.99, 0.085, 0.13, t, this.mus); } }
    const mel = B ? [0, 5, 1, 5, 0, 6, 5, 1, 0, 5, 1, 8, 6, 5, 1, 0] : [0, -9, 3, -9, 5, -9, 4, 3, -9, 2, -9, 3, 1, -9, 0, -9];
    if (L === 0) { if (s % 8 === 0) this.pluck([0, 3, 2, 4, 5, 3, 1, -1][b] + (s ? 2 : 0), 0.26, t); if (s === 0 && b % 2 === 0) { const f = note(b === 4 ? -7 : -10); this.tone("triangle", f, f, 0.1, 3.6, t, this.mus, 0.9); } }
    else if (L >= 2 || b % 2) { const m = mel[(s + b * 3) % 16]; if (m > -9 && (L >= 4 || s % 2 === 0)) this.pluck(m + (b >= 4 ? 2 : 0) + 5, 0.13 + 0.03 * L, t); }
    if (B && s === 0 && b % 2 === 0) this.tone("sawtooth", 41, 40, 0.16, 1.5, t, this.mus, 0.05);
  }

  private on() { return this.c?.state === "running"; }
  dash() { if (!this.on()) return; this.hiss(700, 5200, 0.9, 0.42, 0.13); this.hiss(5200, 900, 1.6, 0.3, 0.16, this.c!.currentTime + 0.05); this.tone("sine", 210, 70, 0.24, 0.12); }
  empty() { if (this.on()) this.tone("square", 130, 95, 0.05, 0.06); }
  /** Kills in quick succession climb the scale. */
  kill(cut: boolean, big: boolean, combo: number) {
    if (!this.on()) return; const t = this.c!.currentTime; if (t - this.lastKill > 1.3) this.ladder = 0; if (t - this.lastKill < 0.018) return; this.lastKill = t; this.ladder = Math.min(17, this.ladder + 1);
    this.hiss(cut ? 3600 : 2200, 500, 0.8, cut ? 0.36 : 0.18, 0.09); this.tone("sine", big ? 150 : 230, big ? 38 : 60, cut ? 0.5 : 0.24, big ? 0.32 : 0.12); this.pluck(4 + this.ladder + (combo > 60 ? 1 : 0), cut ? 0.34 : 0.15, t, this.sfx);
  }
  hit() { if (this.on()) { this.hiss(3000, 1200, 2, 0.16, 0.05); this.tone("triangle", 520, 240, 0.12, 0.06); } }
  counter() { if (!this.on()) return; for (const [i, f] of [1568, 2349, 3136].entries()) this.tone("sine", f, f * 0.995, 0.13 - i * 0.03, 0.55); this.hiss(9000, 5000, 1, 0.2, 0.09, undefined, undefined, "highpass"); }
  hurt() { if (!this.on()) return; this.tone("sine", 130, 34, 0.95, 0.5); this.tone("sawtooth", 190, 52, 0.24, 0.3); this.hiss(1500, 200, 0.6, 0.5, 0.22, undefined, undefined, "lowpass"); }
  boom(big: boolean) { if (!this.on()) return; this.tone("sine", 110, 30, big ? 0.75 : 0.3, big ? 0.5 : 0.22); this.hiss(big ? 2600 : 1800, 120, 0.5, big ? 0.5 : 0.2, big ? 0.42 : 0.2, undefined, undefined, "lowpass"); }
  star() { if (this.on()) this.hiss(6200, 7600, 5, 0.055, 0.05); }
  zap() { if (this.on()) { this.hiss(5200, 1600, 3, 0.16, 0.1); this.tone("sawtooth", 1500, 240, 0.045, 0.08); } }
  charge() { if (this.on()) this.tone("sine", 880, 1174, 0.035, 0.07); }
  heal() { if (this.on()) [5, 7, 10].forEach((n, i) => this.pluck(n, 0.3, this.c!.currentTime + i * 0.07, this.sfx)); }
  lost() { if (this.on()) [6, 4, 1].forEach((n, i) => this.pluck(n, 0.12, this.c!.currentTime + i * 0.06, this.sfx)); }
  clear(flawless: boolean) { if (this.on()) (flawless ? [5, 7, 8, 10, 12, 15] : [5, 7, 8, 10]).forEach((n, i) => this.pluck(n, 0.42, this.c!.currentTime + 0.25 + i * 0.085, this.sfx)); }
  gong() { if (!this.on()) return; for (const [i, f] of [62, 93.4, 131, 187, 262].entries()) this.tone("sine", f, f * 0.985, 0.4 / (i + 1), 3.2 - i * 0.4, undefined, undefined, 0.012); this.hiss(1300, 260, 0.6, 0.3, 1.1); }
  hover() { if (this.on()) this.pluck(10, 0.07, undefined, this.sfx); }
  take(gold: boolean) { if (!this.on()) return; this.taiko(0.7, 70, this.c!.currentTime); (gold ? [5, 8, 10, 13] : [5, 10]).forEach((n, i) => this.pluck(n, 0.4, this.c!.currentTime + i * 0.06, this.sfx)); }
  bank() { if (this.on()) [0, 5, 8, 10, 13, 15].forEach((n, i) => this.pluck(n, 0.42, this.c!.currentTime + i * 0.1, this.sfx)); }
  death() { if (!this.on()) return; this.tone("sine", 98, 26, 0.9, 1.5); [5, 3, 1, 0, -5].forEach((n, i) => this.pluck(n, 0.4, this.c!.currentTime + 0.3 + i * 0.2, this.sfx)); }
}
