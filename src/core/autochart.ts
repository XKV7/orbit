import { defaultMeta, defaultSettings } from './level';
import { degToRad, flipDir, normDeg, TILE_LEN } from './math';
import { estimateTempo, FRAME_LAG, HOP, onsetEnvelope } from './tempo';
import { detectOnsets } from './onset';
import { compileChart } from './chart';
import { autoEffects, paletteFrom } from './autofx';
import { analyzeForm, type SongForm } from './songform';
import { pickNotes, type PickConfig } from './notepick';
import type { Action, Dir, LevelData } from './types';
import { COMB_MIN, lanePlan } from './laneplan';

/**
 * 음원 → 레벨 자동 생성. 순수 함수.
 *
 * 1. BPM·첫 박 추정 (또는 지정값 사용)
 * 2. 반박 격자 위의 onset 세기를 재고, 백분위 기준으로 타격 지점을 고른다.
 * 3. 간격은 반박~1.5박으로 정리(2박 이상 빈 곳은 1박 타일로 채움), 입력 간격 최소 200ms.
 * 4. 간격(박) → 각도. 트랙이 겹치지 않도록 필요할 때만 회전 반전(Twirl)을 넣는다.
 * 5. 체크포인트·색 변경 같은 이벤트는 넣지 않는다 (Twirl만). 필요하면 에디터에서 직접 추가.
 */
export type AutoDifficulty = 'easy' | 'normal' | 'hard' | 'expert' | 'master' | 'full';

export interface AutoOptions {
  difficulty?: AutoDifficulty;
  /** PGU 난이도 1~60 (P1~P20·G1~G20·U1~U20). 주면 difficulty 대신 이것으로 밀도·최소 간격·공전 속도 상한을 정한다 */
  pgu?: number;
  /** 지정하면 추정 대신 사용. */
  bpm?: number;
  /** 첫 박 시각 (bpm과 함께 지정). */
  offset?: number;
  title?: string;
  songFile?: string;
  /** '원곡 그대로' 민감도 (0~1). */
  sensitivity?: number;
  /** 곡 구조에 맞춘 자동 연출 (카메라·번쩍임·트랙 색 등, 기본 켜짐) */
  effects?: boolean;
}

export interface AutoResult {
  level: LevelData;
  bpm: number;
  offset: number;
  tiles: number;
  twirls: number;
}

const MIN_GAP_SEC = 0.2;

interface DiffCfg {
  /** 한 박 안의 격자 위치 (0 = 정박). */
  grid: number[];
  /** 백분위 기준: 정박 / 반박 / 그보다 잘게 (16분·셋잇단). 1이면 쓰지 않음. */
  beat: number;
  half: number;
  fine: number;
  /** 타일 사이 최소 박 / 최소 시간(초). */
  minBeats: number;
  minGapSec: number;
  diff: number;
}

export const DIFF_CFG: Record<AutoDifficulty, DiffCfg> = {
  easy: { grid: [0, 0.5], beat: 0.3, half: 0.9, fine: 1, minBeats: 0.5, minGapSec: 0.26, diff: 2 },
  normal: { grid: [0, 0.5], beat: 0.2, half: 0.72, fine: 1, minBeats: 0.5, minGapSec: 0.17, diff: 4 },
  hard: { grid: [0, 0.25, 0.5, 0.75], beat: 0.05, half: 0.45, fine: 0.7, minBeats: 0.25, minGapSec: 0.1, diff: 6 },
  /** 16분음표까지 */
  expert: { grid: [0, 0.25, 0.5, 0.75], beat: 0.05, half: 0.35, fine: 0.62, minBeats: 1 / 6, minGapSec: 0.085, diff: 8 },
  /** 16분음표 + 셋잇단 */
  master: { grid: [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75], beat: 0.02, half: 0.3, fine: 0.5, minBeats: 1 / 6, minGapSec: 0.065, diff: 10 },
  /** 원곡 그대로: 격자 대신 정밀 onset 검출(autoChartFull). 여기 값은 생성 곡용 최소 간격. */
  full: { grid: [0], beat: 0, half: 1, fine: 1, minBeats: 1 / 24, minGapSec: 0.06, diff: 10 },
};

/**
 * 난이도별 칠 소리 고르기 (#160): 한 박 목표 개수·박 분할·최소 간격.
 * 사람 맵 26개 — 간격 중앙값 1/4박, 1분에 약 300(P 수준 R·Sonder)~500(G·U)타일. 예전 '어려움'은 약 160타일로 P 초반 수준이었다.
 */
export const PICK_CFG: Record<Exclude<AutoDifficulty, 'full'>, PickConfig> = {
  easy: { npb: 0.9, div: 2, triplets: false, minGapSec: 0.26 },
  normal: { npb: 1.5, div: 2, triplets: false, minGapSec: 0.17 },
  hard: { npb: 2.1, div: 4, triplets: false, minGapSec: 0.1 },
  expert: { npb: 3.0, div: 4, triplets: true, minGapSec: 0.085 },
  master: { npb: 3.8, div: 4, triplets: true, minGapSec: 0.065 },
};

/** 난이도별 공전 속도 상한 — 사람 맵은 빠른 연타를 공전을 빠르게 해 곧은 줄로 둔다(원작 맵 BPM 250~330 흔함) */
const MAX_SPIN_BPM: Record<Exclude<AutoDifficulty, 'full'>, number> = { easy: 250, normal: 340, hard: 520, expert: 600, master: 720 };

export const DIFF_LABEL: Record<AutoDifficulty, string> = {
  easy: '쉬움',
  normal: '보통',
  hard: '어려움',
  expert: '매우 어려움',
  master: '극한',
  full: '원곡 그대로',
};

const EPS = 1e-6;

/** 자동 채보에서 고를 PGU 단계 (사용자: P·G·U 각각 1·5·10·15·20) */
export const PGU_STEPS = [1, 5, 10, 15, 20, 21, 25, 30, 35, 40, 41, 45, 50, 55, 60];

/**
 * PGU 기준점: [pgu, 초당 타일(곡 평균), 최소 간격(초), 공전 속도 상한].
 * 초당 타일은 TUF(api.tuforums.com) 레벨 약 1000개(단계마다 약 40개)의 '타일 수 ÷ 곡 길이' 중앙값:
 * P1 1.2·P5 3.7·P10 5.3·P15 8.2·P20 10.8·G5 12.5·G10 14.8·G15 15.4·G20 16.4·U5 20·U10 22.6·U14 24.9·U15 31.3.
 * 예전엔 '한 박 개수'(U20 5개)로 정해 16분까지만 써서 U20이 초당 6.5타일 — P15 수준이었다 (사용자: QuomodocunquizE(U14~16, 초당 31) 곡으로
 * U20을 만들었더니 P15쯤). 최소 간격은 0.55 ÷ 초당 타일 안팎 — 평균의 두 배 가까운 연타가 들어갈 수 있게.
 */
const PGU_ANCHORS: [number, number, number, number][] = [
  [1, 1.2, 0.34, 220],
  [5, 3.6, 0.17, 250],
  [10, 5.3, 0.11, 300],
  [15, 8.0, 0.075, 360],
  [20, 10.5, 0.06, 480],
  [21, 11.0, 0.056, 640],
  [25, 12.5, 0.05, 760],
  [30, 14.5, 0.044, 960],
  [35, 15.5, 0.04, 1040],
  [40, 16.5, 0.037, 1100],
  [41, 18.0, 0.034, 1300],
  [45, 20.0, 0.031, 1400],
  [50, 22.5, 0.028, 1800],
  [55, 27.0, 0.024, 2200],
  [60, 33.0, 0.02, 2720],
];

/**
 * 빈 자리 채우기(연타) 문턱 하한: P10까지 0.85(거의 안 채움)·P20 0.75, G 0.72→0.62, U 0.62→0.58.
 * 0.5 아래로 낮추면 U15·U20이 다시 곧은 줄 84%·연속 290타일이 됐다.
 * 초당 타일만 맞추려고 문턱을 0.12까지 낮췄더니 같은 연타만 곡 내내 이어졌다(사용자: '초기처럼 같은 패턴만 쭉, 일직선').
 * 사람 맵 26개: 가장 흔한 간격 비율 중앙값 43%(26~76%), 같은 간격 연타 최장 중앙값 약 45타일.
 */
function fillMinOf(g: number): number {
  if (g <= 10) return 1;
  if (g <= 20) return 1 - ((g - 10) / 10) * 0.1;
  if (g <= 40) return 0.85 - ((g - 21) / 19) * 0.15;
  return 0.7 - ((g - 41) / 19) * 0.1;
}

/** PGU 1~60 → 바탕 난이도(격자·꾸미기 수준) + 칠 소리 설정 + 공전 속도 상한 */
/** 이 초당 타일 목표부터 25ms 간격 소리까지 잡는다 (G5쯤부터 — 40ms면 G10~U4가 초당 10.7타일로 같았다) */
export let FAST_TPS = 12.5;
/** 12연음 격자는 이 단계부터 — 사람 U맵(TUF)은 120°·60° 타일이 7%·3%뿐이라 U5부터 쓰면 셋잇단이 너무 많았다 */
export let DIV12_FROM = 53;
export function setFastTps(v: number): void {
  FAST_TPS = v;
}

export function pguConfig(pgu: number): { base: Exclude<AutoDifficulty, 'full'>; pick: PickConfig; maxSpin: number; pseudo: number } {
  const g = Math.max(1, Math.min(60, Math.round(pgu)));
  let i = 0;
  while (i < PGU_ANCHORS.length - 2 && PGU_ANCHORS[i + 1][0] <= g) i++;
  const [p0, n0, m0, s0] = PGU_ANCHORS[i];
  const [p1, n1, m1, s1] = PGU_ANCHORS[i + 1];
  const t = p1 > p0 ? Math.max(0, Math.min(1, (g - p0) / (p1 - p0))) : 0;
  const lerp = (a: number, b: number) => a + (b - a) * t;
  const base = g <= 8 ? 'easy' : g <= 17 ? 'normal' : g <= 27 ? 'hard' : g <= 37 ? 'expert' : 'master';
  return {
    base,
    pick: { npb: 1, tps: lerp(n0, n1), div: g >= DIV12_FROM ? 12 : g >= 21 ? 8 : g >= 8 ? 4 : 2, triplets: g >= 10, ...(g < 28 ? { tripletRate: 0.02 } : {}), minGapSec: lerp(m0, m1), fillMin: fillMinOf(g), looseAt: g >= 21, ...(g >= 21 ? { streamAt: streamAtOf(g) } : {}) },
    maxSpin: Math.round(lerp(s0, s1)),
    pseudo: pseudoOf(g),
  };
}

/** 연타 구간 문턱 (반 마디 세기 순위): G1 0.85 → G20 0.75, U1 0.75 → U20 0.6 — 높은 단계일수록 넓게 (넓히면 곡 내내 같은 연타) */
function streamAtOf(g: number): number {
  return g <= 40 ? 0.85 - ((g - 21) / 19) * 0.1 : 0.75 - ((g - 41) / 19) * 0.15;
}

/**
 * 의사동타 비율: 사람 맵 29개의 30° 모양 타일 — 초당 8타일 이하 맵은 0~5%, 8~13타일 10~20%, U맵(20타일 넘게) 16~39%.
 * P는 없음, G1 4% → G20 12%, U1 14% → U20 28%. 초당 타일 목표는 의사동타를 넣은 뒤 기준이라 고를 소리는 그만큼 적게.
 */
function pseudoOf(g: number): number {
  // 사람 맵(TUF 무지개 테두리 137개)의 45ms 안 간격 비율: P11-15 4% · P16-20 28% · G 34~52% · U1-8 49~55% · U9-16 70~73%
  // (의사동타 한 쌍 = 45ms 안 간격 하나 → 칠 소리 중 이 비율만큼 쌍으로)
  if (g <= 15) return 0;
  if (g <= 20) return 0.05 + ((g - 16) / 4) * 0.15;
  if (g <= 40) return 0.25 + ((g - 21) / 19) * 0.15;
  if (g <= 48) return 0.45 + ((g - 41) / 7) * 0.1;
  return Math.min(0.7, 0.55 + ((g - 48) / 8) * 0.15);
}


function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return Infinity;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}

/** 박 위치가 minBeats보다 가까운 후보끼리는 세기가 큰 쪽만 남긴다. */
function suppressClose<T extends { b: number; s: number }>(xs: T[], minBeats: number): T[] {
  const byStrength = [...xs].sort((a, b) => b.s - a.s);
  const kept: T[] = [];
  for (const x of byStrength) if (!kept.some((k) => Math.abs(k.b - x.b) < minBeats - EPS)) kept.push(x);
  return kept.sort((a, b) => a.b - b.b);
}

/** 곡 시각 t 근처(±30ms)의 onset 최댓값. */
export function onsetStrength(o: Float32Array, t: number): number {
  const c = Math.round((t - FRAME_LAG) / HOP);
  let m = 0;
  for (let f = c - 3; f <= c + 3; f++) if (f >= 0 && f < o.length && o[f] > m) m = o[f];
  return m;
}

/** 박 간격 목록 → 겹치지 않는 경로 (+ Twirl 위치). 꺾일 때마다 두 방향을 앞으로 몇 칸 시뮬레이션해 더 오래 비어 있는 쪽을 고른다. */
export function layoutBeats(intervals: number[], startDir: Dir = 'CW', lookahead = 12, goal?: (k: number) => number): { path: number[]; twirls: number[] } {
  const path: number[] = [];
  const twirls: number[] = [];
  const xs: number[] = [0];
  const ys: number[] = [0];
  const cell = TILE_LEN;
  const grid = new Map<string, number[]>();
  const addPt = (i: number) => {
    const k = `${Math.floor(xs[i] / cell)},${Math.floor(ys[i] / cell)}`;
    const a = grid.get(k);
    if (a) a.push(i);
    else grid.set(k, [i]);
  };
  addPt(0);
  const LIMIT = TILE_LEN * 0.75;
  /** 기존 점(최근 2개 제외)과 LIMIT 안으로 가까워지는지. */
  const blocked = (x: number, y: number, upto: number): boolean => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (i >= upto) continue;
          if (Math.hypot(xs[i] - x, ys[i] - y) < LIMIT) return true;
        }
    return false;
  };
  const step = (heading: number, first: boolean, b: number, d: Dir) =>
    normDeg(d === 'CW' ? (first ? 180 : heading + 180) - b * 180 : (first ? 180 : heading + 180) + b * 180);
  /** 선택 후 앞으로 몇 칸이나 막히지 않고 갈 수 있는지 (같은 방향 유지 가정, 막히면 반대 방향도 시도). */
  const freeRun = (k: number, angle: number, d: Dir): number => {
    let x = xs[xs.length - 1];
    let y = ys[ys.length - 1];
    let h = angle;
    let dd = d;
    const sim: [number, number][] = [];
    const clash = (px: number, py: number, upto: number) =>
      blocked(px, py, upto) || sim.slice(0, -2).some(([sx, sy]) => Math.hypot(sx - px, sy - py) < LIMIT);
    for (let j = 0; j <= lookahead && k + j < intervals.length; j++) {
      if (j > 0) {
        const b = intervals[k + j];
        let a = step(h, false, b, dd);
        const nx = x + TILE_LEN * Math.cos(degToRad(a));
        const ny = y + TILE_LEN * Math.sin(degToRad(a));
        if (clash(nx, ny, xs.length - 1) && Math.abs(b - 1) > 1e-9) {
          const alt = step(h, false, b, flipDir(dd));
          const ax = x + TILE_LEN * Math.cos(degToRad(alt));
          const ay = y + TILE_LEN * Math.sin(degToRad(alt));
          if (!clash(ax, ay, xs.length - 1)) {
            a = alt;
            dd = flipDir(dd);
          }
        }
        h = a;
      }
      x += TILE_LEN * Math.cos(degToRad(h));
      y += TILE_LEN * Math.sin(degToRad(h));
      if (clash(x, y, xs.length - 1)) return j;
      sim.push([x, y]);
    }
    return lookahead + 1;
  };

  let dir = startDir;
  let heading = 0;
  intervals.forEach((b, k) => {
    const keep = step(heading, k === 0, b, dir);
    let angle = keep;
    if (Math.abs(b - 1) > 1e-9) {
      const runKeep = freeRun(k, keep, dir);
      const altDir = flipDir(dir);
      const alt = step(heading, k === 0, b, altDir);
      if (runKeep <= lookahead) {
        if (freeRun(k, alt, altDir) > runKeep) {
          twirls.push(k);
          dir = altDir;
          angle = alt;
        }
      } else if (goal && k > 0) {
        // 둘 다 비어 있으면 큰 방향 쪽으로 (planPath goal과 같은 규칙)
        const dv = (a: number) => GOAL_W * (1 - Math.cos(degToRad(a - goal(k))));
        if (dv(keep) - dv(alt) > TWIRL_C && freeRun(k, alt, altDir) > lookahead) {
          twirls.push(k);
          dir = altDir;
          angle = alt;
        }
      }
    }
    path.push(angle);
    heading = angle;
    const i = xs.length - 1;
    xs.push(xs[i] + TILE_LEN * Math.cos(degToRad(angle)));
    ys.push(ys[i] + TILE_LEN * Math.sin(degToRad(angle)));
    addPt(xs.length - 1);
  });
  return { path, twirls };
}

