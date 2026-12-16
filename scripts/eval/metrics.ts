import { compileChart } from '../../src/core/chart';
const KEEP = ['SetSpeed', 'Twirl', 'Pause', 'Hold', 'Midspin', 'MultiPlanet', 'AutoPlay'];
export function chartMetrics(lv: any) {
  const ch = compileChart({ ...lv, actions: lv.actions.filter((a: any) => KEEP.includes(a.type)) });
  const T: number[] = ch.times.slice(1);
  const dur = T[T.length - 1] - T[0];
  // 간격 분포: 8ms 단위, 가장 흔한 간격의 비율
  const bins: Record<number, number> = {};
  for (let i = 1; i < T.length; i++) { const k = Math.round(((T[i] - T[i - 1]) * 1000) / 8); bins[k] = (bins[k] ?? 0) + 1; }
  const top = Math.max(...Object.values(bins)) / Math.max(1, T.length - 1);
  // 같은 간격이 이어진 가장 긴 연타 (8ms 안)
  let run = 1, maxSame = 1;
  for (let i = 2; i < T.length; i++) { if (Math.abs((T[i] - T[i - 1]) - (T[i - 1] - T[i - 2])) < 0.008) { run++; maxSame = Math.max(maxSame, run); } else run = 1; }
  const p = lv.path; let sr = 0, maxStraight = 0, straight = 0, n = 0;
  for (let i = 1; i < p.length; i++) { if (p[i] === 999 || p[i - 1] === 999) continue; n++; const d = Math.abs((((p[i] - p[i - 1]) % 360) + 540) % 360 - 180); if (d < 0.5) { straight++; sr++; maxStraight = Math.max(maxStraight, sr); } else sr = 0; }
  const per = Array.from({ length: Math.max(1, Math.floor(T[T.length - 1] / 10)) }, (_, i) => T.filter((t) => t >= i * 10 && t < i * 10 + 10).length).filter((_, i) => i * 10 >= T[0]);
  const mean = per.reduce((a, b) => a + b, 0) / per.length;
  const cv = Math.sqrt(per.reduce((a, b) => a + (b - mean) ** 2, 0) / per.length) / (mean || 1);
  const pseudo = T.slice(1).filter((t, i) => t - T[i] < 0.03).length / Math.max(1, T.length - 1);
  return { pseudo, tiles: T.length, tps: T.length / dur, topGap: top, maxSame, maxStraight, straight: straight / Math.max(1, n), cv };
}
export const fmt = (m: ReturnType<typeof chartMetrics>) => `pseudo ${(m.pseudo * 100).toFixed(1)}% tps ${m.tps.toFixed(1)} topGap ${(m.topGap * 100).toFixed(0)}% maxSameRun ${m.maxSame} maxStraight ${m.maxStraight} straight ${(m.straight * 100).toFixed(0)}% cv10 ${m.cv.toFixed(2)}`;
