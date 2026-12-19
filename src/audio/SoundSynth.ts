import type { ElementType } from '../core/schemas';

export type ElementalReactionType =
  | 'vapor_explosivo'
  | 'eletrocucao'
  | 'estilhacar'
  | 'choque_termico';

const ELEMENT_PITCH: Record<ElementType, number> = {
  physical: 210,
  fire: 170,
  water: 280,
  ice: 620,
  lightning: 520,
  solar: 440,
  shadow: 140,
  arcane: 380,
};

/**
 * Pure Web Audio API procedural SFX synthesizer.
 * Zero external audio assets; lazy safe AudioContext unlock on user gesture.
 */
export class SoundSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.34;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      } catch {
        this.ctx = null;
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.34, this.ctx.currentTime, 0.03);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private ensureReady(): { ctx: AudioContext; out: GainNode } | null {
    if (this.muted || !this.ctx || !this.masterGain || this.ctx.state !== 'running') {
      return null;
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  private playNoiseBurst(
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    gainPeak: number,
    q = 1.2,
  ): void {
    const ready = this.ensureReady();
    if (!ready || !this.noiseBuffer) return;
    const { ctx, out } = ready;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, now);
    filter.frequency.setValueAtTime(Math.max(40, freqStart), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(out);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  private playTone(
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    duration: number,
    gainPeak: number,
    delay = 0,
  ): void {
    const ready = this.ensureReady();
    if (!ready) return;
    const { ctx, out } = ready;
    const t0 = ctx.currentTime + delay;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(30, freqStart), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t0 + duration);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(g);
    g.connect(out);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  playSlash(element: ElementType = 'physical'): void {
    const base = ELEMENT_PITCH[element];
    this.playNoiseBurst(0.18, 'bandpass', 2400, 460, 0.32, 1.5);
    this.playTone('triangle', base * 1.4, base * 0.55, 0.16, 0.16);
    if (element === 'lightning' || element === 'arcane' || element === 'ice') {
      this.playTone('sine', base * 2.2, base * 3.1, 0.14, 0.09);
    }
  }

  playHit(isCrit = false): void {
    this.playTone('sine', isCrit ? 150 : 120, 42, 0.16, isCrit ? 0.5 : 0.35);
    this.playNoiseBurst(0.09, 'lowpass', isCrit ? 3200 : 1400, 260, isCrit ? 0.34 : 0.22);
    if (isCrit) {
      this.playTone('triangle', 880, 1320, 0.18, 0.18, 0.01);
      this.playTone('sine', 1320, 1760, 0.22, 0.12, 0.04);
    }
  }

  playProjectile(element: ElementType = 'lightning'): void {
    const base = ELEMENT_PITCH[element];
    const wave: OscillatorType = element === 'lightning' ? 'sawtooth' : element === 'fire' ? 'triangle' : 'sine';
    this.playTone(wave, base * 1.8, base * 0.6, 0.19, 0.16);
    this.playNoiseBurst(0.12, 'highpass', 1800, 900, 0.11);
  }

  playElementalReaction(reaction: ElementalReactionType): void {
    switch (reaction) {
      case 'vapor_explosivo':
        this.playTone('sine', 130, 32, 0.45, 0.52);
        this.playNoiseBurst(0.55, 'bandpass', 2800, 420, 0.38, 0.9);
        break;
      case 'eletrocucao':
        this.playTone('sawtooth', 860, 210, 0.28, 0.24);
        this.playTone('square', 640, 1280, 0.12, 0.15, 0.05);
        this.playNoiseBurst(0.28, 'highpass', 2200, 4800, 0.25, 2.2);
        break;
      case 'estilhacar':
        this.playTone('sine', 1640, 980, 0.22, 0.2);
        this.playTone('sine', 2180, 1240, 0.25, 0.16, 0.04);
        this.playTone('triangle', 1420, 620, 0.28, 0.15, 0.08);
        this.playNoiseBurst(0.18, 'highpass', 3600, 1800, 0.22);
        break;
      case 'choque_termico':
        this.playTone('sawtooth', 260, 80, 0.38, 0.28);
        this.playTone('sine', 960, 240, 0.35, 0.22, 0.03);
        this.playNoiseBurst(0.32, 'bandpass', 1400, 300, 0.28);
        break;
    }
  }

  playPickup(): void {
    this.playTone('sine', 523.25, 587.33, 0.14, 0.16, 0);
    this.playTone('sine', 659.25, 783.99, 0.16, 0.16, 0.06);
    this.playTone('triangle', 1046.5, 1174.66, 0.24, 0.14, 0.12);
  }

  playCraft(): void {
    // Anvil strike + arcane shimmer chord
    this.playTone('triangle', 1120, 740, 0.24, 0.24, 0);
    this.playTone('sine', 2240, 1480, 0.3, 0.12, 0);
    this.playTone('sine', 440, 440, 0.45, 0.14, 0.12);
    this.playTone('sine', 659.25, 659.25, 0.45, 0.12, 0.15);
    this.playTone('sine', 880, 880, 0.55, 0.14, 0.18);
  }

  playMount(): void {
    this.playTone('sine', 150, 72, 0.18, 0.28);
    this.playTone('triangle', 293.66, 440, 0.22, 0.15, 0.06);
  }

  playHotReload(): void {
    this.playTone('sine', 320, 640, 0.28, 0.16, 0);
    this.playTone('triangle', 480, 960, 0.32, 0.14, 0.06);
    this.playTone('sine', 640, 1280, 0.38, 0.12, 0.12);
  }

  playBoost(): void {
    this.playTone('sawtooth', 160, 620, 0.34, 0.16);
    this.playNoiseBurst(0.32, 'bandpass', 500, 3200, 0.22, 1.8);
  }

  playUiClick(): void {
    this.playTone('sine', 780, 520, 0.045, 0.09);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;
  }
}