/** 경로가 자기와 겹치는 쌍 수 (i와 j가 3칸 이상 떨어졌는데 0.6타일보다 가까움). */
export function countOverlaps(path: number[], same?: (i: number, j: number) => boolean): number {
  const xs = [0];
  const ys = [0];
  for (const a of path) {
    xs.push(xs[xs.length - 1] + TILE_LEN * Math.cos(degToRad(a)));
    ys.push(ys[ys.length - 1] + TILE_LEN * Math.sin(degToRad(a)));
  }
  const grid = new Map<string, number[]>();
  let bad = 0;
  const lim = TILE_LEN * 0.6;
  for (let i = 0; i < xs.length; i++) {
    const cx = Math.floor(xs[i] / TILE_LEN);
    const cy = Math.floor(ys[i] / TILE_LEN);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (i - j >= 3 && Math.hypot(xs[i] - xs[j], ys[i] - ys[j]) < lim && !same?.(i, j)) bad++;
    const k = `${cx},${cy}`;
    const a = grid.get(k);
    if (a) a.push(i);
    else grid.set(k, [i]);
  }
  return bad;
}

/** 겹침 수 — 동타 묶음(이어진 미드스핀과 그 앞뒤 타일)끼리는 빼고. midspins = 미드스핀 타일 번호 */
export function overlapsBesidesMultiHits(path: number[], midspins: number[]): number {
  const ms = [...midspins].sort((a, b) => a - b);
  const chains: [number, number][] = [];
  for (const m of ms) {
    const c = chains[chains.length - 1];
    if (c && m === c[1]) c[1] = m + 1;
    else chains.push([m - 2, m + 1]); // 동타 가시는 두 칸 앞 타일 쪽으로 접힌다
  }
  return countOverlaps(path, (i, j) => chains.some(([a, b]) => i >= a && i <= b && j >= a && j <= b));
}

/**
 * 고른 길의 긴 곧은 줄(같은 배율·180°가 COMB_MIN타일 넘게)을 빗(ㄹ) 모양으로 접는다: 약 8타일마다 두 타일을 절반 속도로
 * (90° + 90° = 되돌아오기). 접는 쪽(그 자리 트윌 여부)은 겹침이 적은 쪽, 겹침이 늘면 그 접기는 하지 않는다.
 * 사람 G·U맵(BIKE G19)의 연타 모양 — 예전 길은 수백 타일 일직선이 남았다(사용자 '일자').
 */
/** 빗 한 줄 = 16타일 안에서 가장 긴 박 단위(½·1·2·4박)마다 접는다 — 접을 때마다 속도 아이콘이 둘이라 너무 자주 접지 않게 */
export function combPeriod(g: number): number {
  let P = 0.5;
  for (const c of [0.5, 1, 2, 4]) if (g > 0 && c / g <= 16 + 1e-9) P = c;
  return P;
}

export function combFold(st: StyledPlan, hits: number[]): StyledPlan {
  const n = st.turns.length;
  const turns = [...st.turns];
  const mults = [...st.mults];
  const tw = new Set(st.twirls);
  const mids = new Set(st.midspins);
  const spikes = () => turns.flatMap((t, i) => (t < 0.2 ? [i] : []));
  // 길이 turns·twirls로 다시 그려지는 계획만 (아니면 손대지 않음)
  const same = layoutFixed(turns, [...tw], st.dir);
  if (same.some((a, i) => Math.abs(a - st.path[i]) > 1e-6 && !mids.has(i))) {
    return st;
  }
  const straight = (q: number) => q < n && Math.abs(turns[q] - 1) < 1e-9 && st.pauses[q] === 0 && !st.holds[q];
  let folds = 0;
  const before0 = overlapsBesidesMultiHits(st.path, spikes());
  for (let k = 0; k < n; ) {
    if (!straight(k)) {
      k++;
      continue;
    }
    let e = k;
    while (straight(e)) e++;
    if (e - k >= COMB_MIN) {
      const snap = { turns: turns.slice(k, e), mults: mults.slice(k, e), tw: new Set(tw), folds };
      const g = (hits[k] ?? 0) - (hits[k - 1] ?? 0);
      const P = combPeriod(g);
      // 접을 자리 (경계 바로 앞 두 타일, 앞 접기와 4타일 넘게 떨어짐)
      const spots: number[] = [];
      let last = k;
      for (let f = k + 4; f + 3 < e; f++) {
        const b2 = hits[f + 1] ?? 0;
        if (g <= 0 || Math.abs(b2 / P - Math.round(b2 / P)) > g / (4 * P) || f - last < 4) continue;
        spots.push(f);
        last = f + 2;
        f += 3;
      }
      // 두 번씩 짝지어 접는다: 한 번만 접으면 그 뒤 곡 전체가 거꾸로 가 뒤쪽 길과 부딪혔다.
      // 접으면 긴 줄이 빗으로 줄어 그 뒤 길 전체가 옮겨지므로, 접는 방식 몇 가지(짝마다 트윌 위치 4가지 · 앞 절반만)를
      // 곡 전체 겹침으로 비교해 가장 적은 것 — 겹침이 허용치(곡 타일 0.3%)를 넘으면 이 줄은 접지 않는다.
      const flipTw = (f: number) => (tw.has(f) ? tw.delete(f) : tw.add(f));
      const restore = () => {
        for (let q = k; q < e; q++) {
          turns[q] = snap.turns[q - k];
          mults[q] = snap.mults[q - k];
        }
        tw.clear();
        for (const x of snap.tw) tw.add(x);
      };
      const apply = (c: number, from: number, upto: number) => {
        restore();
        let made = 0;
        for (let i = from; i + 1 < Math.min(upto, spots.length); i += 2) {
          for (const f of [spots[i], spots[i + 1]]) {
            turns[f] = turns[f + 1] = 0.5;
            mults[f] /= 2;
            mults[f + 1] /= 2;
          }
          if (c & 1) flipTw(spots[i]);
          if (c & 2) flipTw(spots[i + 1]);
          made += 2;
        }
        return made;
      };
      const limit = before0 + Math.max(4, Math.floor(n * 0.003));
      let bestCfg: [number, number, number] | null = null;
      let bestOv = Infinity;
      const L = spots.length;
      const half = 2 * Math.floor(L / 4);
      const q = 2 * Math.floor(L / 8);
      // 전부 · 앞 절반 · 뒤 절반 · 가운데 — 같은 겹침이면 많이 접는 쪽(앞에 둔 것)
      for (const [a, b] of [[0, L], [0, half], [half, L], [q, L - q]] as [number, number][])
        for (let c = 0; c < 4; c++) {
          if (!apply(c, a, b)) continue;
          const ov = overlapsBesidesMultiHits(layoutFixed(turns, [...tw], st.dir), spikes());
          if (ov > limit) continue;
          // 남은 가장 긴 곧은 줄 (20타일 ≈ 겹침 1)
          let run = 0;
          let longest = 0;
          for (let q2 = k; q2 < e; q2++) {
            run = Math.abs(turns[q2] - 1) < 1e-9 ? run + 1 : 0;
            longest = Math.max(longest, run);
          }
          const sc = ov + longest / 20;
          if (sc < bestOv) {
            bestOv = sc;
            bestCfg = [c, a, b];
          }
        }
      if (bestCfg) {
        folds += apply(bestCfg[0], bestCfg[1], bestCfg[2]);
      } else restore();
    }
    k = e;
  }
  if (!folds) return st;
  const twirls = [...tw].sort((a, b) => a - b);
  const path = layoutFixed(turns, twirls, st.dir);
  const after = overlapsBesidesMultiHits(path, spikes());
  // 둘레만 보고 접어서 멀리 있는 길과 겹친 경우: 곡 전체로 봐서 많이 늘었으면 접기를 하지 않는다
  if (after > before0 + Math.max(4, Math.floor(n * 0.003))) return st;
  return { ...st, turns, mults, twirls, path, overlaps: after };
}

/** 정해진 회전 박·Twirl 위치로 경로 계산. */
export function layoutFixed(turns: number[], twirls: number[], startDir: Dir): number[] {
  const tw = new Set(twirls);
  const path: number[] = [];
  let dir = startDir;
  let heading = 0;
  turns.forEach((t, k) => {
    if (tw.has(k)) dir = flipDir(dir);
    const start = k === 0 ? 180 : heading + 180;
    const a = normDeg(dir === 'CW' ? start - t * 180 : start + t * 180);
    path.push(a);
    heading = a;
  });
  return path;
}

/*
 * 동타를 원작 맵처럼 '짧은 가시 타일'로: 원작 맵 8개를 세어 보니 동타(다음 타일까지 40ms 미만)는 대부분
 * 15°~30° 짧은 회전 타일이고 미드스핀은 몇 %뿐이다 (ofnr 677/9060, Phantigma 215/3377, CAT ROTATION 3/1136).
 * 길은 0° → 150° → 0°처럼 한 번 가시가 튀어나왔다 이어지고, 다음 타일이 남은 시간을 돈다 — 방향은 미드스핀과 같게 뒤집힌다.
 * planPath의 extra.spike: 동타 타일(간격 0)을 그 회전 박으로 그리고, 이어지는 보통 타일에서 그만큼 뺀다 (박 시각은 그대로).
 */

/** 동타 묶음 중 2~4동타(이어진 간격 0이 3개 이하)만 가시로 — 더 긴 묶음은 가시가 부채꼴로 퍼져 뒤 길과 겹쳐 미드스핀으로 둔다 */
export function spikeSet(zero: ReadonlySet<number>, maxRun = 3): Set<number> {
  const out = new Set<number>();
  const ks = [...zero].sort((a, b) => a - b);
  for (let i = 0; i < ks.length; ) {
    let j = i;
    while (j + 1 < ks.length && ks[j + 1] === ks[j] + 1) j++;
    if (j - i + 1 <= maxRun) for (let q = i; q <= j; q++) out.add(ks[q]);
    i = j + 1;
  }
  return out;
}

/** 동타 가시 타일의 회전 박: 원작처럼 30°·15°, 이 BPM에서 22ms를 넘으면 더 작게 (최소 5°). */
export function spikeTurn(bpm: number): (mult: number) => number {
  return (m) => {
    for (const s of [1 / 6, 1 / 12, 1 / 18]) if ((s * 60) / (bpm * m) <= 0.022) return s;
    return 1 / 36;
  };
}

/** 원작 맵에서 많이 쓰는 회전 각(박, 180° = 1): 180·90·120·240·150·210·45·60·135·270·30·360 — 박자마다 이런 각이 나오게 속도를 맞춘다 */
const NICE_TURNS = [1, 0.5, 2 / 3, 4 / 3, 5 / 6, 7 / 6, 0.25, 1 / 3, 0.75, 1.5, 1 / 6, 2];
/** 많이 쓰는 각이 아니면 비용 (원작 맵 박 단위별 회전 각 분포 — 1/5·1/9·1/10 = 150°, 1/7 = 210°, 1/3·1/6·1/12 = 120°·60° 등) */
export function oddAngleCost(t: number): number {
  return NICE_TURNS.some((x) => Math.abs(x - t) < 0.004) ? 0 : 1.2;
}

/** 셋잇단이 아닌 연음(5·7·9·10)이 있으면 원작처럼 150°·210°가 되는 배율도 후보로 */
export function tupletMults(gaps: number[]): number[] {
  const out = new Set<number>();
  for (const g of gaps) {
    if (!(g > 0)) continue;
    for (const d of [5, 7, 9, 10]) {
      const k = g * d;
      if (Math.abs(k - Math.round(k)) > 1e-6 || Math.round(k) % d === 0) continue;
      if ([2, 3, 4].some((q) => Math.abs(g * q - Math.round(g * q)) < 1e-6)) continue;
      out.add(Math.round(((d === 7 ? 7 / 6 : 5 / 6) * d) * 1000) / 1000);
      break;
    }
  }
  return [...out];
}

// ───────────────────────── 원작 맵처럼 꾸미기 ─────────────────────────
// 사용자가 준 원작 맵(ofnr·QuomodocunquizE·Phantigma·Cardboard)을 세어 보니: 트윌 100타일당 17~32개(겹침 피하기만이 아니라
// 구간마다 방향을 바꿔 모양을 만든다), 곧은 길 18~32%, 미드스핀(동타) 100타일당 2~3개, 빠른 구간은 속도 변경으로 길을 편다.
// 자동 생성은 읽기 쉬워야 하므로 그보다 적게, 난이도에 따라.

/** 꾸미기 수준 (0 쉬움 … 5 원곡 그대로) */
export const STYLE_LEVEL: Record<AutoDifficulty, number> = { easy: 0, normal: 1, hard: 2, expert: 3, master: 4, full: 5 };
/** 100타일당 더 넣을 꾸밈 트윌 수 (겹침 피하기 트윌과 별개, 합쳐 30개까지) · 동타(미드스핀) 수 */
const TWIRL_RATE = [1, 2, 4, 6, 8, 10];
const MIDSPIN_RATE = [0, 0, 1, 1.5, 2, 2.5];
/** 동타 한 번에 치는 수: 소리가 셀수록 많이 (사용자 요청 2·3·4·6·8·10·12·16), 난이도별 최대 */
export const MULTI_HITS = [2, 3, 4, 6, 8, 10, 12, 16];
const MULTI_MAX = [0, 0, 3, 6, 10, 16];
/** 센 정도(0~1) → 동타 수 */
export function multiHitCount(strength: number, level: number): number {
  const list = MULTI_HITS.filter((n) => n <= MULTI_MAX[level]);
  if (!list.length) return 2;
  const r = Math.max(0, Math.min(1, strength));
  return list[Math.min(list.length - 1, Math.floor(r * list.length))];
}

export interface StyledPlan extends PathPlan {
  /** 타일별: 누르고 있다가 다음 타일에서 떼는 홀드 */
  holds: boolean[];
  /** 미드스핀(동타) 타일 번호 */
  midspins: number[];
  path: number[];
  /** 겹침 수 (동타 묶음 안은 빼고) */
  overlaps?: number;
}

/**
 * 원작 맵처럼 꾸며 길을 배치한다 (간격 = 원래 박):
 * 1) 동타: 가장 센 강박(크래시 같은 소리) 뒤가 꺾이는 자리에 미드스핀 — 같은 순간 두 번 치기. 어려움 이상.
 * 2) 트윌: 구간(8·16박) 첫 타격·같은 꺾임이 길게 이어지는 소용돌이 가운데를 '트윌하고 싶은 자리'로 배치기에 알려 준다
 *    (겹침을 피할 수 있을 때만 그쪽을 고른다 — 나중에 트윌을 끼우면 뒤 길이 통째로 바뀌어 겹쳤다).
 * 3) 반박보다 촘촘하면 구간별 속도 변경으로 길을 편다.
 * 꾸민 길이 꾸미지 않은 길보다 더 겹치면 동타부터 빼고 다시.
 * hitBeats[i] = i+1번 타일을 치는 박, accents[i] = 그 소리 세기 (없으면 박 위치로).
 */
/**
 * 레벨 기준 속도 배율 (0.5·1·2배): 레벨 시작 BPM 자체를 바꾸는 것이라 토끼·달팽이 아이콘이 생기지 않는다.
 * 빠른 곡의 1박만 있는 채보는 0.5배(1박 = 90°)로, 16분이 많은 채보는 2배(16분 = 90°)로 — 곧은 줄이 40% 안팎, 45°보다
 * 뾰족한 타일·360° 머리핀이 적은 쪽. (예전: 늘 1배라 쉬운 난이도는 93%가 곧은 줄, 어려운 난이도는 16분마다 속도 변경)
 */
export function chooseBaseMult(gaps: number[], bpm: number, maxBpm: number): number {
  const gs = gaps.filter((g) => g > 1e-9);
  if (!gs.length) return 1;
  let best = 1;
  let bestS = Infinity;
  for (const b of [1, 0.5, 2]) {
    if (bpm * b > maxBpm + 1e-6 || bpm * b < 60) continue;
    let straight = 0;
    let sharp = 0;
    let over = 0;
    let stair = 0;
    for (let i = 0; i < gs.length; i++) {
      const g = gs[i];
      const x = g * b;
      // 90° 타일이 잇따르면 매 타일 트윌(계단)이 필요하다
      if (i > 0 && Math.abs(x - 0.5) < 1e-9 && Math.abs(gs[i - 1] * b - 0.5) < 1e-9) stair++;
      if (Math.abs(x - 1) < 1e-9) straight++;
      if (x < 0.5 - 1e-9) sharp++;
      // 2박(360°)은 지나온 길로 되돌아가는 머리핀
      if (x > 1.75 + 1e-9) over++;
    }
    const n = gs.length;
    const sc = Math.abs(straight / n - 0.4) + (2 * sharp) / n + (8 * over) / n + stair / n + (b !== 1 ? 0.05 : 0);
    if (sc < bestS - 1e-9) {
      bestS = sc;
      best = b;
    }
  }
  return best;
}

