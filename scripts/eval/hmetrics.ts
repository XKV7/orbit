// 채보 모양 수치 (사람 맵·자동 채보 공통) — 난이도(PGU)별로 모아 비교한다.
import { compileChart } from '../../src/core/chart';
import type { LevelData } from '../../src/core/types';

export interface HMetrics {
  tiles: number; // 미드스핀 뺀 타일 수 (TUF tilecount와 같은 셈)
  dur: number;
  tps: number;
  p90: number; // 2초 창 초당 타일 상위 10%
  peak: number; // 2초 창 최대
  cv: number; // 10초 창 밀도 변동계수
  pseudo: number; // 45ms 안 간격 비율 (동타·가시)
  /** 간격을 곡 BPM의 박으로 나눈 분포 (비율) */
  gap: Record<string, number>;
  /** 타일 회전각 분포 (비율) */
  ang: Record<string, number>;
  twirl: number; // 100타일당
  speed: number; // 100타일당 속도 변경
  mid: number; // 100타일당 미드스핀
  pause: number; // 100타일당
  hold: number; // 100타일당
  straight: number; // 곧은 타일 비율
  maxStraight: number;
  maxSame: number; // 같은 간격 연타 최장
  topGap: number; // 가장 흔한 간격(8ms 단위) 비율
  /** 박 안 자리 분포 (0번 타일 시각 + 곡 BPM 격자 기준): 정박·반박·16분·셋잇단·그 밖 */
  phase: Record<string, number>;
  /** 16분·셋잇단 격자 위에 있는 타일 비율 (낮으면 BPM이 바뀌는 곡이라 phase를 믿기 어려움) */
  gridOk: number;
}

const GAPS: [string, number][] = [['2+', 2], ['1.5', 1.5], ['1', 1], ['3/4', 0.75], ['2/3', 2 / 3], ['1/2', 0.5], ['1/3', 1 / 3], ['1/4', 0.25], ['1/6', 1 / 6], ['1/8', 0.125], ['1/12', 1 / 12], ['1/16', 1 / 16]];
function gapClass(r: number): string {
  if (r >= 1.9) return '2+';
  for (const [k, v] of GAPS) if (Math.abs(r - v) <= v * 0.06) return k;
  return 'odd';
}
function angClass(th: number): string {
  const a = Math.round(((th % 360) + 360) % 360 * 10) / 10;
  const near = (x: number) => Math.abs(a - x) < 2;
  if (near(180)) return '180';
  if (near(0) || near(360)) return '360';
  if (near(90) || near(270)) return '90';
  if (near(60) || near(300) || near(120) || near(240)) return '60/120';
  if (near(45) || near(135) || near(225) || near(315)) return '45/135';
  if (near(30) || near(330) || near(150) || near(210)) return '30/150';
  if (near(15) || near(345) || near(165) || near(195)) return '15/165';
  return 'other';
}

export function hMetrics(lv: LevelData, songBpm?: number): HMetrics | null {
  const ch = compileChart(lv);
  const tiles = ch.tiles;
  if (tiles.length < 20) return null;
  const T: number[] = [];
  for (let i = 1; i < tiles.length; i++) T.push(tiles[i].time);
  const dur = T[T.length - 1] - T[0];
  if (!(dur > 10)) return null;
  let nMid = 0;
  for (const t of tiles) if (t.midspin) nMid++;
  const n = T.length - nMid;
  // 간격의 박 단위: 곡 BPM(TUF에 적힌 값)이 있으면 그것 — 레벨 시작 BPM은 맵마다 ×2·×½·이상한 값이 많다
  const beat = 60 / (songBpm && songBpm > 20 ? songBpm : lv.settings.bpm);
  const gap: Record<string, number> = {};
  let pseudo = 0, cnt = 0;
  const bins: Record<number, number> = {};
  for (let i = 1; i < T.length; i++) {
    const g = T[i] - T[i - 1];
    if (g < 1e-4) continue; // 미드스핀
    cnt++;
    if (g < 0.045) { pseudo++; continue; }
    const c = gapClass(g / beat);
    gap[c] = (gap[c] ?? 0) + 1;
    const k = Math.round((g * 1000) / 8);
    bins[k] = (bins[k] ?? 0) + 1;
  }
  for (const k in gap) gap[k] /= Math.max(1, cnt);
  const ang: Record<string, number> = {};
  let straight = 0, sr = 0, maxStraight = 0, na = 0;
  for (let i = 1; i < tiles.length - 1; i++) {
    const t = tiles[i];
    if (t.midspin) continue;
    na++;
    const c = angClass(t.theta);
    ang[c] = (ang[c] ?? 0) + 1;
    if (c === '180') { straight++; sr++; maxStraight = Math.max(maxStraight, sr); } else sr = 0;
  }
  for (const k in ang) ang[k] /= Math.max(1, na);
  let run = 1, maxSame = 1;
  for (let i = 2; i < T.length; i++) {
    if (Math.abs(T[i] - T[i - 1] - (T[i - 1] - T[i - 2])) < 0.008 && T[i] - T[i - 1] > 1e-4) { run++; maxSame = Math.max(maxSame, run); } else run = 1;
  }
  const win = (w: number) => {
    const out: number[] = [];
    let j = 0;
    for (let s = T[0]; s < T[T.length - 1]; s += w) {
      while (j < T.length && T[j] < s) j++;
      let k = j;
      while (k < T.length && T[k] < s + w) k++;
      out.push((k - j) / w);
    }
    return out;
  };
  const w2 = win(2).sort((a, b) => a - b);
  const w10 = win(10);
  const mean = w10.reduce((a, b) => a + b, 0) / w10.length;
  const cv = Math.sqrt(w10.reduce((a, b) => a + (b - mean) ** 2, 0) / w10.length) / (mean || 1);
  const phase: Record<string, number> = {};
  let onGrid = 0;
  const t0 = tiles[0].time;
  for (const t of T) {
    const r = (t - t0) / beat;
    const f = r - Math.floor(r);
    const tol = Math.min(0.04, 0.02 / beat);
    const at = (x: number) => Math.abs(f - x) < tol || Math.abs(f - x - 1) < tol || Math.abs(f - x + 1) < tol;
    const c = at(0) ? '0' : at(0.5) ? '1/2' : at(0.25) || at(0.75) ? '1/4' : at(1 / 3) || at(2 / 3) ? '1/3' : at(0.125) || at(0.375) || at(0.625) || at(0.875) ? '1/8' : 'other';
    phase[c] = (phase[c] ?? 0) + 1;
    if (c !== 'other') onGrid++;
  }
  for (const k in phase) phase[k] /= T.length;
  const per = (type: string) => (lv.actions.filter((a) => a.type === type).length / n) * 100;
  return {
    tiles: n, dur, tps: n / dur,
    p90: w2[Math.floor(w2.length * 0.9)] ?? 0, peak: w2[w2.length - 1] ?? 0, cv,
    pseudo: pseudo / Math.max(1, cnt), gap, ang,
    twirl: per('Twirl'), speed: per('SetSpeed'), mid: (nMid / n) * 100, pause: per('Pause'), hold: per('Hold'),
    straight: straight / Math.max(1, na), maxStraight, maxSame,
    topGap: Math.max(0, ...Object.values(bins)) / Math.max(1, cnt),
    phase, gridOk: onGrid / T.length,
  };
}
