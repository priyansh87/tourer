import type { VehicleTelemetry } from '../types';

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * 100% Procedural Web Audio API synthesizer for the Mk4 Supra's 2JZ-GTE:
 *  - Inline-6 firing harmonics (3x & 6x crank fundamental)
 *  - Turbocharger spool whine
 *  - Iconic blow-off valve ("psshh-tututu") chirp on lift/upshift
 *  - Tire scrub / wet spray / gravel hiss
 *  - Mountain wind rush
 *  - Countdown beeps, horn, wall thud
 */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private oscMain: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private oscSix: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private tireFilter: BiquadFilterNode | null = null;
  private tireGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private hornGain: GainNode | null = null;
  private muted = false;
  private ready = false;

  unlock(): void {
    if (this.ready) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.42;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Engine waveshaper for warm inline-6 exhaust growl
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const x = (i / 128) - 1;
        curve[i] = Math.tanh(x * 2.4);
      }
      shaper.curve = curve;

      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 420;
      engineFilter.Q.value = 2.1;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.0;

      const oscMain = ctx.createOscillator();
      oscMain.type = 'sawtooth';
      const oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      const oscSix = ctx.createOscillator();
      oscSix.type = 'sawtooth';
      const sixGain = ctx.createGain();
      sixGain.gain.value = 0.36;

      oscMain.connect(shaper);
      oscSub.connect(shaper);
      oscSix.connect(sixGain);
      sixGain.connect(shaper);
      shaper.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      oscMain.start();
      oscSub.start();
      oscSix.start();

      // Turbocharger spool whistle
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 1400;
      const turboGain = ctx.createGain();
      turboGain.gain.value = 0.0;
      turboOsc.connect(turboGain);
      turboGain.connect(master);
      turboOsc.start();

      // Shared white noise buffer for tire scrub, wet spray, wind, and blow-off valve
      const bufLen = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufLen; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuf = noiseBuf;

      // Tire / wet spray continuous noise loop
      const tireSrc = ctx.createBufferSource();
      tireSrc.buffer = noiseBuf;
      tireSrc.loop = true;
      const tireFilter = ctx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 1300;
      tireFilter.Q.value = 1.6;
      const tireGain = ctx.createGain();
      tireGain.gain.value = 0.0;
      tireSrc.connect(tireFilter);
      tireFilter.connect(tireGain);
      tireGain.connect(master);
      tireSrc.start();

      // Mountain wind continuous noise loop
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 320;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();

      // Dual-tone car horn
      const h1 = ctx.createOscillator();
      const h2 = ctx.createOscillator();
      h1.frequency.value = 415;
      h2.frequency.value = 518;
      h1.type = 'sawtooth';
      h2.type = 'sawtooth';
      const hFilter = ctx.createBiquadFilter();
      hFilter.type = 'lowpass';
      hFilter.frequency.value = 1400;
      const hGain = ctx.createGain();
      hGain.gain.value = 0;
      h1.connect(hFilter);
      h2.connect(hFilter);
      hFilter.connect(hGain);
      hGain.connect(master);
      h1.start();
      h2.start();

      this.oscMain = oscMain;
      this.oscSub = oscSub;
      this.oscSix = oscSix;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;
      this.turboOsc = turboOsc;
      this.turboGain = turboGain;
      this.tireFilter = tireFilter;
      this.tireGain = tireGain;
      this.windFilter = windFilter;
      this.windGain = windGain;
      this.hornGain = hGain;
      this.ready = true;
    } catch {
      // Gracefully ignore blocked Web Audio environments
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  triggerBlowOff(intensity: number): void {
    if (!this.ready || !this.ctx || !this.noiseBuf || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 3.2;
    filter.frequency.setValueAtTime(3400, now);
    filter.frequency.exponentialRampToValueAtTime(980, now + 0.34);

    const g = this.ctx.createGain();
    const peak = 0.22 * Math.min(1, intensity);
    // Iconic fluttered turbo blow-off chirp
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.025);
    g.gain.exponentialRampToValueAtTime(peak * 0.25, now + 0.09);
    g.gain.linearRampToValueAtTime(peak * 0.72, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.4);
  }

  triggerWallHit(intensity: number): void {
    if (!this.ready || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32 * Math.min(1, intensity), now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  playBeep(freq: number, duration = 0.14): void {
    if (!this.ready || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /**
   * Procedural cold-start ignition sequence: 0.75s starter crank followed by a 1.1s engine bark.
   */
  playEngineStart(): void {
    if (!this.ready || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // 1. Starter motor crank pulses (~9 Hz AM)
    const crankOsc = this.ctx.createOscillator();
    crankOsc.type = 'sawtooth';
    crankOsc.frequency.setValueAtTime(92, now);
    crankOsc.frequency.linearRampToValueAtTime(118, now + 0.72);
    const crankFilter = this.ctx.createBiquadFilter();
    crankFilter.type = 'bandpass';
    crankFilter.frequency.value = 380;
    crankFilter.Q.value = 2.2;
    const crankGain = this.ctx.createGain();
    crankGain.gain.setValueAtTime(0.001, now);
    for (let i = 0; i < 6; i++) {
      const t0 = now + i * 0.118;
      crankGain.gain.linearRampToValueAtTime(0.18, t0 + 0.025);
      crankGain.gain.exponentialRampToValueAtTime(0.025, t0 + 0.095);
    }
    crankGain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    crankOsc.connect(crankFilter);
    crankFilter.connect(crankGain);
    crankGain.connect(this.masterGain);
    crankOsc.start(now);
    crankOsc.stop(now + 0.80);

    // 2. Ignition catch bark & flare settling into warm idle
    const barkStart = now + 0.72;
    const barkOsc = this.ctx.createOscillator();
    barkOsc.type = 'sawtooth';
    barkOsc.frequency.setValueAtTime(42, barkStart);
    barkOsc.frequency.exponentialRampToValueAtTime(132, barkStart + 0.18);
    barkOsc.frequency.exponentialRampToValueAtTime(52, barkStart + 1.05);
    const barkSub = this.ctx.createOscillator();
    barkSub.type = 'triangle';
    barkSub.frequency.setValueAtTime(21, barkStart);
    barkSub.frequency.exponentialRampToValueAtTime(66, barkStart + 0.18);
    barkSub.frequency.exponentialRampToValueAtTime(26, barkStart + 1.05);
    const barkFilter = this.ctx.createBiquadFilter();
    barkFilter.type = 'lowpass';
    barkFilter.frequency.setValueAtTime(260, barkStart);
    barkFilter.frequency.exponentialRampToValueAtTime(1650, barkStart + 0.18);
    barkFilter.frequency.exponentialRampToValueAtTime(420, barkStart + 1.05);
    const barkGain = this.ctx.createGain();
    barkGain.gain.setValueAtTime(0.001, barkStart);
    barkGain.gain.linearRampToValueAtTime(0.32, barkStart + 0.12);
    barkGain.gain.exponentialRampToValueAtTime(0.001, barkStart + 1.15);
    barkOsc.connect(barkFilter);
    barkSub.connect(barkFilter);
    barkFilter.connect(barkGain);
    barkGain.connect(this.masterGain);
    barkOsc.start(barkStart);
    barkSub.start(barkStart);
    barkOsc.stop(barkStart + 1.2);
    barkSub.stop(barkStart + 1.2);
  }

  update(tel: VehicleTelemetry, active: boolean, horn: boolean): void {
    if (!this.ready || !this.ctx || !this.oscMain || !this.oscSub || !this.oscSix || !this.engineFilter || !this.engineGain || !this.turboOsc || !this.turboGain || !this.tireFilter || !this.tireGain || !this.windFilter || !this.windGain || !this.hornGain) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.turboGain.gain.setTargetAtTime(0, now, 0.08);
      this.tireGain.gain.setTargetAtTime(0, now, 0.08);
      this.windGain.gain.setTargetAtTime(0, now, 0.08);
      this.hornGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }

    // Inline-6 crank firing frequency (3 firing pulses per revolution)
    const rpm = finiteOr(tel.rpm, 900);
    const crankHz = Math.max(10, (rpm / 60) * 1.5);
    this.oscMain.frequency.setTargetAtTime(crankHz, now, 0.03);
    this.oscSub.frequency.setTargetAtTime(crankHz * 0.5, now, 0.03);
    this.oscSix.frequency.setTargetAtTime(crankHz * 2.0, now, 0.03);

    const rpmSpan = Math.max(1000, finiteOr(tel.redlineRpm, 7400) - 800);
    const rpmNorm = Math.max(0, Math.min(1, (rpm - 800) / rpmSpan));
    this.engineFilter.frequency.setTargetAtTime(280 + rpmNorm * 1950, now, 0.04);
    this.engineGain.gain.setTargetAtTime(0.11 + rpmNorm * 0.16, now, 0.05);

    // Turbo spool whine rises with boost PSI (naturally aspirated cars have maxBoostPsi === 0)
    const boostFrac =
      tel.maxBoostPsi > 0 && Number.isFinite(tel.boostPsi)
        ? Math.max(0, Math.min(1, tel.boostPsi / tel.maxBoostPsi))
        : 0;
    this.turboOsc.frequency.setTargetAtTime(1250 + boostFrac * 2650, now, 0.05);
    this.turboGain.gain.setTargetAtTime(boostFrac * 0.032, now, 0.05);

    // Tire scrub / wet hiss / gravel crunch
    const speedKmh = Math.max(0, finiteOr(tel.speedKmh, 0));
    const slipIntensity = Math.max(0, finiteOr(tel.slipIntensity, 0));
    const isWet = tel.surface === 'wet_tarmac';
    const isGravel = tel.surface === 'gravel_shoulder' || tel.surface === 'offroad';
    const wetHiss = isWet ? Math.min(0.12, (speedKmh / 160) * 0.12) : 0;
    const scrub = slipIntensity * (isGravel ? 0.22 : 0.16);
    this.tireFilter.frequency.setTargetAtTime(isGravel ? 680 : isWet ? 2400 : 1450, now, 0.05);
    this.tireGain.gain.setTargetAtTime(Math.max(wetHiss, scrub), now, 0.05);

    // Mountain wind rush
    const speedFrac = Math.min(1, speedKmh / 220);
    this.windFilter.frequency.setTargetAtTime(220 + speedFrac * 620, now, 0.08);
    this.windGain.gain.setTargetAtTime(0.03 + speedFrac * 0.08, now, 0.08);

    // Horn
    this.hornGain.gain.setTargetAtTime(horn ? 0.15 : 0, now, 0.02);
  }
}