export function planStyled(gapsIn: number[], hitBeats: number[], accents: number[] | null, level: number, holdsIn?: boolean[], bpm = 120, maxBpm = 250, secMult?: (beat: number) => number): StyledPlan {
  // (원곡 그대로(꾸미기 5)는 예전처럼 1배에서 시작해 빠른 구간만 속도를 올린다)
  const base = secMult || !BASE_ON || level >= 5 ? 1 : chooseBaseMult(gapsIn, bpm, maxBpm);
  if (base === 1) return planStyledBase(gapsIn, hitBeats, accents, level, holdsIn, bpm, maxBpm, secMult);
  const st = planStyledBase(
    gapsIn.map((g) => g * base),
    hitBeats,
    accents,
    level,
    holdsIn,
    bpm * base,
    maxBpm,
    secMult,
    // 기준 2배면 0.5배(= 곡 템포)로 돌아갈 수 있어야 1.5박 쉼이 머리핀·제자리 공전이 되지 않는다
    base > 1 ? [1 / base] : [],
  );
  return { ...st, mults: st.mults.map((m) => m * base) };
}

function planStyledBase(gapsIn: number[], hitBeats: number[], accents: number[] | null, level: number, holdsIn: boolean[] | undefined, bpm: number, maxBpm: number, secMult?: (beat: number) => number, slowMults: number[] = []): StyledPlan {
  // 반박이 많은 채보(#160 이후 보통·어려움): 구간별 배율(곧은 줄·직각이 섞임)과 예전 방식(구간 배율 1.5·0.75) 둘 다 짜 보고
  // 덜 겹치는 쪽 — 배율을 고르는 쪽은 곧은 줄이 길어 지나온 길과 부딪히는 곡이 있었다
  const halfShare = gapsIn.filter((g) => Math.abs(g - 0.5) < 1e-6).length / Math.max(1, gapsIn.length);
  // 기준 배율을 올렸으면(빠른 연타 곡) 구간별 배율 고르기로 — 느린 구간은 원래 템포로 돌아가야 1박이 머리핀이 되지 않는다
  const realFine = gapsIn.some((g) => g > 0 && g < 0.5 - 1e-9) || slowMults.length > 0;
  if (!realFine && halfShare > 0.3) {
    const a = planStyledImpl(gapsIn, hitBeats, accents, level, holdsIn, bpm, maxBpm, secMult, true, slowMults);
    const b = planStyledImpl(gapsIn, hitBeats, accents, level, holdsIn, bpm, maxBpm, secMult, false, slowMults);
    const ov = (p: StyledPlan) => p.overlaps ?? countOverlaps(p.path);
    // 겹침이 비슷하면 곧은 줄 비율이 사람 맵(약 40%)에 가까운 쪽 — 배율 고르기는 반박을 모두 곧게 펴 곧은 줄만 남곤 했다
    const st = (p: StyledPlan) => {
      const t = p.turns.filter((x, k) => x > 1e-9 && !p.midspins.includes(k));
      return t.filter((x) => Math.abs(x - 1) < 1e-9 || Math.abs(x - 2) < 1e-9).length / Math.max(1, t.length);
    };
    const sc = (p: StyledPlan) => ov(p) + Math.abs(st(p) - 0.4) * DUAL_W;
    return sc(a) <= sc(b) ? a : b;
  }
  const main = planStyledImpl(gapsIn, hitBeats, accents, level, holdsIn, bpm, maxBpm, secMult, realFine, slowMults);
  // 그래도 많이 겹치면 다른 방식(구간별 배율 고르기 켬/끔)도 짜 보고 덜 겹치는 쪽
  const ovMain = main.overlaps ?? countOverlaps(main.path);
  if (ovMain > Math.max(10, gapsIn.length * 0.02)) {
    const alt = planStyledImpl(gapsIn, hitBeats, accents, level, holdsIn, bpm, maxBpm, secMult, !realFine, slowMults);
    // (트윌이 훨씬 많아지면 쓰지 않는다 — 135°·270°로 매 타일 트윌하는 길이 나왔다)
    if ((alt.overlaps ?? countOverlaps(alt.path)) < ovMain * 0.7 && alt.twirls.length <= main.twirls.length * 1.5) return alt;
  }
  return main;
}

function planStyledImpl(gapsIn: number[], hitBeats: number[], accents: number[] | null, level: number, holdsIn: boolean[] | undefined, bpm: number, maxBpm: number, secMult: ((beat: number) => number) | undefined, fineIn: boolean, slowMults: number[] = []): StyledPlan {
  const acc0 = accents ?? hitBeats.map((b) => (Math.abs(b / 16 - Math.round(b / 16)) < 1e-6 ? 1 : Math.abs(b / 4 - Math.round(b / 4)) < 1e-6 ? 0.5 : 0.1));
  const onGrid = (b: number, unit: number) => Math.abs(b / unit - Math.round(b / unit)) < 1e-6;
  const straight = (t: number) => Math.abs(t - 1) < 1e-9 || Math.abs(t - 2) < 1e-9;
  const ms = [...SPEED_MULTS, ...tupletMults(gapsIn)].filter((m) => m <= 2 || bpm * m <= maxBpm + 1e-6).concat(slowMults);
  // fineIn: 구간별 배율을 고른다 (반박이 많을 때도 — 1배로 두면 반박마다 90°로 꺾여 길이 격자처럼 엉켰다)
  const fine = fineIn;

  const build = (withMid: boolean, withBias: boolean): StyledPlan => {
    const gaps = gapsIn.slice();
    const holds = holdsIn ? holdsIn.slice() : gaps.map(() => false);
    const hb = hitBeats.slice();
    const acc = acc0.slice();
    const zero = new Set<number>();
    /** 동타 묶음 (타일 번호 범위) — 미드스핀이 이어지면 두 자리를 오가며 겹쳐 놓이는 게 원작 모양이라 겹침으로 세지 않는다 */
    const chains: [number, number][] = [];
    // 1) 동타 자리: 반 마디 위의 센 소리, 앞뒤 간격이 반박 이상이고 뒤가 꺾이는 곳 (곧게 가면 지나온 길로 되돌아간다)
    const wantMid = withMid ? Math.floor((MIDSPIN_RATE[level] * gaps.length) / 100) : 0;
    if (wantMid > 0) {
      const sorted = acc.slice().sort((x, y) => x - y);
      const strong = sorted[Math.floor(sorted.length * 0.9)] ?? Infinity;
      const cand: number[] = [];
      for (let m = 8; m < gaps.length - 4; m++) {
        if (!onGrid(hb[m - 1], 2) || acc[m - 1] < strong) continue;
        if (gaps[m - 1] < 0.5 - 1e-9 || gaps[m] < 0.5 - 1e-9 || gaps[m] > 2 + 1e-9 || straight(gaps[m]) || holds[m] || holds[m - 1]) continue;
        cand.push(m);
      }
      cand.sort((x, y) => acc[y - 1] - acc[x - 1]);
      const chosen: number[] = [];
      for (const m of cand) {
        if (chosen.length >= wantMid) break;
        if (chosen.some((c) => Math.abs(c - m) < 16)) continue;
        chosen.push(m);
      }
      // 동타 수: 고른 자리 중 상대 세기 (가장 센 소리 = 가장 많이)
      const accMax = Math.max(...chosen.map((m) => acc[m - 1]), strong);
      for (const m of chosen.sort((x, y) => y - x)) {
        const r = accMax > strong ? (acc[m - 1] - strong) / (accMax - strong) : 0;
        const k = multiHitCount(r, level) - 1; // 같은 순간 추가 타격 수 = 미드스핀 수
        gaps.splice(m, 0, ...new Array(k).fill(0));
        holds.splice(m, 0, ...new Array(k).fill(false));
        hb.splice(m, 0, ...new Array(k).fill(hb[m - 1]));
        acc.splice(m, 0, ...new Array(k).fill(0));
        for (const c of chains) if (c[0] > m) (c[0] += k), (c[1] += k);
        chains.push([m - 2, m + k]); // 동타 가시는 두 칸 앞 타일 쪽으로 접힌다 (원작 모양)
      }
      gaps.forEach((g, k) => {
        if (g === 0) zero.add(k);
      });
    }
    // 2) 트윌하고 싶은 자리
    const bias = new Set<number>();
    if (withBias) {
      const want = Math.floor((TWIRL_RATE[level] * gaps.length) / 100);
      const phrase = level >= 2 ? 8 : 16;
      const cands: { k: number; score: number }[] = [];
      for (let k = 4; k < gaps.length - 2; k++) {
        if (zero.has(k) || zero.has(k - 1) || gaps[k] === 0 || straight(gaps[k])) continue;
        let score = 0;
        if (onGrid(hb[k - 1], phrase)) score = 2 + acc[k - 1];
        let run = 1;
        while (k - run >= 0 && Math.abs(gaps[k - run] - gaps[k]) < 1e-9) run++;
        if (run >= 6) score = Math.max(score, 1 + run / 10);
        if (score > 0) cands.push({ k, score });
      }
      cands.sort((x, y) => y.score - x.score);
      for (const { k } of cands) {
        if (bias.size >= want) break;
        let near = false;
        for (const t of bias) if (Math.abs(t - k) < 3) near = true;
        if (!near) bias.add(k);
      }
    }
    const nextNonZero = (k: number) => {
      for (let j = k; j < gaps.length; j++) if (gaps[j] > 0) return gaps[j];
      return 1;
    };
    // 구간 배율 (secMult): 촘촘하지 않은 곡에서 박 = 180°(곧은 길)만 이어지지 않게 — 드랍·벌스는 1.5배(1박 270°·반박 135°)
    const fixed = fine ? chooseMults(gaps.map((g, k) => (g > 0 ? g : nextNonZero(k))), level >= 5 ? 12 : SPEED_CHANGE_COST, ms, level >= 5 ? 8 : 200, level >= 5 ? 0 : STAIR_COST, level >= 5 ? 5 : HAIRPIN_COST, level < 5) : gaps.map((g, k) => {
          // 구간 배율로 2바퀴(360°)를 넘으면 일시 공전(Pause)이 생긴다 — 사람 맵엔 거의 없어 그 타일만 1배로
          const sm = secMult?.(hb[k]) ?? 1;
          return g * sm > 2 + 1e-9 && g <= 2 + 1e-9 ? 1 : sm;
        });
    const coarseMs = [...new Set(fixed)];
    // 마법진: 같은 간격이 이어지는 곳을 정다각형으로 한두 바퀴 돌린다 (원작 맵의 세모·네모·육각 모양) — 그 묶음 안은 겹쳐도 된다
    const loopRanges = withBias ? magicLoops(gaps, fixed, hb, zero, level) : [];
    const loops = new Set<number>();
    for (const [a, b] of loopRanges) for (let k = a; k <= b; k++) loops.add(k);
    for (const [a, b] of loopRanges) chains.push([a - 2, b + 3]);
    const same = (i: number, j: number) => chains.some(([a, b]) => i >= a && i <= b && j >= a && j <= b);
    const spikes = spikeSet(zero);
    // 큰 방향: 오른쪽(0°)으로 흘러가되 8마디마다 조금씩 비스듬히 (사람 맵처럼 강줄기 모양)
    const goal = (k: number) => STYLE_SWAY[Math.floor(Math.max(0, hb[Math.min(k, hb.length - 1)] ?? 0) / 32) % STYLE_SWAY.length];
    const extra = { twirlBias: bias, zero, holds: new Set(holds.flatMap((h, k) => (h ? [k] : []))), spike: spikeTurn(bpm), spikes, goal, goalWeight: GOAL_W, loops };
    // 앞보기 길이 × 시작 방향 여러 가지 중 가장 덜 겹치는 것
    // 겹침이 가장 적고, 같으면 속도 변경이 적은 것 (속도 아이콘이 많으면 읽기 어렵다)
    let best: { p: PathPlan; path: number[]; score: number } | null = null;
    for (const la of [12, 24, 40]) {
      for (const d of ['CW', 'CCW'] as Dir[]) {
        const p = planPath(gaps, d, la, fixed, fine ? ms : coarseMs, extra);
        const path = layoutFixed(p.turns, p.twirls, p.dir);
        let changes = 0;
        for (let k = 1; k < p.mults.length; k++) if (p.mults[k] !== p.mults[k - 1]) changes++;
        const score = countOverlaps(path, same) * 1000 + changes;
        if (!best || score < best.score) best = { p, path, score };
      }
      if (best && best.score < 1000 && !fine) break;
    }
    // 미드스핀 이벤트는 가시로 그리지 않은 긴 동타 묶음만
    return { ...best!.p, holds, midspins: [...zero].filter((k) => !spikes.has(k)).sort((x, y) => x - y), path: best!.path, overlaps: Math.floor(best!.score / 1000) };
  };
  const plain = build(false, false);
  let base = countOverlaps(plain.path);
  let fallback: StyledPlan = plain;
  // 반박보다 촘촘하지 않으면 예전 배치기(겹칠 때만 트윌)도 후보 — 꾸민 길이 이것보다 더 겹치면 쓰지 않는다
  if (!fine) {
    const hl = holdsIn ?? gapsIn.map(() => false);
    const turnsF = gapsIn.map((g, k) => (hl[k] && g > 1.5 + 1e-9 && g <= 3 + 1e-9 ? g - 1 : g));
    const lay = layoutBest(turnsF, (k) => STYLE_SWAY[Math.floor(Math.max(0, hitBeats[Math.min(k, hitBeats.length - 1)] ?? 0) / 32) % STYLE_SWAY.length]);
    const b = countOverlaps(lay.path);
    if (b < base) {
      base = b;
      fallback = { turns: turnsF, pauses: gapsIn.map((g, k) => g - turnsF[k]), mults: gapsIn.map(() => 1), twirls: lay.twirls, dir: lay.dir, holds: hl.slice(), midspins: [], path: lay.path };
    }
  }
  const changes = (p: PathPlan) => p.mults.reduce((a, x, k) => a + (k && x !== p.mults[k - 1] ? 1 : 0), 0);
  const plainCh = changes(fallback);
  for (const [m, t] of [
    [true, true],
    [false, true],
  ] as const) {
    if (level === 0 && m) continue;
    const st = build(m, t);
    // 겹침이 늘거나 속도 변경이 크게 늘면(아이콘이 많아 읽기 어렵다) 쓰지 않는다
    // (꾸민 길은 큰 방향을 따라 흐르므로 겹침이 아주 조금 늘어도 그쪽 — 예전 배치기는 제멋대로 돌아다니며 뭉쳤다)
    if ((st.overlaps ?? countOverlaps(st.path)) <= base + Math.max(3, Math.ceil(gapsIn.length * 0.005)) && changes(st) <= plainCh + Math.max(2, Math.ceil(plainCh * 0.1))) return st;
  }
  // 속도 변경 조건 때문에 못 쓴 경우에도, 꾸미지 않은 길(큰 방향 포함)이 예전 배치기만큼 덜 겹치면 그쪽
  if (fallback !== plain && (plain.overlaps ?? countOverlaps(plain.path)) <= base + Math.max(2, Math.ceil(gapsIn.length * 0.003))) return plain;
  return fallback;
}

/** 정다각형이 되는 회전(배율 적용 박): 1/3박 = 세모, 1/2 = 네모, 2/3 = 육각, 3/4 = 팔각 */
const LOOP_SIDES: [number, number][] = [
  [1 / 3, 3],
  [0.5, 4],
  [2 / 3, 6],
  [0.75, 8],
];

/**
 * 마법진 자리: 같은 간격(배율 포함)이 한 바퀴 넘게 이어지고 반 마디에서 시작하는 곳. 꾸미기 수준 2(P20·어려움) 이상,
 * 100타일에 하나 남짓·서로 8마디 넘게 떨어져서. 돌아온 자리에서 길이 이어진다.
 */
export function magicLoops(gaps: number[], mults: number[], hb: number[], zero: Set<number>, level: number): [number, number][] {
  if (level < 2 || level >= 5 || !LOOPS_ON) return [];
  const out: [number, number][] = [];
  const want = Math.max(1, Math.floor(gaps.length / 110));
  let lastBeat = -Infinity;
  for (let k = 8; k < gaps.length - 8 && out.length < want; k++) {
    if (zero.has(k) || !(gaps[k] > 0)) continue;
    const x = gaps[k] * mults[k];
    const side = LOOP_SIDES.find(([t]) => Math.abs(t - x) < 1e-6);
    if (!side) continue;
    const b0 = hb[k - 1] ?? 0;
    if (Math.abs(b0 / 2 - Math.round(b0 / 2)) > 1e-6 || b0 - lastBeat < 32) continue;
    let run = 0;
    while (k + run < gaps.length && !zero.has(k + run) && Math.abs(gaps[k + run] * mults[k + run] - x) < 1e-6 && mults[k + run] === mults[k]) run++;
    const n = side[1];
    if (run < n) continue;
    // 한 바퀴, 길게 이어지면 두 바퀴 (뒤에 최소 한 타일은 다른 간격이 와서 빠져나간다)
    const len = run >= 2 * n + 1 ? 2 * n : n;
    out.push([k, k + len - 1]);
    lastBeat = b0;
    k += len;
  }
  return out;
}

