import { currentProfile, describeOutput, deviceOffsetMs, outputLatencyMs, saveDeviceProfile } from '../audio/device';
import { audio } from '../audio/engine';
import { Sfx } from '../audio/sfx';
import { saveSettings, settings } from '../game/settings';
import { ambient } from '../render/stage';
import { h, show, type Screen } from './dom';
import { isRestBeat, resolveTapOffset, steadyMean } from '../core/offset';

// 사용자 요청으로 180 BPM (예전 90). 박 간격이 333ms로 짧아 블루투스(수백 ms 늦게 들림)는 다음 박과 헷갈릴 수 있으므로,
// 드럼이 4박마다 한 박을 쉬고, 탭이 쉬는 박에 떨어지지 않는 박 맞춤을 고른다 (resolveTapOffset).
// 예전엔 '브라우저가 알려 준 출력 지연' 앞뒤 반 박 안에서만 쟀는데, 그 값이 실제보다 작거나(블루투스) 재생 전엔 0이라
// 보정 값이 333ms씩 틀어졌다.
const BPM = 180;
const BEAT = 60 / BPM;
/** 아래 빠름·늦음 막대에 그리는 범위 (ms) */
const EARLY_MS = 150;
/** 처음 몇 번은 박에 들어가는 중이라 버림 · 고른지 보는 탭 수 · 최대 탭 수 */
const WARMUP = 4;
const WINDOW = 16;
const MAX_TAPS = 48;
/** 이 정도로 고르면 끝 (중앙값 절대 편차 ms) */
const STEADY_MAD = 18;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 정확도 등급 (탭이 서로 얼마나 가까운지, 중앙값 절대 편차 ms) */
const grade = (mad: number) => (mad < 8 ? 'A' : mad < 15 ? 'B' : mad < 25 ? 'C' : 'D');

/**
 * 오프셋 보정 (원작 방식): 행성이 박마다 반 바퀴 돌고 드럼이 울린다. 아무 때나 드럼 박자에 맞춰 탭하면
 * 탭한 자리에 X가 찍히고, 탭이 일정해지면 알아서 끝나 지금 오디오 기기의 '기기 오프셋'으로 저장된다.
 * 기기 오프셋은 판정과 화면을 함께 옮겨서, 화면을 따로 맞출 필요가 거의 없다.
 */
