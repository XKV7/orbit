import type { AudioEngine } from './engine';

/** 효과음 — OscillatorNode + GainNode로 직접 합성. */
export class Sfx {
  private noise: AudioBuffer | null = null;
  constructor(private readonly eng: AudioEngine) {}

  private noiseBuf(): AudioBuffer {
    if (!this.noise) {
      const ctx = this.eng.ctx;
      const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noise = b;
    }
    return this.noise;
  }

  private tone(when: number, freq: number, dur: number, amp: number, type: OscillatorType, dest: AudioNode, freqEnd?: number, ctx: BaseAudioContext = this.eng.ctx) {
    const t = Math.max(when, ctx.currentTime);
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** 잡음 한 번 (필터 종류·주파수·길이·크기). */
  private burst(t: number, dest: AudioNode, type: BiquadFilterType, freq: number, dur: number, amp: number, q = 1, ctx: BaseAudioContext = this.eng.ctx): void {
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuf();
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const s = Math.max(t, ctx.currentTime);
    g.gain.setValueAtTime(amp, s);
    g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    n.connect(f).connect(g).connect(dest);
    n.start(s);
    n.stop(s + dur + 0.02);
  }

  /** 원작 타격음 이름 → 소리 묶음 */
  private group(kind: string | null): string {
    const k = (kind ?? '').toLowerCase();
    if (!k) return 'default';
    if (k.includes('kick')) return 'kick';
    if (k.includes('shaker')) return 'shaker';
    if (k.includes('hat')) return 'hat';
    if (k.includes('snare')) return 'snare';
    if (k.includes('clap')) return 'clap';
    if (k.includes('sizzle')) return 'sizzle';
    if (k.includes('chuck')) return 'chuck';
    if (k.includes('hammer') || k.includes('bell') || k.includes('vehicle')) return 'bell';
    if (k.includes('squareshot') || k.includes('square')) return 'square';
    return 'default';
  }

  /** 소리 묶음 하나를 ctx의 시각 t에 합성한다 (실시간·미리 만들기 공용). */
  private synth(ctx: BaseAudioContext, t: number, grp: string, dest: AudioNode): void {
    const tone = (f: number, d: number, a: number, ty: OscillatorType, fe?: number, dt = 0) => this.tone(t + dt, f, d, a, ty, dest, fe, ctx);
    const burst = (ty: BiquadFilterType, f: number, d: number, a: number, q = 1, dt = 0) => this.burst(t + dt, dest, ty, f, d, a, q, ctx);
    switch (grp) {
      case 'kick':
        tone(160, 0.18, 0.7, 'sine', 45);
        burst('lowpass', 3000, 0.02, 0.2);
        return;
      case 'hat':
        burst('highpass', 7000, 0.045, 0.35);
        return;
      case 'shaker':
        burst('highpass', 7000, 0.07, 0.35);
        return;
      case 'snare':
        tone(220, 0.09, 0.35, 'triangle', 160);
        burst('bandpass', 2500, 0.14, 0.5, 0.7);
        return;
      case 'clap':
        for (const d of [0, 0.011, 0.022]) burst('bandpass', 1500, d === 0.022 ? 0.12 : 0.02, 0.5, 1.5, d);
        return;
      case 'sizzle':
        burst('highpass', 5000, 0.3, 0.3);
        return;
      case 'chuck':
        tone(300, 0.07, 0.5, 'square', 120);
        burst('bandpass', 900, 0.05, 0.3, 2);
        return;
      case 'bell':
        tone(1200, 0.12, 0.3, 'square', 1150);
        tone(1810, 0.1, 0.18, 'square', 1790);
        return;
      case 'square':
        tone(880, 0.06, 0.3, 'square', 440);
        return;
      default:
        tone(1760, 0.06, 0.35, 'triangle', 880);
        tone(440, 0.08, 0.25, 'sine', 220);
        burst('highpass', 5000, 0.04, 0.18, 1);
    }
  }

  /** 미리 만들어 둔 타격음 (묶음별 소리 파형) — 칠 때마다 발진기·필터를 새로 만들지 않는다 (빠른 맵에서 초당 수십 번) */
  private readonly rendered = new Map<string, AudioBuffer | 'pending'>();
  private readonly rendering = new Map<string, Promise<void>>();
  private prerender(grp: string): Promise<void> {
    const p = this.rendering.get(grp);
    if (p) return p;
    if (this.rendered.has(grp) || typeof OfflineAudioContext === 'undefined') return Promise.resolve();
    this.rendered.set(grp, 'pending');
    let done: Promise<void>;
    try {
      const sr = this.eng.ctx.sampleRate;
      const off = new OfflineAudioContext(1, Math.ceil(sr * 0.4), sr);
      this.synth(off, 0, grp, off.destination);
      done = off.startRendering().then(
        (b) => void this.rendered.set(grp, b),
        () => void this.rendered.delete(grp),
      );
    } catch {
      this.rendered.delete(grp);
      done = Promise.resolve();
    }
    this.rendering.set(grp, done);
    return done;
  }

  /**
   * 그 타격음을 파형으로 만들어 둘 때까지 기다린다 (최대 1초).
   * 미리 듣기처럼 한꺼번에 여러 개를 예약하기 전에 부른다 — 파형이 없으면 칠 때마다 발진기·필터 노드 7개쯤을 새로 만들어,
   * 처음 듣기에서 수천 개 노드가 한꺼번에 생겨 소리가 깨졌다(사용자).
   */
  async ready(kind: string | null = null): Promise<void> {
    await Promise.race([this.prerender(this.group(kind)), new Promise<void>((r) => setTimeout(r, 1000))]);
  }

  /**
   * 타격음. when = ctx 시각 (생략 시 즉시). scheduled면 취소 가능한 버스로.
   * kind: 원작 타격음 이름 (Kick·Hat·Snare·Clap·Sizzle·Chuck·Hammer·Shaker …, 없으면 기본 소리), volume: 크기 배율.
   * 원작 소리 파일은 쓰지 않고 비슷한 느낌으로 합성한다 (처음 한 번 파형으로 만들어 두고 재생).
   */
  hit(when?: number, scheduled = false, kind: string | null = null, volume = 1): void {
    const ctx = this.eng.ctx;
    const t = when ?? ctx.currentTime;
    let dest: AudioNode = scheduled ? this.eng.scheduledBus : this.eng.sfxGain;
    if (volume !== 1) {
      const g = ctx.createGain();
      g.gain.value = Math.max(0, Math.min(4, volume));
      g.connect(dest);
      dest = g;
    }
    const grp = this.group(kind);
    const buf = this.rendered.get(grp);
    if (buf && buf !== 'pending') {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(dest);
      src.start(Math.max(t, ctx.currentTime));
      return;
    }
    void this.prerender(grp);
    this.synth(ctx, t, grp, dest);
  }

  /** 카운트다운 틱. */
  tick(when?: number, accent = false, scheduled = true): void {
    const t = when ?? this.eng.ctx.currentTime;
    const dest = scheduled ? this.eng.scheduledBus : this.eng.sfxGain;
    this.tone(t, accent ? 1320 : 990, 0.07, 0.3, 'square', dest);
  }

  /** 실패음. */
  fail(): void {
    const t = this.eng.ctx.currentTime;
    this.tone(t, 220, 0.5, 0.35, 'sawtooth', this.eng.sfxGain, 55);
    this.tone(t + 0.02, 150, 0.6, 0.25, 'square', this.eng.sfxGain, 40);
  }

  /** 클리어 효과음. */
  clear(): void {
    const t = this.eng.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(t + i * 0.09, f, 0.35, 0.22, 'triangle', this.eng.sfxGain));
  }

  /** UI 클릭음. */
  ui(): void {
    this.tone(this.eng.ctx.currentTime, 880, 0.04, 0.12, 'sine', this.eng.sfxGain);
  }
}