/** 꾸민 길 → 이벤트 (트윌·일시 공전·속도 변경·미드스핀·홀드) */
export function styledActions(st: StyledPlan, bpm: number): Action[] {
  const actions: Action[] = st.twirls.map((k) => ({ floor: k, type: 'Twirl' as const }));
  st.pauses.forEach((p, k) => {
    if (p > 0) actions.push({ floor: k, type: 'Pause', beats: p });
  });
  for (let k = 1; k < st.mults.length; k++) if (st.mults[k] !== st.mults[k - 1]) actions.push({ floor: k, type: 'SetSpeed', bpm: Math.round(bpm * st.mults[k] * 1000) / 1000 });
  // 2~4동타는 미드스핀 대신 짧은 가시 타일로 그려져 있다 (planPath spikes) — st.midspins는 그보다 긴 묶음만
  for (const m of st.midspins) actions.push({ floor: m, type: 'Midspin' });
  st.holds.forEach((h, k) => {
    if (h) actions.push({ floor: k, type: 'Hold', beats: 0, toNext: true });
  });
  return actions.sort((a, b) => a.floor - b.floor);
}

/** 여러 방식(앞보기 길이 × 시작 회전 방향)으로 배치해 가장 덜 겹치는 것을 고른다. */
export function layoutBest(intervals: number[], goal?: (k: number) => number): { path: number[]; twirls: number[]; dir: Dir } {
  let best: { path: number[]; twirls: number[]; dir: Dir } | null = null;
  let bestBad = Infinity;
  for (const dir of ['CW', 'CCW'] as Dir[])
    for (const la of [12, 24, 40]) {
      const lay = layoutBeats(intervals, dir, la, goal);
      const bad = countOverlaps(lay.path);
      // 겹침이 같으면 Twirl이 적은 쪽
      if (bad < bestBad || (bad === bestBad && best && lay.twirls.length < best.twirls.length)) {
        best = { ...lay, dir };
        bestBad = bad;
      }
      if (bestBad === 0 && dir === 'CW' && la === 12) return best!;
    }
  return best!;
}

/**
 * 곡 템포·첫 박: onset으로 고르고(pickTempo·scanTempo — '원곡 그대로'와 같은 방법) 회귀로 다듬는다.
 * 사람이 만든 원작 맵 26개와 대조: 예전 '보통·어려움'의 파형 자기상관(처음 90초만, 0.02 BPM 단위)은 BPM이
 * 0.3~0.4 틀리거나(3분이면 반 박 넘게 밀림) 2/3·4/3배로 잡혀 사람 맵 박자 격자에 평균 68%만 맞았고,
 * 이 방법은 95% (원곡 그대로 방식만 쓴 것은 90% — 위상이 16분 한 칸·수 ms 어긋난 곡이 있었다).
 */
export function songTempo(onsets: { t: number; s: number }[], est: { bpm: number; offset: number } | null): { bpm: number; first: number } | null {
  const strong = onsets.filter((o) => o.s >= 1.2).map((o) => o.t);
  const times = strong.length >= 16 ? strong : onsets.map((o) => o.t);
  if (times.length < 8) return est ? { bpm: est.bpm, first: est.offset } : null;
  let best = est ? pickTempo(times, est.bpm, est.offset) : null;
  const seed = scanTempo(times, 70, 240, 1)[0];
  if (seed && (!best || seed.score > gridFit(times, best.bpm).score * 1.4 + 0.02)) {
    const q = 60 / seed.bpm / 4;
    let alt: ReturnType<typeof pickTempo> | null = null;
    for (let j = 0; j < 4; j++) {
      const c = pickTempo(times, seed.bpm, seed.phase + j * q, 70, 240, [1]);
      if (!alt || c.cost < alt.cost) alt = c;
    }
    best = alt;
  }
  if (!best) return null;
  return refineTempo(onsets, best.bpm, best.first);
}

export interface SongTempo {
  bpm: number;
  /** 첫 박: 곡에서 소리가 처음 또렷이 나는 곳의 가장 가까운 박 (초, 0 이상) */
  offset: number;
  /** 박 격자 위상 (0 ≤ phase < 한 박) */
  phase: number;
  /** 0~1: 또렷한 소리가 16분 격자에 맞는 정도 */
  confidence: number;
}

/**
 * 에디터 'BPM · 첫 박 찾기': 자동 채보와 같은 방식(onset → songTempo → refineTempo)으로 BPM·박 위상을 찾고,
 * 첫 박은 소리가 처음 또렷이 나는 곳(세기 1 이상 onset)의 가장 가까운 박으로.
 * 예전 estimateTempo(소리 세기 곡선 자기상관)는 사람 맵 26곡 중 BPM을 맞힌 곡이 10곡 남짓이었다
 * (119.4 ← 159, 150.34 ← 150처럼 소수점이 어긋나 뒤로 갈수록 밀림) — 사람 박 격자 일치 평균 50% → 이 방식 88%.
 */
export function findSongTempo(samples: Float32Array, sampleRate: number): SongTempo | null {
  const onsets = detectOnsets(samples, sampleRate, { sensitivity: 0.55, minGap: 0.05 });
  const t = songTempo(onsets, estimateTempo(samples, sampleRate));
  if (!t) return null;
  const beat = 60 / t.bpm;
  const firstOn = onsets.find((o) => o.s >= 1)?.t ?? onsets[0]?.t ?? t.first;
  let k = Math.round((firstOn - t.first) / beat);
  while (t.first + k * beat < -0.001) k++;
  const strong = onsets.filter((o) => o.s >= 1.2).map((o) => o.t);
  const times = strong.length >= 16 ? strong : onsets.map((o) => o.t);
  // 박 일치: 또렷한 소리가 8분 격자 ±15ms 안에 드는 비율에서 우연히 드는 비율을 뺀 것 (0 = 아무렇게나, 1 = 전부 격자 위)
  const e8 = beat / 2;
  const chance = Math.min(1, 0.03 / e8);
  let inGrid = 0;
  for (const x of times) {
    const r = (x - t.first) / e8;
    if (Math.abs(r - Math.round(r)) * e8 <= 0.015) inGrid++;
  }
  const conf = times.length >= 8 && chance < 1 ? Math.max(0, Math.min(1, (inGrid / times.length - chance) / (1 - chance))) : 0;
  return { bpm: t.bpm, offset: Math.round(Math.max(0, t.first + k * beat) * 1000) / 1000, phase: t.first, confidence: conf };
}

/** 박 길이·위상을 16분 격자 위 onset들로 회귀해 다듬고, 정박 위상(16분 네 자리)을 소리 세기로 확인한다. */
export function refineTempo(onsets: { t: number; s: number; band?: number }[], bpm: number, first: number): { bpm: number; first: number } {
  let beat = 60 / bpm;
  let f = first;
  // 앞부분부터 창을 넓혀 가며 (처음 BPM이 0.05 틀려도 3분 뒤엔 16분 한 칸 가까이 밀려 다른 격자에 붙는다)
  const t0 = onsets.length ? onsets[0].t : 0;
  for (const [win, tol] of [
    [30, 0.03],
    [60, 0.025],
    [120, 0.02],
    [240, 0.015],
    [Infinity, 0.012],
    [Infinity, 0.012],
  ] as const) {
    const q = beat / 4;
    let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const o of onsets) {
      if (o.t > t0 + win) break;
      const g = Math.round((o.t - f) / q);
      if (Math.abs(o.t - (f + g * q)) > tol) continue;
      const w = Math.min(o.s, 4);
      sw += w; sx += w * g; sy += w * o.t; sxx += w * g * g; sxy += w * g * o.t;
    }
    const den = sw * sxx - sx * sx;
    if (sw < 8 || Math.abs(den) < 1e-9) break;
    const b = (sw * sxy - sx * sy) / den;
    if (!(b > 0) || Math.abs(b * 4 - beat) > beat * 0.01) break;
    beat = b * 4;
    f = (sy - b * sx) / sw;
  }
  // 정수 BPM: 곡은 대개 정수 BPM으로 만든다 — 회귀가 151.958처럼 조금 어긋나면 3분 동안 수십 ms 밀린다.
  // 가까운 정수(0.35 안)가 곡 전체 격자에 거의 같게(점수 0.01 안) 맞으면 그것으로, 위상은 그 격자에서 다시.
  {
    const cur = 60 / beat;
    const cand = Math.round(cur);
    if (cand !== cur && Math.abs(cand - cur) <= 0.35 && onsets.length >= 16) {
      const times = onsets.map((o) => o.t);
      const a = gridFit(times, cur).score;
      const g = gridFit(times, cand);
      if (g.score >= a - 0.01) {
        beat = 60 / cand;
        const q16 = beat / 4;
        f = g.phase + q16 * Math.round((f - g.phase) / q16);
      }
    }
  }
  // 정박: 16분 네 자리 중 소리가 확실히 더 몰리는 자리 (킥·스네어) — 비슷하면 그대로
  const q = beat / 4;
  const acc = [0, 0, 0, 0];
  for (const o of onsets) {
    const g = Math.round((o.t - f) / q);
    if (Math.abs(o.t - (f + g * q)) <= 0.015) acc[((g % 4) + 4) % 4] += Math.min(o.s, 4);
  }
  let j = 0;
  for (let k = 1; k < 4; k++) if (acc[k] > acc[j]) j = k;
  if (acc[j] >= acc[0] * 1.15) f += j * q;
  // 저음(킥)이 박 사이(반 박 자리)에 두 배 넘게 몰리면 그쪽이 정박 — 하이햇·스네어가 고르게 깔린 곡에서
  // 반 박 어긋난 격자를 잡던 것 (사람 맵 26곡 중 3곡, 저음 비 2.6~5.9배; 맞게 잡은 곡은 1.6배 아래)
  const low = [0, 0];
  for (const o of onsets) {
    if (o.band !== 0) continue;
    const g = Math.round((o.t - f) / (beat / 2));
    if (Math.abs(o.t - (f + (g * beat) / 2)) <= 0.02) low[((g % 2) + 2) % 2] += Math.min(o.s, 4);
  }
  if (low[1] > low[0] * 2 && low[1] > 8) f += beat / 2;
  f = ((f % beat) + beat) % beat;
  let out = 60 / beat;
  if (Math.abs(out - Math.round(out)) < 0.012) out = Math.round(out);
  return { bpm: Math.round(out * 1000) / 1000, first: f };
}

/** 레벨에 자동 연출을 붙인다 (곡 구조 기준). 트랙·배경 색도 팔레트로 바꾼다. */
export function withEffects(level: LevelData, form: SongForm, bpm: number, first: number, seed: number): LevelData {
  const ch = compileChart(level);
  const fx = autoEffects({ form, bpm, first, times: ch.times, tileBpm: ch.tiles.map((t) => t.bpm), seed });
  const actions = [...level.actions, ...fx.actions].sort((a, b) => a.floor - b.floor);
  return { ...level, settings: { ...level.settings, trackColor: fx.trackColor, bgColor: fx.bgColor }, actions };
}

/** 자동 연출이 넣는 이벤트 종류 (다시 꾸밀 때 지우는 것) */
export const FX_TYPES = new Set<Action['type']>(['Camera', 'Flash', 'RecolorTrack', 'Background', 'Filter', 'Bloom', 'Shake', 'TrackAnim']);

export interface DecorateOptions {
  /** 0 약하게 · 1 보통 · 2 강하게 */
  amount?: 0 | 1 | 2;
  /** 지금 있는 연출 이벤트(FX_TYPES)를 지우고 새로 */
  replace?: boolean;
  /** 레벨의 지금 트랙·배경 색을 바탕으로 (false면 어울리는 팔레트로 바꾼다) */
  keepColors?: boolean;
}

/**
 * 연출만 꾸미기: 타일·박자는 그대로 두고 음원의 곡 구조에 맞춰 연출 이벤트만 넣는다.
 * 박 격자는 레벨의 BPM·첫 박이 곡에 맞으면 그것을(사람이 맞춰 둔 값), 아니면 곡에서 찾은 템포를 쓴다.
 * 이벤트는 곡 시각 기준이라 레벨 안에 속도 변경이 있어도 맞다 (지연·길이를 그 타일 BPM 박으로 적음).
 */
export function decorateLevel(level: LevelData, samples: Float32Array, sampleRate: number, opts: DecorateOptions = {}): { level: LevelData; added: number; removed: number; sections: number } {
  const onsets = detectOnsets(samples, sampleRate, { sensitivity: 0.55, minGap: 0.05 });
  const song = songTempo(onsets, estimateTempo(samples, sampleRate));
  const times = onsets.filter((o) => o.s >= 1.2).map((o) => o.t);
  // 레벨 격자 (타일 0 = 박 0)
  const lvBpm = level.settings.bpm;
  const lvBeat = 60 / lvBpm;
  const lv = refineTempo(onsets, lvBpm, ((level.settings.offset % lvBeat) + lvBeat) % lvBeat);
  const useLevel = !song || (Math.abs(lv.bpm - lvBpm) / lvBpm < 0.01 && gridFit(times, lvBpm).score >= gridFit(times, song.bpm).score * 0.85);
  const bpm = useLevel ? lvBpm : song!.bpm;
  let first = useLevel ? level.settings.offset : song!.first;
  const beat = 60 / bpm;
  while (first < 0) first += beat;
  const form = analyzeForm(samples, sampleRate, bpm, first, onsets);
  const kept = opts.replace ? level.actions.filter((a) => !FX_TYPES.has(a.type)) : level.actions;
  const base: LevelData = { ...level, actions: kept };
  const ch = compileChart(base);
  const keep = opts.keepColors !== false;
  const fx = autoEffects({
    form,
    bpm,
    first,
    times: ch.times,
    tileBpm: ch.tiles.map((t) => t.bpm),
    seed: fxSeed(samples, bpm),
    amount: opts.amount ?? 1,
    palette: keep ? paletteFrom(level.settings.trackColor, level.settings.bgColor) : undefined,
  });
  const out: LevelData = {
    ...base,
    settings: keep ? base.settings : { ...base.settings, trackColor: fx.trackColor, bgColor: fx.bgColor },
    actions: [...kept, ...fx.actions].sort((a, b) => a.floor - b.floor),
  };
  return { level: out, added: fx.actions.length, removed: level.actions.length - kept.length, sections: form.sections.length };
}

