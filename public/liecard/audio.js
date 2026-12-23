// Procedural Web Audio API SFX Engine + Telegram Haptic Feedback
// Zero external audio dependencies — instant, crisp playback on mobile & desktop WebViews.

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem("liar_muted") === "1";
    this.noiseBuffer = null;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this._createNoiseBuffer(2.0);
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    localStorage.setItem("liar_muted", this.muted ? "1" : "0");
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  haptic(kind = "light") {
    const hf = window.Telegram?.WebApp?.HapticFeedback;
    if (!hf) return;
    try {
      if (kind === "error" || kind === "success" || kind === "warning") {
        hf.notificationOccurred(kind);
      } else {
        hf.impactOccurred(kind);
      }
    } catch {
      // Ignore outside Mini App
    }
  }

  _createNoiseBuffer(durationSec) {
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  _ready() {
    if (this.muted) return false;
    this.unlock();
    return Boolean(this.ctx);
  }

  /** Round Start: Crisp card riffle shuffle + wooden table thud */
  playDeal() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // 6 rapid filtered noise card riffles
    for (let i = 0; i < 6; i++) {
      const t = now + i * 0.055;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(2200 + i * 160, t);
      filter.Q.setValueAtTime(2.4, t);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.15, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.048);

      src.connect(filter).connect(gain).connect(this.ctx.destination);
      src.start(t);
      src.stop(t + 0.055);
    }

    // Target plaque thud on mahogany table
    const thudTime = now + 0.38;
    const osc = this.ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(145, thudTime);
    osc.frequency.exponentialRampToValueAtTime(48, thudTime + 0.14);

    const thudGain = this.ctx.createGain();
    thudGain.gain.setValueAtTime(0.32, thudTime);
    thudGain.gain.exponentialRampToValueAtTime(0.001, thudTime + 0.16);

    osc.connect(thudGain).connect(this.ctx.destination);
    osc.start(thudTime);
    osc.stop(thudTime + 0.18);
    this.haptic("light");
  }

  /** Card placement on felt */
  playCardPlace() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1600, now);
    filter.Q.setValueAtTime(1.5, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.085);
    this.haptic("light");
  }

  /** Soft card-pick rustle when a player readies/selects a card */
  playCardPick() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(2700, now);
    filter.Q.setValueAtTime(3.2, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.05);
  }

  /** Metallic hammer cock when clicking the tabletop revolver to declare Doubt */
  playHammerCock() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    [0, 0.045].forEach((offset, i) => {
      const t = now + offset;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(i === 0 ? 3600 : 5200, t);
      bp.Q.setValueAtTime(10, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(i === 0 ? 0.24 : 0.36, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.032);
      src.connect(bp).connect(g).connect(this.ctx.destination);
      src.start(t);
      src.stop(t + 0.04);
    });
    this.haptic("medium");
  }

  /** Single card flip during Doubt spotlight */
  playCardFlip() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(2400, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.1);
    this.haptic("light");
  }

  /** Doubt declared: tense heartbeat (lub-dub) + low suspense stinger */
  playDoubtStinger() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    const beats = [0, 0.22, 0.72, 0.94];
    beats.forEach((offset, idx) => {
      const t = now + offset;
      const osc = this.ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(idx % 2 === 0 ? 74 : 58, t);
      osc.frequency.exponentialRampToValueAtTime(34, t + 0.14);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(idx % 2 === 0 ? 0.42 : 0.28, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.17);

      osc.connect(gain).connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.19);
    });

    // Subtle minor suspense drone
    const drone = this.ctx.createOscillator();
    drone.type = "sawtooth";
    drone.frequency.setValueAtTime(110, now);
    drone.frequency.linearRampToValueAtTime(103.8, now + 1.1);

    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(340, now);

    const dGain = this.ctx.createGain();
    dGain.gain.setValueAtTime(0.001, now);
    dGain.gain.linearRampToValueAtTime(0.08, now + 0.2);
    dGain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);

    drone.connect(lp).connect(dGain).connect(this.ctx.destination);
    drone.start(now);
    drone.stop(now + 1.25);
    this.haptic("medium");
  }

  /** Empty Chamber (Survive): Dry metallic hammer 'Click!' + brief silence */
  playClickEmpty() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // Metallic transient 1 (sear release) + transient 2 (hammer strike)
    [0, 0.028].forEach((offset, i) => {
      const t = now + offset;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(i === 0 ? 4800 : 3400, t);
      bp.Q.setValueAtTime(9.0, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(i === 0 ? 0.35 : 0.55, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.032);

      src.connect(bp).connect(g).connect(this.ctx.destination);
      src.start(t);
      src.stop(t + 0.04);

      // High metallic ping resonance
      const ping = this.ctx.createOscillator();
      ping.type = "triangle";
      ping.frequency.setValueAtTime(i === 0 ? 2900 : 2150, t);
      const pg = this.ctx.createGain();
      pg.gain.setValueAtTime(0.14, t);
      pg.gain.exponentialRampToValueAtTime(0.001, t + 0.028);

      ping.connect(pg).connect(this.ctx.destination);
      ping.start(t);
      ping.stop(t + 0.032);
    });

    this.haptic("medium");
  }

  /** Live Bullet Fired (Death): Heavy 'BANG!' gunshot + confetti pop & card flutter */
  playGunshot() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;

    // 1. Sub-bass punch
    const sub = this.ctx.createOscillator();
    sub.type = "sine";
    sub.frequency.setValueAtTime(160, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.32);
    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.85, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
    sub.connect(subGain).connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + 0.38);

    // 2. Gunshot crack + hall tail
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;

    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(6500, now);
    lp.frequency.exponentialRampToValueAtTime(420, now + 0.65);

    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.95, now);
    cGain.gain.exponentialRampToValueAtTime(0.08, now + 0.14);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);

    crack.connect(lp).connect(cGain).connect(this.ctx.destination);
    crack.start(now);
    crack.stop(now + 0.9);

    // 3. Confetti pop & fluttering trump cards sound
    for (let i = 0; i < 9; i++) {
      const t = now + 0.14 + i * 0.065 + Math.random() * 0.03;
      const flutter = this.ctx.createBufferSource();
      flutter.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(2000 + Math.random() * 1800, t);
      bp.Q.setValueAtTime(3.2, t);

      const fg = this.ctx.createGain();
      fg.gain.setValueAtTime(0.001, t);
      fg.gain.linearRampToValueAtTime(0.11, t + 0.015);
      fg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);

      flutter.connect(bp).connect(fg).connect(this.ctx.destination);
      flutter.start(t);
      flutter.stop(t + 0.09);
    }

    this.haptic("heavy");
    setTimeout(() => this.haptic("error"), 120);
  }

  /** Final Winner: Bright triumphant brass/chime fanfare */
  playVictory() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const notes = [
      { freq: 523.25, t: 0.0, dur: 0.18 },  // C5
      { freq: 659.25, t: 0.14, dur: 0.18 }, // E5
      { freq: 783.99, t: 0.28, dur: 0.22 }, // G5
      { freq: 1046.5, t: 0.44, dur: 0.65 }, // C6
    ];

    for (const n of notes) {
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(n.freq, now + n.t);

      const osc2 = this.ctx.createOscillator();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(n.freq * 1.5, now + n.t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now + n.t);
      g.gain.linearRampToValueAtTime(0.22, now + n.t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.dur);

      const g2 = this.ctx.createGain();
      g2.gain.setValueAtTime(0.06, now + n.t);
      g2.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.dur * 0.8);

      osc.connect(g).connect(this.ctx.destination);
      osc2.connect(g2).connect(this.ctx.destination);

      osc.start(now + n.t);
      osc.stop(now + n.t + n.dur + 0.02);
      osc2.start(now + n.t);
      osc2.stop(now + n.t + n.dur + 0.02);
    }

    this.haptic("success");
  }
}

export const sound = new SoundEngine();
