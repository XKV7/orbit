// 프레임 간격 고르기 · 자동 화질 (화면과 떼어 놓은 계산만 — 단위 테스트 대상)

/**
 * 고주사율(120·144Hz) 화면을 정확히 **두 번에 한 번** 그리게 하는 문.
 * 예전엔 Pixi ticker.maxFPS = 61로 맞췄는데, Pixi가 지난 시간을 정수로 자르고 나머지를 다음으로 넘겨
 * 120Hz에서 8ms·25ms가 섞여 나왔다 (평균은 60fps라 숫자로는 멀쩡한데 눈에는 끊김), 60Hz 화면에선 33ms짜리 끊김까지.
 */
export class FramePacer {
  /** 화면 갱신 간격 (ms) — 네 번 이어진 간격의 평균 중 가장 짧은 것. 아직 모르면 0 */
  period = 0;
  /** 두 번에 한 번만 그리는지 */
  half = false;
  private readonly t: number[] = [];
  private last = -1e9;

  /** 화면 갱신마다 (requestAnimationFrame 시각): 이번에 그릴지 */
  tick(now: number): boolean {
    const t = this.t;
    if (t.length && (now - t[t.length - 1] > 250 || now < t[t.length - 1])) t.length = 0; // 탭 전환·멈춤
    t.push(now);
    if (t.length > 5) t.shift();
    if (t.length === 5) {
      const p = (t[4] - t[0]) / 4;
      if (p >= 3 && (this.period === 0 || p < this.period)) this.period = p;
    }
    // 화면이 60Hz로 바뀌면(배터리 절약·가변 주사율) 간격이 이미 길어 그대로 다 그린다
    if (this.half && this.fast && now >= this.last && now - this.last < this.period * 1.5) return false;
    this.last = now;
    return true;
  }

  /** 두 번에 한 번 그려도 50fps가 넘는 화면인지 (90Hz는 절반이면 45fps라 하지 않는다) */
  get fast(): boolean {
    return this.period > 0 && this.period < 9.8;
  }
}

/** 자동 화질 단계 (숫자가 클수록 가볍게) */
export interface QualityStep {
  /** 화면 해상도 상한 (배율) */
  res: number;
  /** 흐림·빛 번짐 계산 해상도 */
  soft: number;
  /** 빛 번짐·잡음·색 번짐·글리치처럼 화면 전체를 여러 번 그리는 효과를 끈다 */
  lite: boolean;
}
export const QUALITY: readonly QualityStep[] = [
  { res: Infinity, soft: 0.5, lite: false },
  { res: Infinity, soft: 0.25, lite: false },
  { res: 1.5, soft: 0.25, lite: false },
  { res: 1.5, soft: 0.25, lite: true },
  { res: 1.25, soft: 0.25, lite: true },
  { res: 1, soft: 0.25, lite: true },
];
export const LOWEST = QUALITY.length - 1;

/** 이보다 느리면(ms) 한 단계 낮춘다: 60fps를 못 지키면 바로. 화면 해상도를 많이 낮추는 마지막 두 단계는 더 느릴 때만 */
const LIMIT = [0, 19.5, 20, 20, 21.5, 24];
/** 느린 상태가 이만큼 이어지면 (ms) */
const HOLD = [0, 600, 700, 700, 900, 1200];

/** 프레임 시간을 보고 화질 단계를 정한다. */
export class AutoQuality {
  level = 0;
  private ema = 16;
  private slow = 0;
  private fast = 0;
  private skipUntil = 0;
  private raiseHold = 20000;
  private lastRaise = -1e9;
  /** 처음 낮추기 시작할 때의 프레임 시간 (끝까지 낮춰도 그대로면 그래픽 탓이 아니다) */
  private emaAtDrop = 0;
  private bottomMs = 0;
  /** 이 시각까지는 낮추지 않는다 (낮춰도 소용없던 곳) */
  private giveUpUntil = -1e9;

  /** 새로 시작 (이 레벨에서 지난번에 맞았던 단계부터) */
  reset(level: number, now: number): void {
    this.level = Math.max(0, Math.min(LOWEST, Math.round(level) || 0));
    this.ema = 16;
    this.slow = this.fast = this.bottomMs = 0;
    this.skipUntil = now + 300;
    this.raiseHold = 20000;
    this.lastRaise = this.giveUpUntil = -1e9;
    this.emaAtDrop = 0;
  }

  private to(level: number, now: number): void {
    this.level = level;
    this.ema = 16;
    this.slow = this.fast = this.bottomMs = 0;
    // 화면 크기를 바꾸는 순간의 끊김은 재지 않는다
    this.skipUntil = now + 250;
  }

  /**
   * 매 프레임. frameMs: 프레임 간격, filtersOn: 화면 필터가 걸려 있는지, baseRes: 기기 화면 배율.
   * 단계가 바뀌면 true.
   */
  frame(frameMs: number, filtersOn: boolean, baseRes: number, now: number): boolean {
    if (frameMs > 250 || frameMs <= 0 || now < this.skipUntil) return false;
    this.ema += (Math.min(frameMs, 100) - this.ema) * 0.08;
    // 이 기기·장면에서 실제로 가벼워지는 다음 단계 (필터가 없으면 흐림 단계는 건너뜀, 배율 1 화면은 해상도 단계를 건너뜀)
    const useful = (a: number, b: number): boolean => {
      const x = QUALITY[a];
      const y = QUALITY[b];
      if (Math.min(baseRes, x.res) !== Math.min(baseRes, y.res)) return true;
      return filtersOn && (x.soft !== y.soft || x.lite !== y.lite);
    };
    let next = this.level + 1;
    while (next <= LOWEST && !useful(this.level, next)) next++;
    if (next <= LOWEST && now >= this.giveUpUntil && this.ema > LIMIT[next]) this.slow += frameMs;
    else this.slow = Math.max(0, this.slow - frameMs);
    if (next <= LOWEST && this.slow >= HOLD[next]) {
      if (!this.emaAtDrop) this.emaAtDrop = this.ema;
      // 많이 느리면(30fps 아래) 두 단계씩
      if (this.ema > 34 && next < LOWEST) next++;
      if (now - this.lastRaise < 25000) this.raiseHold = Math.min(600000, this.raiseHold * 3);
      this.to(next, now);
      return true;
    }
    // 끝까지 낮췄는데도 처음과 비슷하게 느리다 = 그래픽이 아니라 다른 까닭(배터리 절약 30fps 고정·계산이 무거움) → 괜히 흐리게 두지 않는다
    if (next > LOWEST && this.level > 1 && this.emaAtDrop && this.ema > 24) {
      this.bottomMs += frameMs;
      if (this.bottomMs > 2500) {
        const useless = this.ema > this.emaAtDrop * 0.92;
        this.emaAtDrop = 0;
        if (useless) {
          this.to(1, now);
          this.giveUpUntil = now + 60000;
          return true;
        }
      }
    }
    // 60fps가 오래 이어지면 한 단계 되돌려 본다 (되돌렸다가 곧 느려지면 다음엔 훨씬 오래 기다린다)
    if (this.level > 0 && this.ema < 17.8) this.fast += frameMs;
    else this.fast = 0;
    if (this.fast > this.raiseHold) {
      this.lastRaise = now;
      let up = this.level - 1;
      while (up > 0 && !useful(up, this.level)) up--;
      this.to(up, now);
      this.emaAtDrop = 0;
      return true;
    }
    return false;
  }
}