export function autoChart(samples: Float32Array, sampleRate: number, opts: AutoOptions = {}): AutoResult | null {
  const pg = opts.pgu ? pguConfig(opts.pgu) : null;
  const diff = pg?.base ?? opts.difficulty ?? 'normal';
  if (diff === 'full') return autoChartFull(samples, sampleRate, { bpm: opts.bpm, offset: opts.offset, title: opts.title, songFile: opts.songFile, sensitivity: opts.sensitivity, effects: opts.effects });
  const cfg = DIFF_CFG[diff];
  let est: { bpm: number; offset: number } | null = opts.bpm && opts.bpm > 0 ? { bpm: opts.bpm, offset: opts.offset ?? 0 } : null;
  const onsets = detectOnsets(samples, sampleRate, { sensitivity: 0.55, minGap: 0.05 });
  if (!est) {
    const t = songTempo(onsets, estimateTempo(samples, sampleRate));
    if (t) est = { bpm: t.bpm, offset: t.first };
  }
  if (!est) return null;
  const bpm = est.bpm;
  const beat = 60 / bpm;
  let first = est.offset;
  while (first < 1) first += beat;
  const songEnd = samples.length / sampleRate - 0.8;
  if (songEnd - first < beat * 8) return null;

  const o = onsetEnvelope(samples, sampleRate, songEnd + 2);
  if (beat < MIN_GAP_SEC) return null;
  // 이 BPM에서 너무 촘촘한 격자는 뺀다: 각 위치가 속한 박자 단위(반박·16분·셋잇단)의 간격이 최소 간격보다 짧으면 제외.
  // (16분과 셋잇단끼리 가까운 것은 아래 suppressClose가 처리)
  const unitOf = (f: number) =>
    f === 0 ? 1 : Math.abs(f * 2 - Math.round(f * 2)) < EPS ? 0.5 : Math.abs(f * 3 - Math.round(f * 3)) < EPS ? 1 / 3 : 0.25;
  const grid = cfg.grid.filter((f) => unitOf(f) * beat >= Math.min(cfg.minGapSec, 0.5 * beat) - EPS);

  // 격자 지점 세기
  type Pos = { b: number; s: number; kind: 'beat' | 'half' | 'fine' };
  const pos: Pos[] = [];
  for (let k = 0; first + k * beat < songEnd; k++)
    for (const f of grid) {
      const b = k + f;
      if (b <= 0 || first + b * beat >= songEnd) continue;
      const kind = f === 0 ? 'beat' : Math.abs(f - 0.5) < EPS ? 'half' : 'fine';
      pos.push({ b, s: onsetStrength(o, first + b * beat), kind });
    }
  const th = (kind: Pos['kind']) => {
    const p = kind === 'beat' ? cfg.beat : kind === 'half' ? cfg.half : cfg.fine;
    return p >= 1 ? Infinity : percentile(pos.filter((x) => x.kind === kind).map((x) => x.s), p);
  };
  const T = { beat: th('beat'), half: th('half'), fine: th('fine') };
  let cand = pos.filter((p) => p.s > 0 && p.s >= T[p.kind]);
  // 너무 가까운 후보(16분 vs 셋잇단 등)는 더 강한 쪽만
  cand = suppressClose(cand, cfg.minBeats);
  const form = analyzeForm(samples, sampleRate, bpm, first, onsets);
  // 칠 소리: 난이도별 밀도 목표 + 구간마다 레이어 따라가기 + 반복 마디는 같은 채보 (notepick.ts).
  // 촘촘한 난이도는 작은 소리까지 잡은 onset으로.
  const pc = pg?.pick ?? PICK_CFG[diff as Exclude<AutoDifficulty, 'full'>];
  const dense = pc.tps !== undefined ? pc.tps >= 7 : pc.npb >= 2.5;
  // 촘촘한 단계는 25ms 간격 소리까지
  // (의사동타를 넣기 전 목표로 판단 — 나눈 목표로 보면 U5가 문턱 아래로 떨어져 G10보다 성겼다)
  const fast = (pc.tps ?? 0) >= FAST_TPS;
  const pickOnsets = dense ? detectOnsets(samples, sampleRate, { sensitivity: fast ? 0.8 : 0.7, minGap: fast ? 0.025 : 0.04 }) : onsets;
  const smart = pickNotes(pickOnsets, bpm, first, form, songEnd, pc);
  let picked = smart.length >= 16 ? smart : cand.map((p) => p.b);
  // 채움 후보: 격자 중 소리가 조금이라도 있는 곳 (세기 순 상위 절반)
  const fillTh = percentile(pos.map((p) => p.s), 0.5);
  const fill = pos.filter((p) => p.s > 0 && p.s >= fillTh).map((p) => p.b);

  // 길게 끄는 소리: 구간 안 음량이 친 직후의 절반 넘게 이어지면
  const rms = rmsEnvelope(samples, sampleRate);
  const lvl = (t: number) => rms.v[Math.max(0, Math.min(rms.v.length - 1, Math.floor(t / rms.hop)))] ?? 0;
  const sustain = (b0: number, b1: number) => {
    const t0 = first + b0 * beat;
    const t1 = first + b1 * beat;
    const start = Math.max(lvl(t0 + 0.03), lvl(t0 + 0.08));
    if (!(start > 0)) return false;
    let min = Infinity;
    for (let t = t0 + 0.25 * beat; t < t1 - 0.2 * beat; t += 0.05) min = Math.min(min, lvl(t));
    return min !== Infinity && min >= start * 0.55;
  };
  void sustain;
  // 조용한 곳: 0.02초 음량이 곡의 큰 음량(상위 10%)의 6%(약 −24dB) 아래 — 이런 곳은 빈칸을 박으로 채우지 않는다.
  // 예전엔 1.5박 넘는 빈칸을 소리와 상관없이 1박마다 메워, 곡이 쉬는 곳·끝난 뒤에도 타일이 이어졌다(사용자).
  const rmsSorted = Float32Array.from(rms.v).sort();
  const loudRms = rmsSorted[Math.floor(rmsSorted.length * 0.9)] ?? 0;
  const quietT = (t: number) => Math.max(lvl(t - 0.06), lvl(t), lvl(t + 0.06)) < loudRms * 0.06;
  const quietBeats = (b0: number, b1: number) => quietSpan(quietT, first + b0 * beat, first + b1 * beat);
  // 곡이 실제로 끝나는 곳: 마지막으로 큰 음량의 10%를 넘은 때 — 그 뒤(잔향·무음)의 소리는 치지 않는다
  let musicEnd = songEnd;
  for (let i = rms.v.length - 1; i >= 0; i--) {
    if (rms.v[i] >= loudRms * 0.1) {
      musicEnd = Math.min(songEnd, (i + 1) * rms.hop);
      break;
    }
  }
  picked = picked.filter((b) => first + b * beat <= musicEnd + 0.05);
  const build = (maxBpm: number, maxGapBeats = pg && opts.pgu! <= 5 ? 2 : 1.5) =>
    levelFromHits(picked, bpm, first, {
      // 구간 배율(1.5배 토끼·0.75배 달팽이로 길 모양을 꺾던 것)은 쓰지 않는다 — 속도 아이콘이 많아 읽기 어려웠다(사용자).
      // 길 모양은 타일 각도(반박 90°·1박 180°·1.5박 270°)와 마법진으로 낸다.
      maxBpm,
      // PGU는 박 단위 최소 간격 대신 초 단위 최소 간격으로만 거른다 (바탕 난이도의 반박·16분 하한이 고른 소리를 버려 U20이 초당 10타일에 머물렀다)
      minBeats: pg ? 1 / 13 : cfg.minBeats,
      pattern: !!pg,
      pseudoRate: pg?.pseudo,
      minGapSec: pg ? pc.minGapSec : cfg.minGapSec,
      maxGapBeats,
      quiet: quietBeats,
      style: STYLE_LEVEL[diff],
      accent: (b) => onsetStrength(o, first + b * beat),
      // 홀드는 넣지 않는다 — 긴 홀드는 제자리 공전(Pause)을 함께 넣어야 해서 '필요 없는 공전 구간'이 생겼다(사용자)
      fill,
      title: opts.title,
      songFile: opts.songFile,
      difficulty: cfg.diff,
      previewStart: Math.max(0, (samples.length / sampleRate) * 0.3),
    });
  const maxSpin = pg?.maxSpin ?? MAX_SPIN_BPM[diff as Exclude<AutoDifficulty, 'full'>];
  let res = build(maxSpin);
  // 촘촘한 PGU 단계: 공전 속도 상한 때문에 연타가 90°·45°로 말려 길이 많이 겹치면 상한을 올려(곧게 펴) 한 번 더 짜고 덜 겹치는 쪽
  if (res && pg) {
    // 의사동타 가시(15°·30° 타일)는 앞 타일 쪽으로 접히는 게 원래 모양이라 동타처럼 뺀다
    const ov = (l: LevelData) => {
      const spikes = compileChart(l).tiles.flatMap((t, i) => (t.theta > 1 && t.theta < 31 ? [i] : []));
      return overlapsBesidesMultiHits(l.path, [...l.actions.filter((a) => a.type === 'Midspin').map((a) => a.floor), ...spikes]);
    };
    let o1 = ov(res.level);
    const okOv = Math.max(4, res.level.path.length * 0.003);
    // 상한을 올려(곧게 펴) 보고, 그래도 많으면 더 올리거나 낮춰(다른 각도로) 본다
    // (P1·P5는 2박 빈칸이 머리핀(360°)이 돼 겹치기도 해서 1.5박까지만 비우는 것도)
    // U는 상한이 높아(사람 국사무쌍 1360~2720) 너무 빨리 도는 꺾임이 겹치기도 한다 → 절반까지 낮춰도 본다
    for (const [k, gap] of [[1.4], [2], [0.75], [0.5], [1, 1.5]] as [number, number?][]) {
      if (k === 0.5 && maxSpin < 1200) continue;
      if (o1 <= okOv) break;
      const alt = build(Math.round(maxSpin * k), gap);
      const o2 = alt ? ov(alt.level) : Infinity;
      if (alt && o2 < o1) {
        res = alt;
        o1 = o2;
      }
    }
  }
  if (res && opts.effects !== false) res.level = withEffects(res.level, form, bpm, first, fxSeed(samples, bpm));
  if (res && opts.pgu) res.level.meta = { ...res.level.meta, pgu: Math.max(1, Math.min(60, Math.round(opts.pgu))) };
  return res;
}

/**
 * 구간별 공전 배율: 사람 맵은 곧은 길이 30~46%인데, 정박·반박만 있는 자동 채보(보통·어려움)는 90% 넘게 곧은 줄이었다.
 * 드랍·벌스·빌드업은 1.5배(1박 = 270° 직각, 반박 = 135°)로 꺾고, 인트로·쉼·끝은 그대로(곧게) 둔다.
 */
export function sectionMult(form: SongForm, bpm: number, hits: number[] = []): (beat: number) => number {
  // 구간마다 배율 하나: 1.5배(1박 270°·반박 135°)가 먼저, 안 되면 0.75배(1박 135°·반박 67.5°·2박 270°).
  // 일시 공전(Pause)이 새로 생기거나(박 × 배율 > 2) 67.5°보다 뾰족해지면 그 배율은 쓰지 않는다. 너무 빠른 공전(260 BPM 초과)도.
  const pick = (s: (typeof form.sections)[number]): number => {
    const gaps: number[] = [];
    for (let i = 1; i < hits.length; i++) if (hits[i] >= s.start && hits[i] < s.end) gaps.push(hits[i] - hits[i - 1]);
    if (!gaps.length) return 1;
    for (const m of [1.5, 0.75]) {
      if (bpm * m > 260) continue;
      const ok = gaps.every((g) => g <= 1e-9 || ((g * m <= 2 + 1e-9 || g > 2 + 1e-9) && g * m >= 0.375 - 1e-9));
      if (ok) return m;
    }
    return 1;
  };
  const ms = form.sections.map((s) => pick(s));
  return (b) => {
    const i = form.sections.findIndex((x) => b >= x.start && b < x.end);
    if (i < 0) return 1;
    const s = form.sections[i];
    if (s.kind === 'drop' || s.kind === 'build') return ms[i];
    // 벌스는 4마디마다 번갈아 (곧은 길과 꺾인 길이 섞이게 — 사람 맵은 곧은 길 30~46%)
    if (s.kind === 'verse') return Math.floor((b - s.start) / 16) % 2 === 1 ? ms[i] : 1;
    return 1;
  };
}

function fxSeed(samples: Float32Array, bpm: number): number {
  return Math.round(samples.length / 997 + bpm * 13);
}

/** 음량 포락선 (RMS, hop초 간격) */
/** t0~t1(초) 중 조용한 곳이 80% 넘는가 (0.05초 간격으로 봄) */
export function quietSpan(quiet: (t: number) => boolean, t0: number, t1: number): boolean {
  if (!(t1 > t0)) return false;
  let n = 0;
  let q = 0;
  for (let t = t0; t <= t1; t += 0.05) {
    n++;
    if (quiet(t)) q++;
  }
  return n > 0 && q / n >= 0.8;
}

export function rmsEnvelope(samples: Float32Array, sampleRate: number, hopSec = 0.02): { hop: number; v: Float32Array } {
  const hop = Math.max(1, Math.round(hopSec * sampleRate));
  const v = new Float32Array(Math.ceil(samples.length / hop));
  for (let i = 0; i < v.length; i++) {
    let s = 0;
    const a = i * hop;
    const b = Math.min(samples.length, a + hop);
    for (let j = a; j < b; j++) s += samples[j] * samples[j];
    v[i] = Math.sqrt(s / Math.max(1, b - a));
  }
  return { hop: hop / sampleRate, v };
}

/**
 * 타격 위치(첫 박 기준 박, 오름차순) → 레벨. 음원 분석과 음악 생성이 함께 쓴다.
 * 간격 정리: 입력 간격 최소 반박·200ms, 1.5박보다 긴 빈 곳은 1박 타일로 채운다.
 */
export function levelFromHits(
  beats: number[],
  bpm: number,
  first: number,
  opts: {
    title?: string;
    songFile?: string;
    difficulty?: number;
    previewStart?: number;
    author?: string;
    artist?: string;
    /** 빈 곳을 채울 때 우선 고를 위치 (약한 소리가 나는 박). 없으면 1박 간격. */
    fill?: number[];
    /** 타일 사이 최소 박 (기본 0.5) / 최소 시간 (기본 0.2초). */
    minBeats?: number;
    minGapSec?: number;
    /** 꾸미기 수준 (STYLE_LEVEL, 기본 1) */
    style?: number;
    /** 박 위치의 소리 세기 (동타·트윌 자리 고르기) */
    accent?: (b: number) => number;
    /** b0~b1 동안 소리가 이어지는지 (길게 끄는 음 → 홀드) */
    sustain?: (b0: number, b1: number) => boolean;
    /** 공전 속도 상한 (BPM) — 빠른 연타를 곧은 줄(180°)로 두려면 속도를 올려야 한다 */
    maxBpm?: number;
    /** 곡 구조: 드랍·벌스는 길 모양을 꺾는다 (박 = 270°) */
    form?: SongForm;
    /** 빈 곳을 채우기 시작하는 길이 (박, 기본 1.5) */
    maxGapBeats?: number;
    /** b0~b1(박)이 거의 조용한가 — 조용한 빈 곳은 채우지 않는다 */
    quiet?: (b0: number, b1: number) => boolean;
    /** 사람 맵 패턴으로 길 짜기 (PGU): 예전 길보다 많이 겹치지 않으면 패턴 길을 쓴다 */
    pattern?: boolean;
    /** 의사동타 비율 (센 소리 중 이만큼을 15°·30° 두 타일로) — 띠 길에서만 */
    pseudoRate?: number;
  } = {},
): AutoResult | null {
  const beat = 60 / bpm;
  const minBeats = opts.minBeats ?? 0.5;
  /** 이보다 긴 빈 곳은 박에 맞춰 채운다 (P 초반은 2박까지 비워 둔다) */
  const maxGap = opts.maxGapBeats ?? 1.5;
  const minGap = opts.minGapSec ?? MIN_GAP_SEC;
  const fill = [...(opts.fill ?? [])].sort((x, y) => x - y);
  const hits: number[] = [];
  /** 홀드: hits[i]까지 가는 구간(i번 간격)을 누르고 있기 */
  const holdAt = new Set<number>();
  let prev = 0;
  for (const b of [...beats].sort((x, y) => x - y)) {
    if (b <= 0) continue;
    // 빈 곳 대부분이 조용하면(곡이 쉬는 곳) 채우지 않고 그대로 둔다 — 긴 간격은 길 짜기가 속도 배율로 처리
    const restGap = b - prev > maxGap + 1e-9 && !!opts.quiet?.(prev + 0.5, b - 0.5);
    while (!restGap && b - prev > maxGap + 1e-9) {
      // 소리가 길게 이어지면 빈 곳을 채우지 않고 홀드 (2박까지)
      if (b - prev <= 2 + 1e-9 && hits.length > 0 && opts.sustain?.(prev, b)) {
        holdAt.add(hits.length);
        break;
      }
      // 다음 채움 위치: prev+1에 가장 가까운 소리 (prev+0.5 ~ prev+1.5, 다음 타격 0.5박 전까지)
      const lo = prev + Math.max(0.5, minGap / beat);
      const hi = Math.min(prev + maxGap, b - Math.max(minBeats, minGap / beat));
      let pickB = prev + 1;
      let best = Infinity;
      for (const f of fill) {
        if (f < lo - 1e-9) continue;
        if (f > hi + 1e-9) break;
        const d = Math.abs(f - (prev + 1));
        if (d < best) {
          best = d;
          pickB = f;
        }
      }
      prev = pickB;
      hits.push(prev);
    }
    if ((b - prev) * beat < minGap - 1e-9 || b - prev < minBeats - 1e-9) continue;
    hits.push(b);
    prev = b;
  }
  if (hits.length < 8) return null;
  const intervals = hits.map((b, i) => b - (i === 0 ? 0 : hits[i - 1]));

  // 원작 맵처럼 꾸며 배치 (동타·트윌·빠른 구간 속도 변경)
  let st = planStyled(intervals, hits, opts.accent ? hits.map((b) => opts.accent!(b)) : null, opts.style ?? 1, intervals.map((_, i) => holdAt.has(i)), bpm, opts.maxBpm ?? 250, opts.form ? sectionMult(opts.form, bpm, hits) : undefined);
  if ((opts.pattern || PATTERN_MODE === 'force') && PATTERN_MODE !== 'off') {
    // 띠 따라 길 짜기 (laneplan.ts): 사람 U맵처럼 한 방향 띠 안에서 — 예전 길보다 많이 겹치지 않으면 이것
    let lp: StyledPlan | null = null;
    for (const d of ['CW', 'CCW'] as Dir[]) {
      const pseudo = opts.pseudoRate ? { rate: opts.pseudoRate, acc: hits.map((b) => opts.accent?.(b) ?? 0) } : undefined;
      const p = lanePlan(intervals, hits, { bpm, maxBpm: opts.maxBpm ?? 250, startDir: d, pseudo });
      const cand: StyledPlan = { turns: p.turns, pauses: p.pauses, mults: p.mults, twirls: p.twirls, dir: p.dir, holds: p.turns.map(() => false), midspins: p.midspins, path: p.path, overlaps: overlapsBesidesMultiHits(p.path, [...p.midspins, ...p.pseudos]) };
      if (!lp || cand.overlaps! < lp.overlaps!) lp = cand;
    }
    const ovSt = st.overlaps ?? countOverlaps(st.path);
    // G·U(의사동타가 있는 단계)는 사람 맵도 지나온 길을 가로지르는 곳이 꽤 있다(TUF 무지개 테두리 맵: 3칸 넘게 떨어진 타일이 겹치는 곳
    // 100타일당 7~16) → 타일의 10%까지는 띠 길을 쓴다. P는 예전처럼 거의 안 겹치게.
    // (#169에선 G·U에 타일 10%까지 허용했다가 꼬인 길이 그대로 나왔다(사용자 '전체적으로 별로') → 다시 거의 안 겹치게)
    const slack = 0.003;
    if (lp && (PATTERN_MODE === 'force' || lp.overlaps! <= ovSt + Math.max(3, Math.ceil(intervals.length * slack)))) st = lp;
  }

  // 빗 접기: 고른 길에 남은 긴 곧은 줄(일자 연타)을 반 마디·1박마다 접는다 (겹침이 늘지 않는 접기만)
  if (opts.pattern && COMB_MIN > 0) st = combFold(st, hits);
  const lay = { path: st.path, twirls: st.twirls, dir: st.dir };
  const actions = styledActions(st, bpm);
  const n = lay.path.length + 1;

  const settings = { ...defaultSettings(), bpm: Math.round(bpm * (st.mults[0] ?? 1) * 1000) / 1000, offset: Math.round(first * 1000) / 1000, songFile: opts.songFile ?? '', startDirection: lay.dir };
  const meta = {
    ...defaultMeta(),
    title: opts.title || '자동 생성 레벨',
    artist: opts.artist ?? '',
    author: opts.author ?? 'ORBIT 자동 생성',
    difficulty: opts.difficulty ?? 4,
    previewStart: Math.round((opts.previewStart ?? 0) * 10) / 10,
  };
  return {
    level: { version: 1, meta, settings, path: lay.path, actions },
    bpm,
    offset: settings.offset,
    tiles: n,
    twirls: lay.twirls.length,
  };
}

