import { clamp } from './utils';

/**
 * Fully synthesized sound: skating hiss / scrape, spin whoosh, winter ambience,
 * singing lake ice, chimes and one-shot effects. No audio files.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  muted = false;
  private master!: GainNode;
  private sfx!: GainNode;
  private amb!: GainNode;
  private verbSend!: GainNode;
  private noise!: AudioBuffer;
  private brown!: AudioBuffer;
  private glideGain!: GainNode;
  private glideFilter!: BiquadFilterNode;
  private scrapeGain!: GainNode;
  private scrapeFilter!: BiquadFilterNode;
  private spinGain!: GainNode;
  private spinFilter!: BiquadFilterNode;
  private padOsc: OscillatorNode[] = [];
  private padGain!: GainNode;
  private nextSing = 0;
  private melodyOn = false;
  private nextNote = 0;
  private melodyStep = 0;
  private bgmOn = false;
  private bgmT = 0;
  private bgmStep = 0;
  private skyStep = 0;
  private bgmGain!: GainNode;
  private nextWhale = 0;

  start(): void {
    if (this.ctx) {
      if (this.ctx.state !== 'running') void this.ctx.resume();
      return;
    }
    const AC: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.005;
    comp.release.value = 0.25;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(comp).connect(ctx.destination);

    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);
    this.amb = ctx.createGain();
    this.amb.gain.value = 0.9;
    this.amb.connect(this.master);

    const verb = ctx.createConvolver();
    verb.buffer = this.makeImpulse(3.4, 2.6);
    this.verbSend = ctx.createGain();
    this.verbSend.gain.value = 0.55;
    this.verbSend.connect(verb).connect(this.master);

    this.noise = this.makeNoise(2.5, false);
    this.brown = this.makeNoise(4, true);

    // --- Continuous skating layers ---
    const glide = this.loop(this.noise);
    this.glideFilter = ctx.createBiquadFilter();
    this.glideFilter.type = 'bandpass';
    this.glideFilter.frequency.value = 3600;
    this.glideFilter.Q.value = 0.6;
    const glideHp = ctx.createBiquadFilter();
    glideHp.type = 'highpass';
    glideHp.frequency.value = 1100;
    this.glideGain = ctx.createGain();
    this.glideGain.gain.value = 0;
    glide.connect(this.glideFilter).connect(glideHp).connect(this.glideGain).connect(this.sfx);

    const scrape = this.loop(this.noise);
    this.scrapeFilter = ctx.createBiquadFilter();
    this.scrapeFilter.type = 'bandpass';
    this.scrapeFilter.frequency.value = 1500;
    this.scrapeFilter.Q.value = 1.4;
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.makeCurve(3);
    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0;
    scrape.connect(this.scrapeFilter).connect(shaper).connect(this.scrapeGain).connect(this.sfx);

    const spin = this.loop(this.noise);
    this.spinFilter = ctx.createBiquadFilter();
    this.spinFilter.type = 'bandpass';
    this.spinFilter.frequency.value = 600;
    this.spinFilter.Q.value = 2.5;
    this.spinGain = ctx.createGain();
    this.spinGain.gain.value = 0;
    spin.connect(this.spinFilter).connect(this.spinGain).connect(this.sfx);
    this.spinGain.connect(this.verbSend);

    // --- Ambience: wind ---
    const wind = this.loop(this.brown);
    const windLp = ctx.createBiquadFilter();
    windLp.type = 'lowpass';
    windLp.frequency.value = 520;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.07;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 0.045;
    lfo.connect(lfoAmt).connect(windGain.gain);
    lfo.start();
    wind.connect(windLp).connect(windGain).connect(this.amb);

    // thin eerie whistle
    const whistle = this.loop(this.noise);
    const wbp = ctx.createBiquadFilter();
    wbp.type = 'bandpass';
    wbp.frequency.value = 900;
    wbp.Q.value = 14;
    const wlfo = ctx.createOscillator();
    wlfo.frequency.value = 0.031;
    const wlfoAmt = ctx.createGain();
    wlfoAmt.gain.value = 260;
    wlfo.connect(wlfoAmt).connect(wbp.frequency);
    wlfo.start();
    const wg = ctx.createGain();
    wg.gain.value = 0.035;
    whistle.connect(wbp).connect(wg).connect(this.amb);
    wg.connect(this.verbSend);

    // soft minor pad drone
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.0;
    this.padGain.gain.setTargetAtTime(0.028, ctx.currentTime + 1, 4);
    const padLp = ctx.createBiquadFilter();
    padLp.type = 'lowpass';
    padLp.frequency.value = 800;
    this.padGain.connect(padLp).connect(this.amb);
    padLp.connect(this.verbSend);
    for (const [f, det] of [[110, -4], [164.81, 3], [261.63, -2], [329.63, 5]] as const) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      o.detune.value = det;
      const g = ctx.createGain();
      g.gain.value = 0.25;
      const l = ctx.createOscillator();
      l.frequency.value = 0.05 + Math.random() * 0.08;
      const la = ctx.createGain();
      la.gain.value = 0.2;
      l.connect(la).connect(g.gain);
      l.start();
      o.connect(g).connect(this.padGain);
      o.start();
      this.padOsc.push(o);
    }
    this.nextSing = ctx.currentTime + 3;
    this.bgmGain = ctx.createGain();
    this.bgmGain.gain.value = 0;
    this.bgmGain.connect(this.amb);
    this.bgmGain.connect(this.verbSend);
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.05);
  }

  /** Called every frame with skating state. */
  update(speed: number, slip: number, grounded: boolean, spinRate: number, spinAngle: number, brake: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const sp = clamp(speed / 13, 0, 1.4);
    const g = grounded ? 1 : 0;
    this.glideGain.gain.setTargetAtTime(g * Math.pow(sp, 1.3) * 0.16, t, 0.06);
    this.glideFilter.frequency.setTargetAtTime(2400 + sp * 2600, t, 0.1);
    const sc = clamp((slip - 0.8) / 7, 0, 1) + brake * 0.6;
    this.scrapeGain.gain.setTargetAtTime(g * clamp(sc, 0, 1.2) * 0.32, t, 0.04);
    this.scrapeFilter.frequency.setTargetAtTime(1100 + slip * 140, t, 0.05);
    const s = clamp(spinRate / 30, 0, 1);
    this.spinGain.gain.setTargetAtTime(s * 0.2, t, 0.08);
    this.spinFilter.frequency.setTargetAtTime(380 + s * 900 * (1 + 0.35 * Math.sin(spinAngle * 2)), t, 0.02);

    if (t > this.nextSing) {
      this.singIce();
      this.nextSing = t + 6 + Math.random() * 13;
    }
    this.scheduleMusic(t);
  }

  // ------------------------------------------------------------------ music

  /** Transparent music-box melody that joins at 10 resonance. */
  setMelody(on: boolean): void {
    this.melodyOn = on;
    if (this.ctx) this.nextNote = Math.max(this.nextNote, this.ctx.currentTime + 0.5);
  }

  /** Grand aurora arpeggio after the climax. */
  startAuroraBgm(): void {
    const ctx = this.ctx;
    if (!ctx) {
      this.bgmOn = true;
      return;
    }
    this.bgmOn = true;
    this.bgmT = ctx.currentTime + 0.1;
    this.bgmGain.gain.setTargetAtTime(1, ctx.currentTime, 2.5);
    // pad to a bright major colour
    const fr = [146.83, 220, 293.66, 369.99];
    this.padOsc.forEach((o, i) => o.frequency.setTargetAtTime(fr[i], ctx.currentTime, 2));
    this.padGain.gain.setTargetAtTime(0.05, ctx.currentTime, 3);
  }

  private pluck(freq: number, t: number, vol: number, dur = 1.6, type: OscillatorType = 'triangle', pan = 0): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = freq * 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const g2 = ctx.createGain();
    g2.gain.value = 0.3;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(g);
    o2.connect(g2).connect(g);
    g.connect(p).connect(this.bgmGain);
    o.start(t);
    o2.start(t);
    o.stop(t + dur + 0.05);
    o2.stop(t + dur + 0.05);
  }

  private scheduleMusic(now: number): void {
    // music box (D major pentatonic, gentle phrases)
    if (this.melodyOn && !this.bgmOn && now > this.nextNote) {
      const scale = [587.33, 659.25, 739.99, 880, 987.77, 1174.66, 1318.5];
      const phrase = [0, 2, 4, 3, 2, 1, 2, -1, 4, 5, 6, 4, 3, 2, 0, -1];
      const step = phrase[this.melodyStep++ % phrase.length];
      if (step >= 0) this.chime(scale[step], 0.04, 2.4, 0, Math.sin(this.melodyStep) * 0.4);
      this.nextNote = now + (step < 0 ? 1.2 : 0.42 + Math.random() * 0.08);
    }
    if (this.bgmOn && this.ctx) {
      // I - vi - IV - V arpeggios in D, 8 notes per chord
      const chords = [
        [146.83, 220, 293.66, 369.99, 440, 587.33],
        [123.47, 185, 246.94, 293.66, 369.99, 493.88],
        [98, 196, 246.94, 293.66, 392, 493.88],
        [110, 220, 277.18, 329.63, 440, 554.37],
      ];
      const pattern = [0, 2, 3, 4, 5, 4, 3, 2];
      const stepDur = 0.19;
      if (this.bgmT < now - 0.5) {
        this.bgmT = now + 0.05;
        this.bgmGain.gain.setTargetAtTime(1, now, 2.5);
      }
      while (this.bgmT < now + 0.25) {
        const bar = Math.floor(this.bgmStep / 8) % 4;
        const k = this.bgmStep % 8;
        const ch = chords[bar];
        const f = ch[pattern[k]];
        this.pluck(f * 2, this.bgmT, 0.045, 1.3, 'triangle', (k / 7 - 0.5) * 0.8);
        // the waking sky adds voices: bells (step 2), a high counter line (step 3), a deep root (step 4)
        if (this.skyStep >= 2 && k === 4) this.chime(ch[3] * 4, 0.02, 2.2, Math.max(0, this.bgmT - now), 0.5);
        if (this.skyStep >= 3 && k % 2 === 1) this.pluck(ch[[5, 3, 4, 2][(k - 1) / 2]] * 4, this.bgmT, 0.018, 0.9, 'sine', -(k / 7 - 0.5) * 0.8);
        if (this.skyStep >= 4 && k === 0) this.pluck(ch[0] / 2, this.bgmT, 0.07, 3.4, 'sine');
        if (k === 0) {
          this.pluck(ch[0], this.bgmT, 0.07, 3.2, 'sine');
          if (bar === 0 && Math.floor(this.bgmStep / 32) % 2 === 1) this.chime(ch[5] * 2, 0.05, 3.5);
        }
        this.bgmT += stepDur;
        this.bgmStep++;
      }
      if (now > this.nextWhale && this.nextWhale > 0) {
        this.whaleSong();
      }
    }
  }

  // ------------------------------------------------------------------ new one-shots

  threeTurn(): void {
    this.noiseBurst(0.22, 'bandpass', 2200, 1.5, 0.12, 0, 900);
  }

  takeoff(rot: number): void {
    this.noiseBurst(0.18, 'highpass', 2600, 0.8, 0.12);
    this.noiseBurst(0.5 + rot * 0.08, 'bandpass', 500, 1.2, 0.08, 0.05, 1800);
  }

  rampWhoosh(): void {
    this.noiseBurst(0.7, 'bandpass', 400, 1, 0.22, 0, 3200);
  }

  /** Chord + sub thump for the 5-rotation landing (plays under slow motion). */
  quintChord(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.thump(0.8, 90);
    this.noiseBurst(1.2, 'lowpass', 600, 0.7, 0.4);
    [293.66, 369.99, 440, 587.33, 739.99, 880, 1174.66, 1479.98].forEach((f, i) =>
      this.chime(f, 0.09, 5, i * 0.03, (i / 7 - 0.5) * 1.2));
  }

  /** The quint's chord with a brighter crown on top, for the 6-rotation landing. */
  sextChord(): void {
    if (!this.ctx) return;
    this.quintChord();
    this.thump(0.6, 62);
    [1760, 2217.46, 2349.32, 2959.96].forEach((f, i) => this.chime(f, 0.06, 5.5, 0.26 + i * 0.07, (i / 3 - 0.5) * 1.4));
  }

  /** Penguin squawk (short nasal bray). */
  squawk(loud = false): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const reps = loud ? 3 : 2;
    for (let k = 0; k < reps; k++) {
      const t = ctx.currentTime + k * 0.13 + Math.random() * 0.03;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const f = 520 + Math.random() * 120;
      o.frequency.setValueAtTime(f * 0.8, t);
      o.frequency.linearRampToValueAtTime(f * 1.15, t + 0.05);
      o.frequency.exponentialRampToValueAtTime(f * 0.7, t + 0.12);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400;
      bp.Q.value = 2.5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(loud ? 0.14 : 0.09, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      o.connect(bp).connect(g).connect(this.sfx);
      g.connect(this.verbSend);
      o.start(t);
      o.stop(t + 0.16);
    }
  }

  chainBreak(i: number): void {
    this.noiseBurst(0.6, 'highpass', 2400, 0.7, 0.22);
    const base = [880, 987.77, 1174.66][i] ?? 880;
    for (let k = 0; k < 7; k++) this.chime(base * (1 + k * 0.5), 0.05, 1.6, k * 0.04, Math.random() * 1.6 - 0.8);
    this.chime(base / 2, 0.12, 3.5, 0.1);
  }

  ready(): void {
    [587.33, 739.99, 880, 1174.66].forEach((f, i) => this.chime(f, 0.09, 3.5, i * 0.18));
  }

  /** The music follows the sky: 0..4, see AFTER.sky. */
  setSkyStep(step: number): void {
    this.skyStep = step;
  }

  /** The sky wakes one step further: a rising chord, fuller each time. */
  skyUp(step: number): void {
    const notes = [587.33, 739.99, 880, 1174.66, 1479.98, 1760, 2349.32];
    const n = Math.min(notes.length, 3 + step);
    for (let i = 0; i < n; i++) this.chime(notes[i], 0.075, 3 + step * 0.3, i * 0.085, (i / (n - 1) - 0.5) * 0.9);
    this.thump(0.3 + step * 0.04, 82);
  }

  resonanceUp(level: number): void {
    const sets = [[], [880, 1108.73, 1318.5], [987.77, 1244.51, 1479.98], [1174.66, 1479.98, 1760, 2349.32]];
    (sets[level] ?? []).forEach((f, i) => this.chime(f, 0.07, 2.4, i * 0.09, (i - 1) * 0.4));
  }

  /** Big rising swell when the world awakens. */
  awakenSwell(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.thump(0.9, 70);
    this.noiseBurst(5, 'bandpass', 300, 0.9, 0.25, 0, 5000);
    for (const f of [73.42, 110, 146.83, 220, 293.66, 369.99]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(180, t);
      lp.frequency.exponentialRampToValueAtTime(3200, t + 4);
      lp.frequency.exponentialRampToValueAtTime(500, t + 10);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.045, t + 3);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 11);
      o.connect(lp).connect(g).connect(this.sfx);
      g.connect(this.verbSend);
      o.start(t);
      o.stop(t + 11.5);
    }
  }

  /** Long gliding call of the ice whale. */
  whaleSong(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.nextWhale = t + 22 + Math.random() * 14;
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f0 = 160 + Math.random() * 60;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 1.9, t + 1.6);
    o.frequency.exponentialRampToValueAtTime(f0 * 1.2, t + 3.2);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.6, t + 4.6);
    const vib = ctx.createOscillator();
    vib.frequency.value = 5.5;
    const va = ctx.createGain();
    va.gain.value = 6;
    vib.connect(va).connect(o.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.8);
    g.gain.setValueAtTime(0.06, t + 3.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 4.8);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    o.connect(lp).connect(g);
    g.connect(this.amb);
    g.connect(this.verbSend);
    o.start(t);
    vib.start(t);
    o.stop(t + 5);
    vib.stop(t + 5);
  }

  // ------------------------------------------------------------------ one-shots

  chime(freq: number, vol = 0.18, decay = 2.4, delay = 0, pan = 0): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    p.connect(this.sfx);
    p.connect(this.verbSend);
    const partials: [number, number, number][] = [
      [1, 1, 1], [2.76, 0.45, 0.6], [5.4, 0.22, 0.35], [8.93, 0.1, 0.2],
    ];
    for (const [r, a, d] of partials) {
      if (freq * r > ctx.sampleRate * 0.45) continue;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * r;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol * a, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay * d);
      o.connect(g).connect(p);
      o.start(t);
      o.stop(t + decay * d + 0.05);
    }
  }

  landing(rotations: number, goe: boolean): void {
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    this.thump(0.25 + rotations * 0.05, 70);
    this.noiseBurst(0.18, 'highpass', 3000, 0.7, 0.18);
    const base = scale[Math.min(rotations, 4)];
    this.chime(base, 0.14, 2.2);
    if (goe) {
      this.chime(base * 1.5, 0.11, 2.6, 0.08, 0.3);
      this.chime(base * 2, 0.09, 3, 0.16, -0.3);
    }
  }

  boost(tier: number): void {
    this.noiseBurst(0.45, 'bandpass', 1200, 2, 0.25, 0, 5200);
    this.chime(660 + tier * 220, 0.1, 1.4);
  }

  thump(vol = 0.4, f0 = 110): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.4);
  }

  bump(): void {
    this.thump(0.55, 140);
    this.noiseBurst(0.15, 'lowpass', 900, 0.7, 0.3);
  }

  shatter(): void {
    this.noiseBurst(0.9, 'highpass', 1800, 0.6, 0.35);
    this.noiseBurst(0.35, 'lowpass', 350, 0.8, 0.5);
    for (let i = 0; i < 9; i++) this.chime(1800 + Math.random() * 3200, 0.05, 0.9, i * 0.035 + Math.random() * 0.05, Math.random() * 2 - 1);
    this.singIce(0.12);
  }

  crack(): void {
    this.noiseBurst(0.12, 'bandpass', 2400, 3, 0.25);
    this.singIce(0.06);
  }

  collect(): void {
    [1318.5, 1567.98, 2093].forEach((f, i) => this.chime(f, 0.09, 1.6, i * 0.07));
  }

  windmillLit(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(55, t);
    o.frequency.linearRampToValueAtTime(75, t + 0.8);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
    o.connect(lp).connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + 1.1);
    this.noiseBurst(0.6, 'highpass', 2500, 0.5, 0.15);
    [392, 493.88, 587.33, 783.99].forEach((f, i) => this.chime(f, 0.1, 2.8, 0.3 + i * 0.09));
  }

  fogClear(): void {
    this.noiseBurst(1.6, 'bandpass', 500, 0.8, 0.2, 0, 2400);
    this.chime(1174.66, 0.08, 2.4, 0.4);
  }

  wavePass(): void {
    this.noiseBurst(0.5, 'bandpass', 2600, 4, 0.12, 0, 1200);
  }

  flutter(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (let i = 0; i < 6; i++) this.noiseBurst(0.05, 'bandpass', 700 + Math.random() * 400, 2, 0.08, i * 0.05);
  }

  loopChime(quality: number): void {
    const notes = [659.25, 783.99, 987.77];
    notes.forEach((f, i) => this.chime(f * (quality > 0.8 ? 1.5 : 1), 0.08, 2, i * 0.08));
  }

  magic(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const scale = [440, 523.25, 659.25, 783.99, 880, 1046.5, 1318.5, 1567.98, 1760, 2093];
    scale.forEach((f, i) => this.chime(f, 0.1, 3.5, i * 0.13, Math.sin(i) * 0.6));
    const t = ctx.currentTime;
    // rising swell
    for (const f of [110, 164.81, 220, 277.18]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(200, t);
      lp.frequency.exponentialRampToValueAtTime(2800, t + 3.5);
      lp.frequency.exponentialRampToValueAtTime(400, t + 8);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05, t + 2.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 8.5);
      o.connect(lp).connect(g).connect(this.sfx);
      g.connect(this.verbSend);
      o.start(t);
      o.stop(t + 9);
    }
    this.noiseBurst(4, 'bandpass', 800, 1, 0.12, 1.5, 6000);
    // the pad turns from minor to major
    if (this.padOsc[2]) this.padOsc[2].frequency.setTargetAtTime(277.18, t + 2, 1.5);
    this.padGain.gain.setTargetAtTime(0.045, t + 2, 2);
  }

  /** Characteristic "pew" of frozen lake ice under tension. */
  singIce(vol = 0.05): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f0 = 1300 + Math.random() * 1500;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.1, t + 0.6 + Math.random() * 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    const d = ctx.createDelay(1);
    d.delayTime.value = 0.07 + Math.random() * 0.06;
    const fb = ctx.createGain();
    fb.gain.value = 0.55;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    o.connect(g);
    g.connect(pan);
    g.connect(d);
    d.connect(lp).connect(fb).connect(d);
    lp.connect(pan);
    pan.connect(this.amb);
    pan.connect(this.verbSend);
    o.start(t);
    o.stop(t + 1.5);
    // free the feedback loop later
    setTimeout(() => {
      try {
        fb.disconnect();
        pan.disconnect();
      } catch {
        /* ignore */
      }
    }, 4500);
  }

  // ------------------------------------------------------------------ helpers

  private noiseBurst(
    dur: number, type: BiquadFilterType, freq: number, q: number, vol: number, delay = 0, freqEnd?: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfx);
    g.connect(this.verbSend);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  private loop(buf: AudioBuffer): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(ctx.currentTime, Math.random() * buf.duration);
    return s;
  }

  private makeNoise(seconds: number, brown: boolean): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    // crossfade ends for a seamless loop
    const fade = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < fade; i++) {
      const k = i / fade;
      d[len - fade + i] = d[len - fade + i] * (1 - k) + d[i] * k;
    }
    return buf;
  }

  private makeImpulse(seconds: number, decay: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  private makeCurve(k: number): Float32Array<ArrayBuffer> {
    const n = 1024;
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
    return c;
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
