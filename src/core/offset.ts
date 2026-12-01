/**
 * 친 타이밍 오차로 오프셋 추천. 오차(ms): +면 늦게 침.
 * 빠른 연타는 손이 먼저 나가기 쉬워, 크게 벗어난 값을 빼고 중앙값을 쓴다.
 */
export interface OffsetHint {
  /** 오차 중앙값 (ms, +면 늦게 침) */
  median: number;
  /** 흩어짐 (중앙값 절대 편차, ms) */
  spread: number;
  /** 쓴 타격 수 */
  count: number;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 오차 목록 → 추천 (충분하지 않으면 null). */
export function analyzeOffsets(errors: number[], minCount = 16): OffsetHint | null {
  if (errors.length < minCount) return null;
  const m0 = median(errors);
  const mad0 = median(errors.map((e) => Math.abs(e - m0)));
  // 중앙값에서 크게 벗어난 타격(실수)은 뺀다
  const lim = Math.max(25, mad0 * 3);
  const kept = errors.filter((e) => Math.abs(e - m0) <= lim);
  if (kept.length < minCount * 0.75) return null;
  const m = median(kept);
  return { median: Math.round(m), spread: Math.round(median(kept.map((e) => Math.abs(e - m)))), count: kept.length };
}

/** 추천을 보여줄 만한지: 지금 값과 충분히 다르고, 너무 들쭉날쭉하지 않을 때. */
export function worthSuggesting(h: OffsetHint | null, current = 0): h is OffsetHint {
  return !!h && Math.abs(h.median - current) >= 8 && h.spread <= 40;
}

/** 튀는 값(중앙값에서 편차의 2.5배 넘게)을 빼고 평균 — 보정 탭 몇 개가 튀어도 값이 덜 흔들린다. */
export function steadyMean(xs: number[]): number {
  const med = (v: number[]) => {
    const s = [...v].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const m = med(xs);
  const mad = med(xs.map((e) => Math.abs(e - m))) || 1;
  const kept = xs.filter((e) => Math.abs(e - m) <= 2.5 * mad);
  return kept.reduce((a, b) => a + b, 0) / kept.length;
}

/** 보정 드럼은 4박마다 한 박(이 자리)을 쉰다 — 탭이 어느 박에 맞춘 것인지 가려내는 데 쓴다 */
export const REST_EVERY = 4;
export const REST_INDEX = 3;
export const isRestBeat = (k: number) => ((k % REST_EVERY) + REST_EVERY) % REST_EVERY === REST_INDEX;

/**
 * 보정 탭 시각(ms, 엔진 시계) → 기기 오프셋.
 * 박 간격이 짧으면(180 BPM = 333ms) 늦게 들리는 기기는 '이 박에 늦게 친 것'과 '다음 박에 빨리 친 것'을 박 위상만으로는 못 가린다.
 * ① 위상의 원형 평균을 가운데로 삼아 오차를 모은 뒤(반 박 경계에서 갈라지지 않게)
 * ② 박 단위로 옮긴 후보 중, 탭이 드럼이 쉬는 박에 가장 적게 떨어지는 것을 고르고 (쉬는 박에는 소리가 없으니 거기 맞춰 치지 않는다)
 * ③ 같으면 브라우저가 알려 준 출력 지연(hint)에 가까운 것.
 */
export function resolveTapOffset(
  times: readonly number[],
  beatMs: number,
  hint: number,
  range: [number, number] = [-250, 1100],
): { offset: number; errs: number[] } {
  if (!times.length) return { offset: hint, errs: [] };
  let sx = 0;
  let sy = 0;
  for (const t of times) {
    const a = (2 * Math.PI * t) / beatMs;
    sx += Math.cos(a);
    sy += Math.sin(a);
  }
  const c = ((Math.atan2(sy, sx) / (2 * Math.PI)) * beatMs + beatMs) % beatMs;
  const errs = times.map((t) => t - Math.round((t - c) / beatMs) * beatMs);
  const m = steadyMean(errs);
  const cands: { off: number; rest: number }[] = [];
  for (let s = -4; s <= 4; s++) {
    const off = m + s * beatMs;
    if (off < range[0] || off > range[1]) continue;
    let rest = 0;
    for (const t of times) if (isRestBeat(Math.round((t - off) / beatMs))) rest++;
    cands.push({ off, rest });
  }
  if (!cands.length) cands.push({ off: m, rest: 0 });
  // 쉬는 박에 떨어지는 탭이 가장 적은 것들 (쉬는 박에도 계속 쳤으면 모두 비슷 → 몇 개 차이는 같은 것으로) 중 출력 지연에 가까운 것
  const minRest = Math.min(...cands.map((x) => x.rest));
  const slack = Math.max(1, Math.round(times.length * 0.1));
  let best = cands[0].off;
  let bestD = Infinity;
  for (const x of cands) {
    if (x.rest > minRest + slack) continue;
    const d = Math.abs(x.off - hint);
    if (d < bestD) {
      bestD = d;
      best = x.off;
    }
  }
  const shift = best - m;
  return { offset: best, errs: errs.map((e) => e + shift) };
}