// ───────────────────────── 원곡 그대로 (모든 소리) ─────────────────────────

export interface FullOptions {
  /** 지정하면 추정 대신 사용. */
  bpm?: number;
  offset?: number;
  /** 0(큰 소리만) ~ 1(작은 소리까지). */
  sensitivity?: number;
  /** 타일 사이 최소 간격(초). 기본 0.075 (200BPM 16분까지). */
  minGapSec?: number;
  /** 가장 잘게 쪼갤 박 단위의 분모 (예: 8 → 32분음표, 12 → 16분 셋잇단). 기본 48. */
  maxDiv?: number;
  /** 빠른 구간에서 속도를 올려 길을 곧게 (기본 켜짐). */
  speedUp?: boolean;
  /** 속도를 올려도 넘지 않을 공전 BPM (기본 250, 단 2배까지는 항상 허용 → 16분 = 90°). 너무 빠르게 돌면 치기 어렵다. */
  maxBpm?: number;
  title?: string;
  songFile?: string;
  onProgress?: (r: number) => void;
  /** 자동 연출 (기본 켜짐) */
  effects?: boolean;
}

/** 쪼갤 단위 후보 (단순한 것부터). */
// 사용자 요청: 박자가 애매하게 어긋나도 1/2·1/3·1/4·1/5·1/6·1/7·1/8·1/9·1/10·1/12·1/16·1/32 등 가장 맞는 단위로
const DIVS = [1, 2, 4, 3, 8, 6, 16, 12, 5, 10, 24, 32, 7, 9, 20, 14, 18, 36, 48];

/** 박 단위의 '복잡도' (단순할수록 작음). */
function divCost(d: number): number {
  return Math.log2(d) + (d % 3 === 0 ? 0.6 : 0) + (d % 9 === 0 ? 1 : 0);
}

/**
 * 템포 후보 선택: 검출한 BPM의 1/3·1/2·2/3·1·1.5·2·3배 중에서 onset들이 가장 단순한 박(정박·반박·16분)에
 * 떨어지는 템포를 고른다. (강세가 없는 곡은 자기상관만으로 1/2·1/3 템포를 고르기 쉽다.)
 */
export function pickTempo(times: number[], bpm: number, first: number, lo = 70, hi = 240, ks = [1, 2, 3, 1.5, 0.5, 2 / 3, 1 / 3]): { bpm: number; first: number; cost: number } {
  let best = { bpm, first, cost: Infinity };
  const baseBeat = 60 / bpm;
  for (const k of ks) {
    const b = bpm * k;
    if (b < lo || b > hi) continue;
    const beat = 60 / b;
    // 느린 템포로 가면 첫 박 후보가 여러 개 (원래 박 중 어느 것이 새 정박인지)
    const shifts = k < 1 ? Math.round(1 / k) : 1;
    for (let j = 0; j < shifts; j++) {
      const f = first + j * baseBeat;
      const tol = Math.min(0.025, beat * 0.06) / beat;
      let cost = 0;
      let cnt = 0;
      for (const t of times) {
        const x = (t - f) / beat;
        if (x <= 0) continue;
        let c = divCost(48) + 2;
        for (const d of DIVS) {
          if (Math.abs(Math.round(x * d) / d - x) <= tol) {
            c = divCost(d);
            break;
          }
        }
        cost += c;
        cnt++;
      }
      if (!cnt) continue;
      // 리듬게임에서 흔한 템포(100~200)를 약하게 선호
      const pref = b < 100 ? (100 - b) / 60 : b > 200 ? (b - 200) / 60 : 0;
      const total = cost / cnt + pref;
      if (total < best.cost - 1e-9) best = { bpm: b, first: f, cost: total };
    }
  }
  return { bpm: Math.round(best.bpm * 100) / 100, first: best.first, cost: best.cost };
}

/**
 * onset 시각만으로 템포 후보 찾기: 각 BPM에서 16분 격자 위상을 2ms 칸 히스토그램으로 모아
 * ±12ms 안에 드는 비율이 가장 높은 위상을 잰다. 봉우리 상위 몇 개를 (bpm, 16분 위상)으로 돌려준다.
 * 파형 자기상관이 엉뚱한 템포(예: 125 대신 78.7)를 고를 때 보완.
 */
export function scanTempo(times: number[], lo = 70, hi = 240, top = 3): { bpm: number; phase: number; score: number }[] {
  if (times.length < 16) return [];
  const res: { bpm: number; phase: number; score: number }[] = [];
  for (let b = lo; b <= hi + 1e-9; b += 0.25) res.push({ bpm: b, ...gridFit(times, b) });
  const peaks = res.filter((r, i) => (i === 0 || r.score >= res[i - 1].score) && (i === res.length - 1 || r.score >= res[i + 1].score));
  peaks.sort((a, b) => b.score - a.score);
  const out: typeof peaks = [];
  for (const p of peaks) {
    if (out.some((o) => Math.abs(o.bpm - p.bpm) / o.bpm < 0.02)) continue;
    out.push(p);
    if (out.length >= top) break;
  }
  return out;
}

/** 한 BPM에서 16분 격자 적합도: 가장 잘 맞는 위상과 (±12ms 안 비율 − 우연히 맞을 비율). */
export function gridFit(times: number[], bpm: number): { phase: number; score: number } {
  const BIN = 0.002;
  const W = 6; // ±12ms
  const sixteenth = 60 / bpm / 4;
  const nb = Math.max(1, Math.round(sixteenth / BIN));
  const h = new Float32Array(nb);
  for (const t of times) {
    const r = ((t % sixteenth) + sixteenth) % sixteenth;
    h[Math.floor((r / sixteenth) * nb) % nb]++;
  }
  let win = 0;
  for (let i = -W; i <= W; i++) win += h[((i % nb) + nb) % nb];
  let best = win;
  let arg = 0;
  for (let c = 1; c < nb; c++) {
    win += h[(c + W) % nb] - h[(((c - W - 1) % nb) + nb) % nb];
    if (win > best) {
      best = win;
      arg = c;
    }
  }
  // 격자가 촘촘할수록 우연히 맞는 비율(2W+1)/nb 이 커지므로 뺀다
  return { phase: (arg / nb) * sixteenth, score: best / Math.max(1, times.length) - Math.min(1, (2 * W + 1) / nb) };
}

/**
 * x박을 가장 단순한 박 단위로 맞춘다: 1박, 반박, 16분, 셋잇단, 32분, 6연음, 64분, 12연음, 24분 순으로
 * 허용 오차(tol박) 안에 들어오는 첫 단위를 쓴다.
 */
export function quantizeBeat(x: number, tolBeats: number, maxDiv = 24): number {
  let best = x;
  let bestErr = Infinity;
  for (const d of DIVS) {
    if (d > maxDiv) continue;
    const q = Math.round(x * d) / d;
    const e = Math.abs(q - x);
    if (e <= tolBeats) return q;
    if (e < bestErr) {
      bestErr = e;
      best = q;
    }
  }
  return best;
}

/**
 * 타격 위치(첫 박 기준 박) → 간격 목록. 2박을 넘는 쉼은 가짜 타일 없이 일시 공전(Pause)으로.
 * 반환: 각 타일의 회전 박(0 < r ≤ 2)과 추가 공전 박.
 */
export function restsToPauses(hits: number[]): { turn: number; pause: number }[] {
  const out: { turn: number; pause: number }[] = [];
  let prev = 0;
  for (const b of hits) {
    const g = b - prev;
    prev = b;
    if (g <= 2 + 1e-9) out.push({ turn: g, pause: 0 });
    else {
      // 추가 공전은 2박 단위(한 바퀴)로 → 행성 속도가 일정
      const p = 2 * Math.ceil((g - 2) / 2 - 1e-9);
      out.push({ turn: g - p, pause: p });
    }
  }
  return out;
}

const SPEED_MULTS = [1, 2, 3, 4, 6, 8];

/**
 * 구간(프레이즈) 단위 속도 배율: 타일마다 배율을 바꾸면 읽기 어렵다 (원작 맵은 구간 경계에서만 속도를 바꾼다).
 * 비터비로 '보이는 박이 보기 좋은 범위(½~2박, 곧은길=1박)' 비용 + 변경 비용의 합이 가장 작은 배율 열을 고른다.
 * 2박을 넘는 간격은 일시 공전(Pause)으로 버틸 수 있어 4박까지 허용 (비용 있음).
 */
/**
 * 속도 변경은 두 배·절반(토끼·달팽이 하나), 넷째는 네 배·4분의 1(두 개)만 — ADOFAI 에디터 가이드 'BPM Speeds'의
 * '불문율'(그 밖의 배율은 글자로 미리 알려 주지 않으면 읽을 수 없다). 예전 U20은 ×6·×12·×1/12 변경이 수십 개였다.
 */
function oddSpeedCost(r: number): number {
  const l = Math.log2(r);
  const pow2 = Math.abs(l - Math.round(l)) < 1e-6;
  return pow2 ? (Math.abs(l) <= 2 + 1e-9 ? 0 : 20) : 40;
}

export function chooseMults(gaps: number[], changeCost = 8, mults: number[] = SPEED_MULTS, pauseCost = 0, stairCost = 0, hairpin = 5, speedRule = false): number[] {
  const n = gaps.length;
  if (!n) return [];
  const M = mults;
  // 보이는 회전 x박: ½~1½박(90°~270°)이 보기 좋고, 2박 가까이면 길이 되돌아와 겹친다 (360° 머리핀)
  // ¼~½박(45°~90°)은 날카로워 비용이 크지만, 속도 상한 때문에 필요할 때는 허용
  const turnCost = (t: number) =>
    (t < 0.25 - 1e-9 ? Infinity : t < 0.5 - 1e-9 ? 3 + (0.5 - t) * 8 : t <= 1.5 + 1e-9 ? (Math.abs(t - 0.5) < 1e-9 ? HALF_TURN_COST : Math.abs(Math.log2(t)) * (t < 1 ? 1.4 : 1.2)) : t >= 1.9 ? hairpin : 5) + oddAngleCost(t);
  const tileCost = (g: number, m: number) => {
    const x = g * m;
    if (x <= 2 + 1e-9) return turnCost(x);
    const pause = 2 * Math.ceil((x - 2) / 2 - 1e-9);
    if (x > 4 + 1e-9 && m !== M[0]) return Infinity; // 긴 쉼은 원래 템포에서만
    return turnCost(x - pause) + (m === M[0] ? 1 : 2) + pauseCost;
  };
  let cost = M.map((m) => (m === 1 ? tileCost(gaps[0], 1) : Infinity));
  if (!Number.isFinite(cost[0])) cost[0] = 0; // 첫 타일은 원래 템포 고정
  const back: number[][] = [];
  for (let k = 1; k < n; k++) {
    const prev = cost;
    const bk: number[] = [];
    cost = M.map((m, j) => {
      // 90° 타일이 이어지면 계단(매 타일 트윌) 또는 제자리 네모가 된다 — 길게 이어지면 속도를 올려 곧게 펴는 편이 읽기 쉽다
      const tc = tileCost(gaps[k], m) + (stairCost && Math.abs(gaps[k] * m - 0.5) < 1e-9 && Math.abs(gaps[k - 1] * m - 0.5) < 1e-9 ? stairCost : 0);
      let best = Infinity;
      let arg = j;
      for (let i = 0; i < M.length; i++) {
        const c = prev[i] + (i === j ? 0 : changeCost + (speedRule ? oddSpeedCost(M[j] / M[i]) : 0));
        if (c < best) {
          best = c;
          arg = i;
        }
      }
      bk.push(arg);
      return best + tc;
    });
    // 어떤 배율로도 못 나타내는 간격 (극히 드묾) → 가장 가까운 배율 허용
    if (cost.every((c) => !Number.isFinite(c))) {
      const pm = Math.min(...prev);
      cost = M.map((m) => pm + changeCost + Math.abs(Math.log2(gaps[k] * m)) * 3);
      for (let j = 0; j < M.length; j++) bk[j] = prev.indexOf(pm);
    }
    back.push(bk);
  }
  let j = cost.indexOf(Math.min(...cost));
  const out = new Array<number>(n);
  for (let k = n - 1; k >= 0; k--) {
    out[k] = M[j];
    if (k > 0) j = back[k - 1][j];
  }
  return out;
}

export interface PathPlan {
  /** 타일별 보이는 회전 박 (0 < turn ≤ 2). */
  turns: number[];
  /** 타일별 추가 공전 박 (0이면 없음). */
  pauses: number[];
  /** 타일별 속도 배율. */
  mults: number[];
  twirls: number[];
  dir: Dir;
}

/**
 * 속도 배율·회전 방향을 함께 골라 길을 배치한다 (원곡 그대로 모드).
 * 각 간격 g(원래 박)마다 배율 m 후보로 보이는 박 x = g·m을 만들고, 방향(Twirl)까지 조합해
 * 앞으로 lookahead칸을 시뮬레이션해 가장 오래 겹치지 않는 선택을 한다. 배율 변경·Twirl·날카로운 꺾임에는 비용.
 */
/** 자동 채보 길의 큰 방향: 오른쪽(0°)으로 흘러가되 8마디(32박)마다 조금씩 비스듬히 — 사람 맵처럼 강줄기 모양 */
const STYLE_SWAY = [0, 30, -25, 45, 10, -40, 20, -15];
/** 시험용: 패턴 길을 늘 쓰기('force') · 쓰지 않기('off') · 보통('auto') */
let PATTERN_MODE: 'auto' | 'force' | 'off' = 'auto'; // PGU: 띠 길(의사동타 포함)이 예전 길보다 많이 겹치지 않으면 띠 길
export function setPatternMode(v: 'auto' | 'force' | 'off'): void {
  PATTERN_MODE = v;
}

/** 큰 방향에서 벗어나는 비용 (planPath goalWeight) */
export let GOAL_W = 3;
export let LOOPS_ON = true;
/** 2박(360°) 머리핀 타일 비용 — 지나온 길로 되돌아가 겹친다. 예전 5라 속도를 올린 구간의 1박이 줄줄이 머리핀이 됐다 */
export let HAIRPIN_COST = 25;
export let BASE_ON = true;
export let DUAL_W = 40;
export function setTune(o: { base?: boolean; dualW?: number; scc?: number }): void {
  if (o.base !== undefined) BASE_ON = o.base;
  if (o.dualW !== undefined) DUAL_W = o.dualW;
  if (o.scc !== undefined) SPEED_CHANGE_COST = o.scc;
}
export function setLoops(v: boolean): void {
  LOOPS_ON = v;
}
/** 속도 변경 한 번의 비용 — 토끼·달팽이 아이콘이 많으면 읽기 어렵다(사용자). 예전 12 */
export let SPEED_CHANGE_COST = 30;
/** 90° 타일이 이어질 때 더하는 비용 (chooseMults stairCost) */
export let STAIR_COST = 1.5;
export function setStairCost(v: number): void {
  STAIR_COST = v;
}
export function setSpeedChangeCost(v: number): void {
  SPEED_CHANGE_COST = v;
}
/** 반 바퀴(90°) 타일 비용 — 사람 맵은 반박을 90°로 많이 둔다 (예전 1.4는 거의 모든 반박을 속도를 올려 곧게 폈다) */
export let HALF_TURN_COST = 0.6;
export function setHalfTurnCost(v: number): void {
  HALF_TURN_COST = v;
}
export let GOAL_SPAN = 1;
export let TWIRL_C = 4;
export function setTwirlC(n: number): void {
  TWIRL_C = n;
}
export function setGoalSpan(n: number): void {
  GOAL_SPAN = n;
}
export function setGoalW(w: number): void {
  GOAL_W = w;
}