export class CalibrateScreen implements Screen {
  private mode: 'tap' | null = null;
  private canvas!: HTMLCanvasElement;
  private status!: HTMLElement;
  private live!: HTMLElement;
  private result!: HTMLElement;
  private raf = 0;
  /** 탭 오차 (ms, 엔진 시계 기준 — +면 늦게) 와 탭한 순간의 박 위치 */
  private taps: { err: number; phase: number; t: number }[] = [];
  /** 탭 오차를 잴 때 가운데로 삼는 예상 지연 (ms) */
  private center = 0;
  private nextBeat = 0;
  private readonly eng = audio();
  private readonly sfx = new Sfx(this.eng);
  /** 끝난 단계에서 Enter로 넘어갈 다음 단계 */
  private next: (() => void) | null = null;
  private key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      void show(this.back());
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab' || /^F\d+$/.test(e.key)) return;
    // 버튼에 포커스가 남아 있어도 키는 탭으로 (스페이스·엔터가 그 버튼을 다시 눌러 보정이 처음부터 시작되던 문제)
    const t = e.target as HTMLElement;
    if (t.closest?.('button')) t.blur();
    if (t.closest?.('input, select, textarea')) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'Enter' && this.next && this.mode === null) {
      const n = this.next;
      this.next = null;
      n();
      return;
    }
    if (e.key === 'r' || e.key === 'R') {
      if (this.mode !== 'tap') void this.beginTap();
      return;
    }
    this.tap(e.timeStamp);
  };
  private pointer = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    this.tap(e.timeStamp);
  };

  constructor(private readonly back: () => Screen) {}

  enter(root: HTMLElement): void {
    ambient(true);
    this.status = h('div', { style: 'text-align:center;max-width:560px;font-size:15px' });
    this.live = h('div', { style: 'font-size:16px;font-weight:700;min-height:22px' });
    this.result = h('div', { class: 'col', style: 'align-items:center;gap:8px' });
    this.canvas = h('canvas', { width: 640, height: 300, style: 'width:min(640px,94vw);height:auto' }) as HTMLCanvasElement;
    root.append(
      h(
        'div',
        { class: 'page' },
        h(
          'div',
          { class: 'page-head' },
          h('button', { class: 'btn small', onclick: () => show(this.back()) }, '← 뒤로'),
          h('h1', null, '오프셋 보정'),
        ),
        h(
          'div',
          { class: 'center-screen', style: 'position:relative;flex:1;gap:10px' },
          this.status,
          this.canvas,
          this.live,
          this.result,
          h(
            'div',
            { class: 'row' },
            h('button', { class: 'btn primary', onclick: () => this.beginTap() }, '처음부터 보정'),
          ),
        ),
      ),
    );
    window.addEventListener('keydown', this.key);
    window.addEventListener('pointerdown', this.pointer);
    void this.beginTap();
  }

  /** 드럼이 울리는 동안 박마다 반 바퀴 도는 행성 (보정·확인 공통). */
  private async startLoop(sound: boolean, rests = false): Promise<void> {
    await this.eng.resume();
    this.eng.cancelScheduled();
    this.eng.play(null, -0.6, 1, 1, 0.05);
    this.nextBeat = 0;
    cancelAnimationFrame(this.raf);
    const loop = () => {
      if (!this.mode) return;
      const t = this.eng.songTime();
      (window as unknown as { __orbitCalTime?: number }).__orbitCalTime = t; // 자동 시험용
      if (sound) {
        while (this.nextBeat * BEAT < t + 0.3) {
          if (this.nextBeat * BEAT > t - 0.02 && !(rests && isRestBeat(this.nextBeat))) this.sfx.hit(this.eng.ctxTimeForSong(this.nextBeat * BEAT), true, 'kick');
          this.nextBeat++;
        }
      }
      this.draw(t);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private async beginTap(): Promise<void> {
    this.mode = 'tap';
    // 예전 보정 값이 아니라 브라우저가 알려 준 출력 지연을 기준으로 (잘못 저장된 값이 한 박씩 밀린 결과를 또 만들지 않게)
    this.center = outputLatencyMs();
    this.next = null;
    this.taps = [];
    this.result.innerHTML = '';
    const p = currentProfile();
    this.status.innerHTML = '';
    this.status.append(
      h('div', null, '드럼 소리에 맞춰 화면을 탭하거나 아무 키(스페이스·J·F 등)를 누르세요. 화면은 보지 말고 소리만 들으세요 — 처음 4번은 연습으로 버려요.'),
      h('div', { class: 'dim', style: 'font-size:13px;margin-top:4px' }, '쿵 쿵 쿵 (쉼) — 소리가 쉬는 박에는 치지 마세요. 어느 박에 맞춰 쳤는지 알아내는 데 써요.'),
      h('div', { class: 'dim', style: 'font-size:13px;margin-top:4px' }, `${describeOutput()} · ${p ? `저장된 기기 오프셋 ${p.offset}ms` : '이 기기는 아직 보정 전'}`),
    );
    this.live.textContent = '';
    await this.startLoop(true, true);
  }

  private tap(ts: number): void {
    if (this.mode !== 'tap') return;
    const t = this.eng.songTimeAtPerf(ts);
    if (t < 0) return;
    // 예상 지연 앞뒤 반 박 안의 박에 맞춘다 (늦게 들리는 기기도 다음 박과 헷갈리지 않게)
    const k = Math.round((t * 1000 - this.center) / (BEAT * 1000));
    this.taps.push({ err: (t - k * BEAT) * 1000, phase: t / BEAT, t: t * 1000 });
    if (this.taps.length > MAX_TAPS) this.taps.shift();
    if (this.mode === 'tap') {
      // 드럼 탭: 박 맞춤을 탭 전체로 다시 정한다 (연습 탭은 빼고 — 박에 들어가는 중이라 쉬는 박에 칠 수 있음)
      const used = this.taps.slice(Math.min(WARMUP, Math.max(0, this.taps.length - 3)));
      const B = BEAT * 1000;
      const { offset } = resolveTapOffset(used.map((x) => x.t), B, outputLatencyMs());
      // 모든 탭(연습 탭 포함)을 그 박 맞춤 기준 가장 가까운 박의 오차로
      for (const x of this.taps) x.err = x.t - Math.round((x.t - offset) / B) * B;
    }
    const counted = this.taps.length - WARMUP;
    if (counted <= 0) {
      this.live.textContent = `박자 맞추는 중… ${this.taps.length} / ${WARMUP}`;
      return;
    }
    const recent = this.taps.slice(WARMUP).slice(-WINDOW).map((x) => x.err);
    const m = steadyMean(recent);
    const md = median(recent);
    const mad = median(recent.map((e) => Math.abs(e - md)));
    this.live.textContent = `${Math.min(counted, WINDOW)} / ${WINDOW}`;
    // 최근 탭이 고르면 끝 (너무 오래 걸리면 최대 탭 수에서)
    if ((counted >= WINDOW && mad < STEADY_MAD) || this.taps.length >= MAX_TAPS) {
      this.finish(m, mad);
    }
  }

  /** 측정 끝: 원작처럼 값을 보여 주고, 적용(Enter)할지 다시(R) 할지 고른다. */
  private finish(offset: number, mad: number): void {
    this.mode = null;
    cancelAnimationFrame(this.raf);
    this.eng.stop();
    this.eng.cancelScheduled();
    const g = grade(mad);
    const prev = deviceOffsetMs();
    const val = Math.round(offset);
    this.draw(null);
    this.status.innerHTML = '';
    this.status.append(
      h('div', { style: 'font-size:18px;font-weight:700' }, g === 'D' ? '탭이 들쭉날쭉해요 — 다시 해 보는 걸 추천해요' : '측정했어요'),
      h('div', { class: 'dim', style: 'font-size:13px' }, describeOutput(outputLatencyMs())),
    );
    this.live.innerHTML = '';
    this.live.append(
      h('div', { style: 'font-size:34px;font-weight:800' }, `${val > 0 ? '+' : ''}${val}ms`),
      h('div', { class: 'dim', style: 'font-size:13px;font-weight:400' }, `지금 값 ${prev}ms · 정확도 ${g} (탭이 고른 정도)`),
    );
    this.result.innerHTML = '';
    const apply = () => {
      saveDeviceProfile(val, g);
      // 예전에 따로 맞춰 둔 입력·화면 오프셋은 기기 오프셋에 들어갔으니 0으로
      settings.inputOffset = 0;
      settings.visualOffset = 0;
      saveSettings();
      // 원작처럼 적용하면 바로 돌아간다 (화면 맞추기·미세조정 단계 없음)
      void show(this.back());
    };
    this.result.append(
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn primary', onclick: apply }, '적용 · Enter'),
        h('button', { class: 'btn', onclick: () => void this.beginTap() }, '다시 · R'),
      ),
    );
    this.next = apply;
  }

  /**
   * 원작 보정 화면처럼 곧은 길 위를 두 행성이 박마다 한 칸씩 굴러간다 (빨강·파랑이 번갈아 축).
   * 아래 막대: 탭이 박보다 이른지(왼쪽)·늦은지(오른쪽), 굵은 선은 지금까지의 값. t가 null이면 결과만.
   */
  private draw(t: number | null): void {
    const cv = this.canvas;
    const g = cv.getContext('2d');
    if (!g) return;
    const W = cv.width;
    const H = cv.height;
    const L = 64; // 타일 한 칸
    const cy = 120;
    g.clearRect(0, 0, W, H);
    // 확인 모드는 게임처럼 기기 오프셋·화면 미세를 적용해 그린다
    const tr = t;
    const ph = tr === null ? 0 : Math.max(0, tr) / BEAT;
    const k = Math.floor(ph);
    const f = ph - k;
    const camX = ph * L;
    const sx = (x: number) => W / 2 + x - camX;
    // 타일
    for (let i = k - 6; i <= k + 7; i++) {
      const x = sx(i * L);
      if (x < -L || x > W + L) continue;
      g.fillStyle = i < k ? '#c9a76a' : '#debb7b';
      g.strokeStyle = 'rgba(70,45,20,0.9)';
      g.lineWidth = 3;
      g.beginPath();
      g.rect(x - L / 2 + 2, cy - 18, L - 4, 36);
      g.fill();
      g.stroke();
    }
    // 행성: 짝수 박은 빨강이 축, 홀수 박은 파랑이 축
    const RED = '#ff4b3a';
    const BLUE = '#3aa8ff';
    const pivotCol = k % 2 === 0 ? RED : BLUE;
    const moverCol = k % 2 === 0 ? BLUE : RED;
    const px = sx(k * L);
    const a = Math.PI - f * Math.PI; // 뒤(왼쪽)에서 위로 돌아 다음 타일(오른쪽)로
    const mx = px + L * Math.cos(a);
    const my = cy - L * Math.sin(a);
    const planet = (x: number, y: number, col: string) => {
      const glow = g.createRadialGradient(x, y, 4, x, y, 26);
      glow.addColorStop(0, col);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = glow;
      g.beginPath();
      g.arc(x, y, 26, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = col;
      g.beginPath();
      g.arc(x, y, 13, 0, Math.PI * 2);
      g.fill();
    };
    if (tr !== null) {
      planet(px, cy, pivotCol);
      planet(mx, my, moverCol);
    }
    // 이름·빠름/느림 막대 (−150 ~ +500ms)
    const bx = 40;
    const bw = W - 80;
    const by = 250;
    const pos = (ms: number) => bx + ((Math.max(-EARLY_MS, Math.min(500, ms)) + EARLY_MS) / (500 + EARLY_MS)) * bw;
    g.fillStyle = 'rgba(255,255,255,0.15)';
    g.fillRect(bx, by - 2, bw, 4);
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.fillRect(pos(0) - 1, by - 14, 2, 28);
    g.font = '12px sans-serif';
    g.textAlign = 'center';
    g.fillText('0', pos(0), by + 30);
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.fillText('← 빠름', bx + 20, by + 30);
    g.fillText('늦게 들림 →', bx + bw - 34, by + 30);
    {
      this.taps.forEach((tp, i) => {
        g.fillStyle = i < WARMUP ? 'rgba(255,255,255,0.25)' : 'rgba(255,220,120,0.9)';
        g.fillRect(pos(tp.err) - 1, by - 10, 2, 20);
      });
      const used = this.taps.slice(WARMUP).slice(-WINDOW).map((x) => x.err);
      if (used.length >= 3) {
        const m = steadyMean(used);
        g.fillStyle = '#7dffb0';
        g.fillRect(pos(m) - 2, by - 18, 4, 36);
      }
    }
  }

  exit(): void {
    ambient(false);
    this.mode = null;
    cancelAnimationFrame(this.raf);
    this.eng.stop();
    this.eng.cancelScheduled();
    window.removeEventListener('keydown', this.key);
    window.removeEventListener('pointerdown', this.pointer);
  }
}