export function planPath(
  gaps: number[],
  startDir: Dir = 'CW',
  lookahead = 12,
  fixedMults?: number[],
  mults: number[] = SPEED_MULTS,
  /** twirlBias: 트윌을 반기는 타일 (겹침이 같으면 트윌 쪽), zero: 미드스핀(간격 0) 타일 */
  extra: {
    twirlBias?: Set<number>;
    zero?: Set<number>;
    holds?: Set<number>;
    /** 이어 붙이기(녹화): 이미 있는 타일 자리(마지막 = 출발 타일)와 그 타일로 들어온 방향 — 그 타일들 위로도 지나가지 않게 */
    seed?: { xs: number[]; ys: number[]; heading: number };
    /** 회전 방향(Twirl)을 바꾸지 않는다 (녹화에서 트윌을 뺐을 때) */
    noTwirl?: boolean;
    /** 이 동타 타일(zero 중)은 미드스핀 대신 spike(m)박의 짧은 가시 타일로 — 원작 맵처럼 */
    spikes?: Set<number>;
    spike?: (mult: number) => number;
    /**
     * k번 타일에서 길이 향하고 싶은 큰 방향(도). 사람 맵은 길 전체가 한 방향(오른쪽·오른쪽 아래 등)으로 흘러가며 그 위에서
     * 작은 모양을 만들고 다시 그 방향으로 돌아온다 — 이게 없으면 길이 제멋대로 돌아다니며 뭉치고(겹침 피하느라 더 꼬임)
     * 화면 밖으로 크게 휘었다. 방향에서 벗어날수록(1 − cos) goalWeight만큼 비용.
     */
    goal?: (k: number) => number;
    goalWeight?: number;
    /** 마법진 타일: 회전 방향을 바꾸지 않고, 겹침 검사도 하지 않는다 (같은 모양을 제자리에서 돈다) */
    loops?: Set<number>;
  } = {},
): PathPlan {
  const split0 = (x: number) => (x <= 2 + 1e-9 ? { turn: x, pause: 0 } : { turn: x - 2 * Math.ceil((x - 2) / 2 - 1e-9), pause: 2 * Math.ceil((x - 2) / 2 - 1e-9) });
  // 홀드(길게 누르기)가 1.5박을 넘으면 한 박은 제자리 공전으로 — 2박이면 U턴(360°)으로 지나온 길에 겹쳤다
  const split = (x: number, k = -1) => (extra.holds?.has(k) && x > 1.5 + 1e-9 && x <= 3 + 1e-9 ? { turn: x - 1, pause: 1 } : split0(x));
  const pen = (x: number) => (x > 2 ? 0.8 : x < 0.5 - 1e-9 ? 3 + (0.5 - x) * 8 : Math.abs(x - 0.5) < 1e-9 && extra.goal ? HALF_TURN_COST : Math.abs(Math.log2(x)) * (x < 1 ? 1.4 : 1)) + oddAngleCost(x);
  const opts = (g: number, k: number) => {
    const base = optsFree(g);
    return fixedMults && !base.includes(fixedMults[k]) ? [fixedMults[k], ...base] : base;
  };
  const optsFree = (g: number) => {
    // 2바퀴(360°, U턴)는 지나온 타일로 되돌아가 겹친다 — 다른 배율이 있으면 피한다
    const noU = mults.filter((m) => g * m >= 0.5 - 1e-9 && g * m <= 1.75 + 1e-9);
    if (noU.length) return noU;
    const ms = mults.filter((m) => g * m >= 0.5 - 1e-9 && g * m <= 2 + 1e-9);
    if (ms.length) return ms;
    const sharp = mults.filter((m) => g * m >= 0.25 - 1e-9 && g * m <= 2 + 1e-9);
    return sharp.length ? sharp : [g > 2 ? 1 : mults[mults.length - 1]];
  };
  /** k번 동타 타일의 가시 회전 박 (뒤 보통 타일이 쓸 시간의 절반을 넘지 않게) */
  const spikeAt = (k: number, m: number) => {
    let j = k;
    while (j < gaps.length && extra.zero?.has(j)) j++;
    const room = j < gaps.length ? gaps[j] * 0.5 : Infinity;
    return Math.min(extra.spike!(m), (room / (j - k)) * m);
  };
  const seed = extra.seed;
  const xs: number[] = seed ? seed.xs.slice() : [0];
  const ys: number[] = seed ? seed.ys.slice() : [0];
  const cell = TILE_LEN;
  const grid = new Map<string, number[]>();
  const addPt = (i: number) => {
    const k = `${Math.floor(xs[i] / cell)},${Math.floor(ys[i] / cell)}`;
    const a = grid.get(k);
    if (a) a.push(i);
    else grid.set(k, [i]);
  };
  for (let i = 0; i < xs.length; i++) addPt(i);
  const LIMIT = TILE_LEN * 0.75;
  const blocked = (x: number, y: number, upto: number) => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (i < upto && Math.hypot(xs[i] - x, ys[i] - y) < LIMIT) return true;
    return false;
  };
  const angleOf = (heading: number, first: boolean, turn: number, d: Dir) => {
    const start = first ? 180 : heading + 180;
    return normDeg(d === 'CW' ? start - turn * 180 : start + turn * 180);
  };
  /** 선택 뒤로 몇 칸이나 막히지 않는지 (이후는 배율 유지·방향 유지, 막히면 방향만 바꿔 봄). */
  const run = (k: number, angle: number, m: number, d: Dir): number => {
    let x = xs[xs.length - 1] + TILE_LEN * Math.cos(degToRad(angle));
    let y = ys[ys.length - 1] + TILE_LEN * Math.sin(degToRad(angle));
    const sim: [number, number][] = [];
    const clash = (px: number, py: number) => blocked(px, py, xs.length - 1) || sim.slice(0, -2).some(([sx, sy]) => Math.hypot(sx - px, sy - py) < LIMIT);
    if (clash(x, y)) return 0;
    sim.push([x, y]);
    let h = angle;
    let dd = d;
    let mm = m;
    let carryR = 0;
    for (let j = 1; j <= lookahead && k + j < gaps.length; j++) {
      const g = gaps[k + j];
      if (g === 0) {
        if (extra.spike && extra.spikes?.has(k + j)) {
          // 동타 가시: 거의 되돌아가는 짧은 회전
          const sp = spikeAt(k + j, mm);
          h = angleOf(h, false, sp, dd);
          carryR += sp / mm;
        } else h = normDeg(h + 180); // 미드스핀: 제자리에서 되돌아 앞 타일 자리로
        x += TILE_LEN * Math.cos(degToRad(h));
        y += TILE_LEN * Math.sin(degToRad(h));
        sim.push([x, y]);
        continue;
      }
      if (fixedMults) mm = fixedMults[k + j];
      else {
        const os = opts(g, k + j);
        if (!os.includes(mm)) mm = os.reduce((a, b) => (Math.abs(Math.log2(g * b)) < Math.abs(Math.log2(g * a)) ? b : a));
      }
      const t = Math.max(1e-3, split(g * mm, k + j).turn - carryR * mm);
      carryR = 0;
      let a = angleOf(h, false, t, dd);
      let nx = x + TILE_LEN * Math.cos(degToRad(a));
      let ny = y + TILE_LEN * Math.sin(degToRad(a));
      if (!extra.loops?.has(k + j) && clash(nx, ny)) {
        const alt = angleOf(h, false, t, flipDir(dd));
        const ax = x + TILE_LEN * Math.cos(degToRad(alt));
        const ay = y + TILE_LEN * Math.sin(degToRad(alt));
        if (extra.noTwirl || clash(ax, ay)) return j;
        a = alt;
        dd = flipDir(dd);
        nx = ax;
        ny = ay;
      }
      x = nx;
      y = ny;
      h = a;
      sim.push([x, y]);
    }
    return lookahead + 1;
  };

  const plan: PathPlan = { turns: [], pauses: [], mults: [], twirls: [], dir: startDir };
  let dir = startDir;
  let heading = seed ? seed.heading : 0;
  let curM = 1;
  let carry = 0; // 동타 가시가 쓴 시간 (원래 박) — 다음 보통 타일에서 뺀다
  gaps.forEach((g, k) => {
    if (extra.zero?.has(k) && k > 0 && extra.spike && extra.spikes?.has(k)) {
      // 동타 가시: 속도·방향 그대로, 짧게 돌아 거의 되돌아간다 (원작 맵처럼)
      const sp = spikeAt(k, curM);
      heading = angleOf(heading, false, sp, dir);
      carry += sp / curM;
      plan.turns.push(sp);
      plan.pauses.push(0);
      plan.mults.push(curM);
      const i = xs.length - 1;
      xs.push(xs[i] + TILE_LEN * Math.cos(degToRad(heading)));
      ys.push(ys[i] + TILE_LEN * Math.sin(degToRad(heading)));
      addPt(xs.length - 1);
      return;
    }
    if (extra.zero?.has(k) && k > 0) {
      // 미드스핀: 회전 0, 속도·방향 그대로, 길은 되돌아간다
      heading = normDeg(heading + 180);
      plan.turns.push(0);
      plan.pauses.push(0);
      plan.mults.push(curM);
      const i = xs.length - 1;
      xs.push(xs[i] + TILE_LEN * Math.cos(degToRad(heading)));
      ys.push(ys[i] + TILE_LEN * Math.sin(degToRad(heading)));
      addPt(xs.length - 1);
      return;
    }
    let best: { c: number; m: number; d: Dir; angle: number; turn: number; pause: number } | null = null;
    // 첫 타일은 원래 템포
    const ms = k === 0 ? [fixedMults?.[0] ?? 1] : opts(g, k);
    for (const m of ms) {
      const sp0 = split(g * m, k);
      const pause = sp0.pause;
      const turn = Math.max(1e-3, sp0.turn - carry * m);
      const straight = Math.abs(turn - 1) < 1e-9 || Math.abs(turn - 2) < 1e-9;
      const inLoop = !!extra.loops?.has(k);
      for (const d of straight || extra.noTwirl || inLoop ? [dir] : [dir, flipDir(dir)]) {
        const angle = angleOf(heading, k === 0 && !seed, turn, d);
        const free = inLoop ? lookahead + 1 : run(k, angle, m, d);
        // 구간 배율이 정해져 있으면 거기서 벗어나는 데 큰 비용 (겹침을 피할 때만)
        const mc = fixedMults ? (m !== fixedMults[k] ? 125 : 0) : m !== curM ? 2.5 : 0;
        // 큰 방향은 몇 칸 앞 타일에서 새 타일까지의 방향으로 본다 (한 칸씩이면 방향을 맞추려 트윌이 너무 잦았다)
        let drift = 0;
        if (extra.goal && k > 0 && !inLoop) {
          const i0 = Math.max(0, xs.length - 1 - GOAL_SPAN);
          const nx = xs[xs.length - 1] + TILE_LEN * Math.cos(degToRad(angle)) - xs[i0];
          const ny = ys[ys.length - 1] + TILE_LEN * Math.sin(degToRad(angle)) - ys[i0];
          const len = Math.hypot(nx, ny);
          const c = len > 1e-6 ? (nx * Math.cos(degToRad(extra.goal(k))) + ny * Math.sin(degToRad(extra.goal(k)))) / len : -1;
          drift = (extra.goalWeight ?? 3) * (1 - c);
          // 뒤로 곧은 줄(연타)이 이어지면 그 방향으로 계속 가므로 그만큼 무겁게 (긴 연타가 엉뚱한 쪽으로 뻗어 나가
          // 큰 방향에서 멀어졌다가 되돌아오며 길을 가로질렀다)
          let straightRun = 0;
          for (let j = k + 1; j < gaps.length && straightRun < 8; j++) {
            const mj = fixedMults ? fixedMults[j] : m;
            const t = gaps[j] * mj;
            if (Math.abs(t - 1) < 1e-9 || Math.abs(t - 2) < 1e-9) straightRun++;
            else break;
          }
          drift *= 1 + straightRun;
        }
        const c = -Math.min(free, lookahead + 1) * 10 + mc + (d !== dir ? (extra.twirlBias?.has(k) ? -2 : extra.goal ? TWIRL_C : 1.2) : 0) + pen(g * m) * 1.5 + drift;
        if (!best || c < best.c - 1e-9) best = { c, m, d, angle, turn, pause };
      }
    }
    const b = best!;
    carry = 0;
    if (b.d !== dir) plan.twirls.push(k);
    dir = b.d;
    curM = b.m;
    heading = b.angle;
    plan.turns.push(b.turn);
    plan.pauses.push(b.pause);
    plan.mults.push(b.m);
    const i = xs.length - 1;
    xs.push(xs[i] + TILE_LEN * Math.cos(degToRad(b.angle)));
    ys.push(ys[i] + TILE_LEN * Math.sin(degToRad(b.angle)));
    addPt(xs.length - 1);
  });
  return plan;
}

/** 모든 소리를 타일로. 박을 찾지 못하면 null. */
export function autoChartFull(samples: Float32Array, sampleRate: number, opts: FullOptions = {}): AutoResult | null {
  const given = !!(opts.bpm && opts.bpm > 0);
  const est = given ? { bpm: opts.bpm!, offset: opts.offset ?? 0 } : estimateTempo(samples, sampleRate);
  if (!est) return null;
  const minGap = opts.minGapSec ?? 0.075;
  const maxDiv = opts.maxDiv ?? 48;
  const onsets = detectOnsets(samples, sampleRate, { sensitivity: opts.sensitivity, minGap: Math.min(minGap, 0.05), onProgress: opts.onProgress });
  let bpm = est.bpm;
  let first = est.offset;
  if (!given) {
    const t = songTempo(onsets, est);
    if (t) ({ bpm, first } = t);
  }
  const beat = 60 / bpm;
  while (first < 1) first += beat;
  const songEnd = samples.length / sampleRate - 0.3;

  // 1) 박 위치로 변환 + 템포 흔들림 보정 (정박·반박 근처의 뚜렷한 소리로 위상을 천천히 따라감)
  //    허용 박 단위 (단순한 것부터 — 오차 안에 드는 첫 단위): 정박·반박·16분·셋잇단·32분·6연음·64분·12연음·24·32분할.
  //    5·7·9·10연음은 (사용자 요청: 1/5·1/7·1/9·1/10 같은 연음도 맞춘다) 같은 간격으로 이어질 때만 아래 연음 줄 찾기에서 맞춘다
  //    — 한 개만 1/5 자리에 있는 소리는 대개 잡음이라 (정밀도가 떨어졌다). 최소 간격보다 촘촘한 단위는 제외.
  const fits = (d: number) => (d <= 4 || beat / d >= minGap * 0.95) && d <= maxDiv;
  const allowed = [1, 2, 4, 3, 6, 8, 12].filter(fits);
  const tolStrict = Math.min(0.015, beat * 0.05) / beat; // 15ms 또는 0.05박
  const tolCoh = Math.min(0.012, beat * 0.04) / beat;
  let drift = 0;
  const strengths = onsets.map((o) => o.s).sort((a, b) => a - b);
  const median = strengths.length ? strengths[Math.floor(strengths.length * 0.5)] : 0;
  const strongRef = strengths.length ? strengths[Math.floor(strengths.length * 0.9)] : 0;
  type Cand = { raw: number; q: number; err: number; s: number };
  const cands: Cand[] = [];
  for (const o of onsets) {
    if (o.t <= first + 0.02 || o.t >= songEnd) continue;
    const raw = (o.t - first) / beat - drift;
    let q = raw;
    let err = Infinity;
    for (const d of allowed) {
      const qq = Math.round(raw * d) / d;
      const e = Math.abs(qq - raw);
      if (e <= tolStrict) {
        q = qq;
        err = e;
        break;
      }
      if (e < err) {
        err = e;
        q = qq;
      }
    }
    const half = Math.round(raw * 2) / 2;
    if (o.s >= median && Math.abs(raw - half) < 0.12) drift += (raw - half) * 0.15;
    cands.push({ raw, q, err, s: o.s });
  }
  // 2) 리듬 일관성: 앞뒤 2박 안의 소리 중 16분 격자(정박·반박·16분)에 딱 맞는 비율.
  //    낮으면 박자가 아닌 구간(잡음·잔향·흔들리는 보컬). 격자가 촘촘할수록 우연히 맞기 쉬워 16분 격자만 본다.
  const coherent = cands.map((c) => Math.abs(Math.round(c.raw * 4) / 4 - c.raw) <= tolCoh);
  // 연음(셋·5·6·7·9·10·12연음): 16분 격자엔 안 맞아도, 세 개 넘게 같은 간격(1/d박)으로 이어지면 박자 있는 소리로 본다
  // (한 개만 우연히 맞는 것은 빼려고 줄로만 — 예전엔 연음 줄이 통째로 '박자 없는 구간'으로 버려졌다)
  const TUP = [3, 5, 6, 7, 9, 10, 12, 16, 24, 32].filter(fits);
  // 간격이 1/d박에서 벗어난 정도 (박) — 없으면 Infinity
  const stepErr = (i: number, j: number, d: number) => (i >= 0 && j < cands.length ? Math.abs(cands[j].raw - cands[i].raw - 1 / d) : Infinity);
  // i가 들어 있는 세 개짜리 줄(앞·가운데·뒤) 중 가장 고른 것의 오차
  const runErr = (i: number, d: number) =>
    Math.min(
      Math.max(stepErr(i - 1, i, d), stepErr(i, i + 1, d)),
      Math.max(stepErr(i - 2, i - 1, d), stepErr(i - 1, i, d)),
      Math.max(stepErr(i, i + 1, d), stepErr(i + 1, i + 2, d)),
    );
  for (let i = 0; i < cands.length; i++) {
    // 가장 고르게 맞는 연음 (1/6과 1/7은 0.024박 차이라 첫 번째로 맞는 것이 아니라 가장 잘 맞는 것)
    let bestD = 0;
    let bestE = tolCoh;
    for (const d of TUP) {
      const e = runErr(i, d);
      if (e <= bestE) {
        bestE = e;
        bestD = d;
      }
    }
    if (!bestD) continue;
    const c = cands[i];
    const q = Math.round(c.raw * bestD) / bestD;
    const e = Math.abs(q - c.raw);
    // 연음 줄인데 그 격자 자리가 지금 맞춘 자리보다 가까우면 그쪽으로 (먼저 맞춘 가까운 16분·32분 대신 — 1/7과 1/8은 90BPM에서 12ms 차이)
    if (e <= tolStrict && (!coherent[i] || e < c.err)) {
      c.q = q;
      c.err = e;
      coherent[i] = true;
    }
  }
  // 아주 약한 소리 하한 (가장 큰 소리 대비, 민감도 높을수록 낮게)
  const sens = Math.max(0, Math.min(1, opts.sensitivity ?? 0.55));
  const weakFloor = strongRef * (0.06 - 0.05 * sens);
  const keep: Cand[] = [];
  let lo = 0;
  let hi = 0;
  let inWin = 0;
  let cohWin = 0;
  for (let i = 0; i < cands.length; i++) {
    while (hi < cands.length && cands[hi].raw <= cands[i].raw + 2) {
      inWin++;
      if (coherent[hi]) cohWin++;
      hi++;
    }
    while (cands[lo].raw < cands[i].raw - 2) {
      inWin--;
      if (coherent[lo]) cohWin--;
      lo++;
    }
    const c = cands[i];
    if (c.err > tolStrict) continue; // 박 위치에서 벗어난 소리
    if (c.s < weakFloor) continue;
    // 잘게 쪼갠 위치(16분·셋잇단 등)는 주변 박 소리의 대표 세기에 비해 충분히 뚜렷해야 한다
    const onHalf = Math.abs(c.q * 2 - Math.round(c.q * 2)) < 1e-6;
    const local: number[] = [];
    for (let j = lo; j < hi; j++) if (coherent[j]) local.push(cands[j].s);
    local.sort((a, b) => a - b);
    const med = local.length ? local[local.length >> 1] : 0;
    if (c.s < med * (onHalf ? 0.25 - 0.15 * sens : 0.4 - 0.3 * sens)) continue;
    // 소리가 적은 구간은 우연히 맞을 수 있어 더 엄격하게 (분모에 여유 1.5)
    const rhythmic = cohWin / (inWin + 1.5) >= 0.5;
    if (!rhythmic && c.s < strongRef * 0.6) continue; // 박자 없는 구간에서는 아주 큰 소리만
    keep.push(c);
  }
  // 3) 최소 간격: 가까운 두 소리 중 더 큰 쪽
  const hits: number[] = [];
  const hitS: number[] = [];
  for (const c of keep) {
    if (c.q <= 0) continue;
    const k = hits.length - 1;
    if (k >= 0 && (c.q <= hits[k] + 1e-9 || (c.q - hits[k]) * beat < minGap - 1e-9)) {
      if (c.s > hitS[k] && (k === 0 || (c.q - hits[k - 1]) * beat >= minGap - 1e-9) && c.q > (hits[k - 1] ?? 0)) {
        hits[k] = c.q;
        hitS[k] = c.s;
      }
      continue;
    }
    hits.push(c.q);
    hitS.push(c.s);
  }
  if (hits.length < 8) return null;

  // 간격(원래 박) → 속도 배율·방향을 함께 계획 → 보이는 박 (2박 초과는 일시 공전)
  const gaps = hits.map((b, i) => b - (i === 0 ? 0 : hits[i - 1]));
  let st: StyledPlan;
  if (opts.speedUp === false) {
    const segs = restsToPauses(hits);
    const lay = layoutBest(segs.map((x) => x.turn));
    st = { turns: segs.map((x) => x.turn), pauses: segs.map((x) => x.pause), mults: gaps.map(() => 1), twirls: lay.twirls, dir: lay.dir, holds: gaps.map(() => false), midspins: [], path: lay.path };
  } else {
    // 속도 배율·방향을 함께 계획하고 원작 맵처럼 꾸민다 (동타·트윌) — 겹침이 늘지 않을 때만
    st = planStyled(gaps, hits, hitS, STYLE_LEVEL.full, undefined, bpm, opts.maxBpm ?? 250);
  }
  const mults = st.mults;
  const lay = { path: st.path, twirls: st.twirls, dir: st.dir };
  const actions = styledActions(st, bpm);
  const startBpm = Math.round(bpm * (mults[0] ?? 1) * 1000) / 1000;
  // 첫 박(타일 0 시각)은 원래 템포 기준 — 시작 배율이 1이 아니어도 박 시각은 곡에 맞다
  const settings = { ...defaultSettings(), bpm: startBpm, offset: Math.round(first * 1000) / 1000, songFile: opts.songFile ?? '', startDirection: lay.dir };
  const meta = {
    ...defaultMeta(),
    title: opts.title || '자동 생성 레벨',
    artist: '',
    author: 'ORBIT 자동 생성 (원곡 그대로)',
    difficulty: 10,
    previewStart: Math.round(Math.max(0, (samples.length / sampleRate) * 0.3) * 10) / 10,
  };
  let level: LevelData = { version: 1, meta, settings, path: lay.path, actions };
  if (opts.effects !== false) level = withEffects(level, analyzeForm(samples, sampleRate, bpm, first, onsets), bpm, first, fxSeed(samples, bpm));
  return {
    level,
    bpm,
    offset: settings.offset,
    tiles: lay.path.length + 1,
    twirls: lay.twirls.length,
  };
}

// ───────────────────────── 녹화 모드 (정리) ─────────────────────────

export interface RecordPlan {
  /** 새 타일 각도 (출발 타일 다음부터) */
  angles: number[];
  /** 상대 floor(0 = 출발 타일) 이벤트: Twirl·Pause·SetSpeed */
  actions: Action[];
  /** 지금 길 + 이미 있는 타일과 겹치는 수 */
  overlaps: number;
  /** 정리된 간격 (박) */
  gaps: number[];
}

/**
 * 누른 시각(출발 타일 기준 박) → 정리된 간격. 쌓인 박을 박자 단위(정박·반박·셋잇단·¼·⅛)로 맞춰
 * 손 떨림이 길 모양을 흔들지 않게 한다 (예전: 간격마다 15° 단위로 맞춰 어긋남이 쌓이고 각도가 제각각이었다).
 */
export function quantizeRecord(beats: number[], tol = 0.1, simulBeats = 0.1): number[] {
  // 늘 같은 만큼 이르거나 늦게 누르면(보정이 덜 됨) 모든 탭이 박에서 밀려 엉뚱한 단위로 맞춰졌다 → 전체 밀림을 먼저 찾아 뺀다
  // (동시에 누른 탭은 한 번만 넣어 계산)
  const singles = beats.filter((b, i) => i === 0 || b - beats[i - 1] >= simulBeats);
  const shift = recordShift(singles);
  const gaps: number[] = [];
  let prev = 0;
  let prevRaw = -Infinity;
  for (const b0 of beats) {
    // 동타: 거의 같은 순간(simulBeats 안)에 누른 두 번째 키 = 원작처럼 미드스핀(간격 0)
    if (b0 - prevRaw < simulBeats && gaps.length) {
      gaps.push(0);
      prevRaw = b0;
      continue;
    }
    prevRaw = b0;
    const b = b0 - shift;
    const q = quantizeBeat(b, tol, 8);
    if (q - prev < 1 / 8 - 1e-9) continue; // 같은 박에 따로 두 번 = 한 번
    gaps.push(q - prev);
    prev = q;
  }
  return gaps;
}

/** 탭 전체가 박(¼박 격자)에서 한쪽으로 밀린 정도 (박, −0.12~+0.12). 탭이 적으면 0. */
export function recordShift(beats: number[]): number {
  if (beats.length < 4) return 0;
  let best = 0;
  let bestCost = Infinity;
  for (let d = -0.12; d <= 0.12 + 1e-9; d += 0.005) {
    let c = 0;
    for (const b of beats) {
      const x = (b - d) * 4;
      c += Math.min(Math.abs(x - Math.round(x)) / 4, 0.05);
    }
    // 같으면 0에 가까운 쪽
    c += Math.abs(d) * 1e-3;
    if (c < bestCost) {
      bestCost = c;
      best = d;
    }
  }
  return Math.round(best * 1000) / 1000;
}

/** 녹화 '정리' 모드가 넣을 수 있는 이벤트 (끄면 그 이벤트 없이 만든다) */
export interface RecordAllow {
  /** 속도 변경 (SetSpeed) */
  speed: boolean;
  /** 회전 방향 바꾸기 (Twirl) */
  twirl: boolean;
  /** 일시 공전 (Pause) */
  pause: boolean;
  /** 동타 (Midspin) */
  midspin: boolean;
}
export const ALL_RECORD_EVENTS: RecordAllow = { speed: true, twirl: true, pause: true, midspin: true };

/**
 * 녹화 길 정리: 반박보다 촘촘하면 구간별 속도 변경으로 길을 펴고(번잡한 45° 소용돌이 대신), 회전 방향(Twirl)을 골라
 * 지나온 길 · 이미 있던 타일 위로 지나가지 않게 배치한다. quick = 녹화 중 미리보기 (한 가지만 계산).
 */
export function planRecording(
  gaps: number[],
  o: { bpm: number; dir: Dir; heading: number; existing: { x: number; y: number }[]; maxBpm?: number; quick?: boolean; allow?: RecordAllow },
): RecordPlan {
  const allow = { ...ALL_RECORD_EVENTS, ...o.allow };
  // 동타(미드스핀)를 뺐으면 함께 누른 키는 한 번으로
  if (!allow.midspin) gaps = gaps.filter((g, k) => g > 0 || k === 0);
  if (!gaps.length) return { angles: [], actions: [], overlaps: 0, gaps };
  const maxBpm = o.maxBpm ?? 250;
  // 원작 맵 6개(ofnr·Cardboard·Phantigma·QuomodocunquizE·CAT ROTATION·scam)를 세어 보니 일시 공전(Pause)은 100타일당 0~0.5개뿐
  // (Phantigma의 긴 연출 쉼만 예외) → 2박이 넘는 쉼은 그 구간을 느리게(×½·×¼) 해서 한 번의 회전으로. 속도 변경도 구간 단위(24~45타일마다).
  const ms = [...[...SPEED_MULTS, ...tupletMults(gaps)].filter((m) => m <= 2 || o.bpm * m <= maxBpm + 1e-6), 0.5, 0.25];
  const zero = new Set<number>();
  gaps.forEach((g, k) => {
    if (g === 0 && k > 0) zero.add(k);
  });
  const nextNonZero = (k: number) => {
    for (let j = k; j < gaps.length; j++) if (gaps[j] > 0) return gaps[j];
    return 1;
  };
  const g2 = gaps.map((g, k) => (g > 0 ? g : nextNonZero(k)));
  const fine = g2.some((g) => g < 0.5 - 1e-9);
  const long = g2.some((g) => g > 2 + 1e-9);
  // 속도 변경을 뺐으면 원래 속도로만 (촘촘하면 뾰족한 각, 2박 넘는 쉼은 일시 공전)
  // 일시 공전을 뺐으면 긴 쉼은 속도를 늦춰서 (둘 다 빼면 2박 넘는 쉼은 어쩔 수 없이 일시 공전)
  const useMults = allow.speed && (fine || long);
  const fixed = useMults ? chooseMults(g2, 14, ms, allow.pause ? 12 : 1000) : gaps.map(() => 1);
  const seed = { xs: o.existing.map((p) => p.x), ys: o.existing.map((p) => p.y), heading: o.heading };
  const spikes = spikeSet(zero);
  const nEx = o.existing.length;
  const build = (la: number, useFixed: boolean) => {
    const p = planPath(gaps, o.dir, la, useFixed ? fixed : undefined, useMults ? ms : [1], { seed, zero, noTwirl: !allow.twirl, spike: spikeTurn(o.bpm), spikes });
    // 각도
    const tw = new Set(p.twirls);
    const angles: number[] = [];
    let d = o.dir;
    let h = o.heading;
    p.turns.forEach((t, k) => {
      if (tw.has(k)) d = flipDir(d);
      const a = normDeg(d === 'CW' ? h + 180 - t * 180 : h + 180 + t * 180);
      angles.push(a);
      h = a;
    });
    // 겹침: 새 타일이 이미 있던 타일(출발 타일과 바로 앞 제외)이나 3칸 넘게 떨어진 새 타일과 0.6칸보다 가까움
    const xs = seed.xs.slice();
    const ys = seed.ys.slice();
    for (const a of angles) {
      xs.push(xs[xs.length - 1] + TILE_LEN * Math.cos(degToRad(a)));
      ys.push(ys[ys.length - 1] + TILE_LEN * Math.sin(degToRad(a)));
    }
    const grid = new Map<string, number[]>();
    let bad = 0;
    // 동타 가시 묶음 (두 칸 앞 타일 쪽으로 접히는 것이 원작 모양) — 그 안끼리는 겹침으로 안 센다
    const chainOf = new Map<number, number>();
    for (const k of zero) for (let i = nEx + k - 2; i <= nEx + k + 1; i++) if (!chainOf.has(i)) chainOf.set(i, chainOf.get(nEx + k - 3) ?? k);
    const sameChain = (i: number, j: number) => chainOf.has(i) && chainOf.get(i) === chainOf.get(j);
    for (let i = 0; i < xs.length; i++) {
      const cx = Math.floor(xs[i] / TILE_LEN);
      const cy = Math.floor(ys[i] / TILE_LEN);
      if (i >= nEx)
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (i - j >= 3 && !sameChain(i, j) && Math.hypot(xs[i] - xs[j], ys[i] - ys[j]) < TILE_LEN * 0.6) bad++;
      const key = `${cx},${cy}`;
      const arr = grid.get(key);
      if (arr) arr.push(i);
      else grid.set(key, [i]);
    }
    let changes = 0;
    for (let k = 1; k < p.mults.length; k++) if (p.mults[k] !== p.mults[k - 1]) changes++;
    const pauses = p.pauses.filter((x) => x > 0).length;
    return { p, angles, bad, score: bad * 1000 + pauses * 8 + changes * 3 + p.twirls.length };
  };
  let best = build(12, true);
  if (!o.quick)
    for (const la of [12, 24, 40])
      for (const f of useMults ? [true, false] : [true]) {
        if (la === 12 && f) continue;
        const c = build(la, f);
        if (c.score < best.score) best = c;
      }
  const { p } = best;
  const actions: Action[] = p.twirls.map((k) => ({ floor: k, type: 'Twirl' as const }));
  p.pauses.forEach((x, k) => {
    if (x > 0) actions.push({ floor: k, type: 'Pause', beats: x });
  });
  // 2~4동타는 미드스핀 대신 짧은 가시 타일 (원작 맵처럼), 더 긴 묶음만 미드스핀
  for (const k of zero) if (!spikes.has(k)) actions.push({ floor: k, type: 'Midspin' });
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  for (let k = 0; k < p.mults.length; k++) {
    const prev = k === 0 ? 1 : p.mults[k - 1];
    if (p.mults[k] !== prev) actions.push({ floor: k, type: 'SetSpeed', bpm: r3(o.bpm * p.mults[k]) });
  }
  // 녹화 끝 타일에서 원래 속도로 되돌림 (뒤에 이어 만드는 타일이 빨라지지 않게)
  const last = p.mults[p.mults.length - 1];
  if (last !== 1) actions.push({ floor: gaps.length, type: 'SetSpeed', bpm: r3(o.bpm) });
  return { angles: best.angles, actions: actions.sort((a, b) => a.floor - b.floor), overlaps: best.bad, gaps };
}
