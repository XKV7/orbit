/**
 * 띠 따라 길 짜기 (사용자: '맵 개별로', '곡 싱크, 맵 번잡X' → 사람 U맵처럼).
 *
 * 사람 맵(Phantigma·국사무쌍·LORELEI·QuomodocunquizE·Hello (BPM) 2025)을 그려 보면 길 전체가 한 방향으로 좁은 띠처럼
 * 나아가고, 그 안에서 연타는 곧은 줄·톱니로, 섞인 리듬은 접어 가며 쌓는다. 예전 길 짜기(planPath)는 겹치지 않게만 찾아
 * 사방으로 돌아다니다 꼬였다.
 *
 * 1) 프레이즈(2마디·긴 쉼에서 끊음)마다 속도 배율 하나: 보이는 회전 x = 간격 × 배율이 대부분 90°~180°(½~1박)가 되고,
 *    같은 간격 연타는 곧은 줄(180°)이 되게. 배율은 두 배·절반만 바꾼다(에디터 가이드 'BPM Speeds').
 * 2) 타일마다 회전 방향(트윌)을 골라 진행 방향이 띠 방향에 가깝게 — 곧은 타일(180°)은 방향이 상관없어 트윌하지 않는다.
 *    지나온 타일과 부딪히면 반대 방향, 몇 칸 앞까지 막히지 않는지 본다.
 * 3) 띠 방향은 8마디마다 조금씩(±35° 안에서) 기운다.
 */
import { TILE_LEN } from './math';
import type { Dir } from './types';

export interface LanePlan {
  turns: number[];
  pauses: number[];
  mults: number[];
  twirls: number[];
  dir: Dir;
  midspins: number[];
  path: number[];
  /** 의사동타 타일 번호 (가시처럼 앞 타일 쪽으로 접힌다 — 겹침 셈에서 동타처럼 뺀다) */
  pseudos: number[];
  /** 의사동타를 넣은 뒤 타일마다 치는 박 (곡 박) */
  hitBeats: number[];
}

const flip = (d: Dir): Dir => (d === 'CW' ? 'CCW' : 'CW');
const norm = (a: number) => ((a % 360) + 360) % 360;
const rad = (a: number) => (a * Math.PI) / 180;

/** 띠 방향(도): 오른쪽 아래로 흐르다 8마디마다 조금씩 기운다 */
const SWAY = [0, 25, -20, 35, 10, -30, 20, -10];
export let LANE_BASE = -60;
export function setLaneBase(v: number): void {
  LANE_BASE = v;
}

/** 보이는 회전(박)의 보기 좋음: ½~1박(90°~180°)이 좋고, 1박(곧게)은 연타에서 좋다 */
function turnCost(x: number): number {
  if (x < 0.124) return 50; // 22.5° 미만 — 거의 되돌아감
  if (x > 2 + 1e-9) return 6; // 일시 공전이 생김
  // 사람 G·U맵(TUF 무지개 테두리 137개) 타일 모양: 곧게 27% · 90° 17% · 120° 7% · 60° 3% · 45° 3% · 135° 1%
  // (30°·150°는 의사동타라 여기서 만들지 않는다) — 많이 쓰는 모양일수록 싸게
  const near = (v: number) => Math.abs(x - v) < 1e-6;
  if (near(1)) return -1;
  if (near(0.5) || near(1.5)) return TURN90;
  if (near(2 / 3) || near(4 / 3)) return 0.6;
  if (near(1 / 3) || near(5 / 3)) return 1.4;
  if (near(0.25) || near(1.75)) return 2.5;
  if (near(0.75) || near(1.25)) return 3;
  if (near(2)) return 8; // 360° 머리핀 — 고를 방향이 없어 지나온 길로 되돌아가 겹친다
  if (x < 0.25) return 6;
  return 1.8;
}
/** 90° 타일 비용 · 트윌 비용 (시험용으로 바꿀 수 있게) */
export let TURN90 = 0.3;
export let TWIRL_COST = 3.5;
/** 띠 반쪽 너비(칸) */
export let BAND = 3;
/** 바로 앞 타일에서도 트윌했으면 덧붙는 비용 (매 타일 트윌 = 계단 — 번잡하다. 사람 맵은 두세 타일마다 접는 ㄹ자) */
export let STAIR = 3;
/** 의사동타 두 타일 사이 최대 시간 (초) */
export const PSEUDO_SEC = 0.045;
/** 몇 칸 앞까지 막히지 않는지 볼지 */
export let LOOK = 16;
/** 띠에서 뒤로 물러나는 칸당 비용 */
export let BACK = 4;
/** ×3·×1.5 배율도 쓸지 — 쓰면 16분 연타가 135°로 바뀌어 사람 맵(135° 약 1%)과 달랐다 */
export let TRIP_MULTS = false;
/** 가시 박힌 곧은 줄(센 소리 뒤 2박 = 30° + 330°)의 비용 — 곧은 줄(−1)과 비슷하게 */
export let THORN = -0.8;
/** 지나온 타일 1칸 안에 붙을 때 타일당 비용 */
export let NEAR = 1;
/** 의사동타 뒤 남는 회전 하한 (박) */
export let PSEUDO_REST = 0.8;
/** 곧은 줄이면 허용하는 공전 BPM 상한 */
export let HARD_BPM = 2800;
/** 상한을 넘는 배율에서 곧지 않은 타일 하나의 비용 */
export let OVER_CAP = 5;
/**
 * 빗(ㄹ) 모양: 곧은 줄이 이만큼(타일) 넘게 이어지면 반 마디마다 접는다 (0 = 안 접음).
 * 사람 G·U맵(BIKE G19 30~45초)은 16분 연타를 곧은 줄 한 줄(반 마디)씩 놓고, 끝의 두 타일을 절반 속도로 90°+90° 꺾어
 * 되돌아오며 쌓는다 — 예전엔 긴 곧은 줄이 멀리 뻗어 지나온 길을 가로지르거나 120° 물결로 말렸다.
 */
export let COMB_MIN = 12;
export function setComb(v: number): void {
  COMB_MIN = v;
}
export function setLaneTune(t: { turn90?: number; twirl?: number; band?: number; stair?: number; hard?: number; look?: number; back?: number; near?: number; rest?: number; trip?: boolean }): void {
  if (t.stair !== undefined) STAIR = t.stair;
  if (t.look !== undefined) LOOK = t.look;
  if (t.trip !== undefined) TRIP_MULTS = t.trip;
  if (t.rest !== undefined) PSEUDO_REST = t.rest;
  if (t.near !== undefined) NEAR = t.near;
  if (t.back !== undefined) BACK = t.back;
  if (t.hard !== undefined) HARD_BPM = t.hard;
  if (t.band !== undefined) BAND = t.band;
  if (t.turn90 !== undefined) TURN90 = t.turn90;
  if (t.twirl !== undefined) TWIRL_COST = t.twirl;
}

export function lanePlan(gaps: number[], hitBeats: number[], opts: { bpm: number; maxBpm: number; startDir?: Dir; speedCost?: number; pseudo?: { rate: number; acc: number[] } }): LanePlan {
  const n = gaps.length;
  const maxM = opts.maxBpm / opts.bpm;
  const speedCost = opts.speedCost ?? 6;
  // 1) 프레이즈 나누기: 2마디(8박)마다, 1.5박 넘는 쉼 뒤에서
  const phrases: [number, number][] = [];
  let s = 0;
  for (let k = 1; k <= n; k++) {
    const bar = Math.floor((hitBeats[k] ?? Infinity) / 8) !== Math.floor((hitBeats[s] ?? 0) / 8);
    if (k === n || bar || gaps[k - 1] > 1.5 + 1e-9) {
      phrases.push([s, k]);
      s = k;
    }
  }
  // 2) 프레이즈마다 배율: 두 배·절반 계열(1/4 … 16) 중 비용이 가장 작은 것 (앞 프레이즈와 다르면 속도 변경 비용)
  // 곧은 줄(180°)은 공전 상한을 넘어도 된다 (빨리 도는 꺾임이 어렵지, 곧은 연타는 곡 박자 그대로 — 사람 P18 Vivid도 635 BPM 곧은 줄).
  // 상한을 넘는 배율에서는 곧지 않은 타일마다 비용을 크게.
  const hardM = Math.max(maxM, HARD_BPM / opts.bpm);
  // 셋잇단 구간은 ×3·×1.5로 곧게 (사람 U맵 — 120° 육각형으로 말리면 낙서처럼 꼬였다)
  const cands = (TRIP_MULTS ? [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16] : [0.25, 0.5, 1, 2, 4, 8, 16]).filter((m) => m <= hardM + 1e-9);
  const mults: number[] = new Array(n).fill(1);
  // 동적 계획: 프레이즈 i에서 배율 j까지의 최소 비용
  const P = phrases.length;
  const cost: number[][] = [];
  const back: number[][] = [];
  // 의사동타가 들어갈 센 소리 (칠 소리 중 세기 상위) — 그 뒤 2박(360°) 간격은 30° 가시 + 330°로 곧게 이어진다
  const strong = new Set<number>();
  if (opts.pseudo && opts.pseudo.rate > 0) {
    const accs = [...opts.pseudo.acc].sort((x, y) => x - y);
    const thr = accs[Math.max(0, Math.floor(accs.length * (1 - Math.min(0.95, opts.pseudo.rate * 1.3))))] ?? Infinity;
    opts.pseudo.acc.forEach((v, i) => {
      if (v >= thr) strong.add(i);
    });
  }
  const phraseCost = (i: number, m: number) => {
    const [a, b] = phrases[i];
    let c = 0;
    let same = 0;
    for (let k = a; k < b; k++) {
      const g = gaps[k];
      if (g <= 1e-9) continue;
      const x = g * m;
      // 사람 U맵의 '가시 박힌 곧은 줄': 센 소리 뒤 2박(360°)은 30° 가시 + 330°로 줄이 곧게 이어진다
      if (Math.abs(x - 2) < 1e-9 && strong.has(k - 1)) {
        c += THORN;
        continue;
      }
      c += turnCost(x);
      // 360° 머리핀 옆의 곧은 타일은 지나온 타일 위로 되돌아간다
      if (Math.abs(x - 2) < 1e-9 && ((k > a && Math.abs(gaps[k - 1] * m - 1) < 1e-9) || (k + 1 < b && Math.abs(gaps[k + 1] * m - 1) < 1e-9))) c += 15;
      if (m > maxM + 1e-9 && Math.abs(x - 1) > 1e-9) c += OVER_CAP;
      if (k > a && Math.abs(gaps[k] - gaps[k - 1]) < 1e-9) same++;
    }
    // 같은 간격 연타가 대부분이면 곧은 줄(1박)을 더 좋아한다 (사람 맵 연타는 곧은 줄·톱니)
    const run = same / Math.max(1, b - a - 1);
    if (run > 0.7) {
      const g = gaps[a + 1] ?? gaps[a];
      if (Math.abs(g * m - 1) < 1e-9) c -= (b - a) * 0.4;
    }
    return c;
  };
  for (let i = 0; i < P; i++) {
    cost.push([]);
    back.push([]);
    for (let j = 0; j < cands.length; j++) {
      const pc = phraseCost(i, cands[j]);
      if (i === 0) {
        cost[i].push(pc + (cands[j] === 1 ? 0 : 0.5));
        back[i].push(-1);
        continue;
      }
      let best = Infinity;
      let arg = 0;
      for (let q = 0; q < cands.length; q++) {
        const r = cands[j] / cands[q];
        const l2 = Math.abs(Math.log2(r));
        const pow2 = Math.abs(l2 - Math.round(l2)) < 1e-6;
        const ch = r === 1 ? 0 : (pow2 ? 1 : 1.5) * (l2 <= 2.01 ? speedCost : speedCost * 4);
        const c = cost[i - 1][q] + ch;
        if (c < best) {
          best = c;
          arg = q;
        }
      }
      cost[i].push(best + pc);
      back[i].push(arg);
    }
  }
  let j = cost[P - 1].indexOf(Math.min(...cost[P - 1]));
  for (let i = P - 1; i >= 0; i--) {
    for (let k = phrases[i][0]; k < phrases[i][1]; k++) mults[k] = cands[j];
    j = back[i][j] >= 0 ? back[i][j] : j;
  }
  // 2.2) 빗 모양 접기: 긴 곧은 줄(같은 배율·180°)에서 반 마디 경계 바로 앞 두 타일을 절반 속도로 (90° + 90° = 되돌아오기)
  const foldA = new Set<number>();
  const foldB = new Set<number>();
  /** 빗으로 접은 연타 구간 — 의사동타(30°+150°)를 넣으면 줄이 120° 꺾여 다른 줄과 겹쳤다 */
  const combRuns: [number, number][] = [];
  if (COMB_MIN > 0) {
    const st = (q: number) => q < n && gaps[q] > 1e-9 && Math.abs(gaps[q] * mults[q] - 1) < 1e-9;
    for (let k = 0; k < n; ) {
      if (!st(k)) {
        k++;
        continue;
      }
      let e = k;
      while (st(e)) e++;
      if (e - k >= COMB_MIN) {
        combRuns.push([k, e]);
        const g = gaps[k];
        // 한 줄 = 16타일 안 (접을 때마다 속도 아이콘이 둘 — 사람 BIKE는 8타일이지만 아이콘이 너무 많아진다)
        let P = 0.5;
        for (const c of [0.5, 1, 2, 4]) if (g > 0 && c / g <= 16 + 1e-9) P = c;
        let last = k;
        for (let f = k + 4; f + 3 < e; f++) {
          // f, f+1이 접는 경계 바로 앞 두 타일 (경계는 f+2번 타일이 치는 박)
          const b2 = hitBeats[f + 1] ?? 0;
          if (Math.abs(b2 / P - Math.round(b2 / P)) > g / (4 * P) || f - last < 4) continue;
          mults[f] /= 2;
          mults[f + 1] /= 2;
          foldA.add(f);
          foldB.add(f + 1);
          last = f + 2;
          f += 3;
        }
      }
      k = e;
    }
  }
  // 2.5) 의사동타 (사람 U맵: 화음·센 소리를 15°·30° 가시 두 타일로 — 국사무쌍 30° 모양 39%, Phantigma 27%).
  //      센 소리 뒤에 거의 동시(45ms 안)인 타일 하나를 끼우고, 다음 간격에서 그만큼 뺀다 (곡 시각 그대로).
  // 겹친 곳은 그 근처 의사동타를 빼고 다시 (최대 4번)
  const banned = new Set<number>();
  for (const [a, b] of combRuns) for (let q = a - 1; q <= b; q++) banned.add(q);
  let best: LanePlan | null = null;
  let bestOv = Infinity;
  for (let round = 0; round < 4; round++) {
    const { plan, orig } = expand(banned);
    const pairs = overlapPairs(plan.path, plan.pseudos, plan.midspins);
    if (pairs.length < bestOv) {
      bestOv = pairs.length;
      best = plan;
    }
    if (!pairs.length || !opts.pseudo) break;
    let more = false;
    for (const [i, j] of pairs)
      for (let q = Math.max(0, orig[Math.min(j, orig.length - 1)] - 6); q <= orig[Math.min(i, orig.length - 1)] + 1; q++)
        if (!banned.has(q)) {
          banned.add(q);
          more = true;
        }
    if (!more) break;
  }
  return best!;

  function expand(banned: Set<number>): { plan: LanePlan; orig: number[] } {
  const ps = new Map<number, number>();
  if (opts.pseudo && opts.pseudo.rate > 0) {
    const want = Math.round(n * opts.pseudo.rate);
    const acc = opts.pseudo.acc;
    const thorn = (k: number) => k + 1 < n && Math.abs(gaps[k + 1] * mults[k + 1] - 2) < 1e-9;
    // 가시 자리(2박 간격 앞 센 소리)가 먼저, 그다음 세기 순
    const order = [...Array(n).keys()].sort((a, b) => Number(thorn(b) && strong.has(b)) - Number(thorn(a) && strong.has(a)) || (acc[b] ?? 0) - (acc[a] ?? 0));
    for (const k of order) {
      if (ps.size >= want && !(thorn(k) && strong.has(k))) break;
      if (banned.has(k) || k + 1 >= n || gaps[k] <= 1e-9 || gaps[k + 1] <= 1e-9) continue;
      if (ps.has(k - 1) || ps.has(k + 1)) continue;
      const m = mults[k + 1];
      const V = opts.bpm * m;
      const t = 10 / V <= PSEUDO_SEC ? 1 / 6 : 5 / V <= PSEUDO_SEC ? 1 / 12 : 0;
      if (!t) continue;
      // 곧은 줄(180°) 위에만: 30° + 150° (사람 국사무쌍 30°·150°·330°). 90° 자리에 넣으면 30°+60°로 접혀 길이 엉켰다
      if (gaps[k + 1] * m - t < PSEUDO_REST - 1e-9) continue;
      ps.set(k, t / m);
    }
  }
  const G: number[] = [];
  const M: number[] = [];
  const HB: number[] = [];
  const PS = new Set<number>();
  const FB = new Set<number>();
  const O: number[] = [];
  let carry = 0;
  // 동타(간격 0)도 미드스핀 대신 가시(의사동타)로 — 미드스핀은 앞 타일 자리로 되돌아가 뒤 길이 지나온 타일과 겹쳤다
  const psT = (k: number, rest: number) => {
    const m = mults[k];
    const V = opts.bpm * m;
    const t = 10 / V <= PSEUDO_SEC ? 1 / 6 : 5 / V <= PSEUDO_SEC ? 1 / 12 : 1 / 12;
    return rest * m - t >= PSEUDO_REST - 1e-9 ? t / m : 0;
  };
  for (let k = 0; k < n; k++) {
    if (k > 0 && gaps[k] <= 1e-9 && carry === 0 && k + 1 < n) {
      const d = psT(k + 1, gaps[k + 1]);
      if (d > 0) {
        PS.add(G.length);
        G.push(d);
        M.push(mults[k]);
        HB.push(hitBeats[k] + d);
        O.push(k);
        carry = d;
        continue;
      }
    }
    if (foldB.has(k)) FB.add(G.length);
    G.push(gaps[k] - carry);
    M.push(mults[k]);
    HB.push(hitBeats[k]);
    O.push(k);
    carry = 0;
    const d = ps.get(k);
    if (d !== undefined) {
      PS.add(G.length);
      G.push(d);
      M.push(mults[k + 1]);
      HB.push(hitBeats[k] + d);
      O.push(k);
      carry = d;
    }
  }
  return { plan: place3(G, M, HB, PS, opts, FB), orig: O };
  }
}

/** 겹친 타일 쌍 (3칸 넘게 떨어진 타일이 0.6칸 안) — 의사동타·동타 가시 근처끼리는 뺀다 */
function overlapPairs(path: number[], pseudos: number[], mids: number[]): [number, number][] {
  const xs = [0];
  const ys = [0];
  for (const a of path) {
    xs.push(xs[xs.length - 1] + TILE_LEN * Math.cos(rad(a)));
    ys.push(ys[ys.length - 1] + TILE_LEN * Math.sin(rad(a)));
  }
  const spike = new Set<number>();
  for (const p of [...pseudos, ...mids]) for (let q = p - 2; q <= p + 2; q++) spike.add(q);
  const grid = new Map<string, number[]>();
  const out: [number, number][] = [];
  for (let i = 0; i < xs.length; i++) {
    const cx = Math.floor(xs[i] / TILE_LEN);
    const cy = Math.floor(ys[i] / TILE_LEN);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? [])
          if (i - j >= 3 && Math.hypot(xs[i] - xs[j], ys[i] - ys[j]) < TILE_LEN * 0.6 && !(spike.has(i) && spike.has(j) && i - j <= 6)) out.push([i, j]);
    const k = `${cx},${cy}`;
    const g = grid.get(k);
    if (g) g.push(i);
    else grid.set(k, [i]);
  }
  return out;
}

function place3(gaps: number[], mults: number[], hitBeats: number[], PS: Set<number>, opts: { startDir?: Dir }, FB: Set<number> = new Set()): LanePlan {
  const n = gaps.length;
  // 3) 방향 고르기
  const xs: number[] = [0];
  const ys: number[] = [0];
  const grid = new Map<string, number[]>();
  const add = (i: number) => {
    const key = `${Math.floor(xs[i] / TILE_LEN)},${Math.floor(ys[i] / TILE_LEN)}`;
    const a = grid.get(key);
    if (a) a.push(i);
    else grid.set(key, [i]);
  };
  add(0);
  const clash = (x: number, y: number, upto: number, extra: [number, number][] = []) => {
    const cx = Math.floor(x / TILE_LEN);
    const cy = Math.floor(y / TILE_LEN);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const q of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (q < upto - 2 && Math.hypot(x - xs[q], y - ys[q]) < TILE_LEN * 0.6) return true;
    return extra.slice(0, -2).some(([px, py]) => Math.hypot(x - px, y - py) < TILE_LEN * 0.6);
  };
  // 지나온 타일 바로 옆(1칸 안)도 조금 비싸게 — 틈 없이 붙어 가면 뒤에서 막혀 겹칠 수밖에 없었다
  const near = (x: number, y: number, upto: number) => {
    const cx = Math.floor(x / TILE_LEN);
    const cy = Math.floor(y / TILE_LEN);
    let c = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const q of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (q < upto - 4 && Math.hypot(x - xs[q], y - ys[q]) < TILE_LEN * 1.05) c++;
    return c * NEAR;
  };
  const lane = (k: number) => LANE_BASE + SWAY[Math.floor(Math.max(0, hitBeats[Math.min(k, hitBeats.length - 1)] ?? 0) / 32) % SWAY.length];
  const turns: number[] = [];
  const pauses: number[] = [];
  const twirls: number[] = [];
  const midspins: number[] = [];
  const path: number[] = [];
  const startDir = opts.startDir ?? 'CW';
  let dir: Dir = startDir;
  let heading = 0;
  const visible = (k: number) => {
    const x = gaps[k] * mults[k];
    if (x <= 2 + 1e-9) return { t: x, p: 0 };
    // 남는 박은 제자리 공전, 보이는 회전은 곧게(1박)~1.5박 — 360°(2박)로 남기면 지나온 길로 되돌아갔다
    const p = Math.floor(x - 1 + 1e-9);
    return { t: x - p, p };
  };
  const step = (h: number, t: number, d: Dir, first: boolean) => {
    const start = first ? 180 : h + 180;
    return norm(d === 'CW' ? start - t * 180 : start + t * 180);
  };
  // 띠: 중심선(시작점 o, 방향 lane) 둘레 BAND칸 안에서 자유롭게 — 가장자리 밖·뒤로 가면 비용.
  // (매 타일 진행 방향을 띠 쪽으로 맞추면 90° 타일마다 트윌하는 톱니만 나왔다 — 사람 맵은 띠 안에서 ㄹ자로 접는다)
  let ox = 0;
  let oy = 0;
  let laneDir = lane(0);
  let maxProg = 0;
  let lastTw = -9;
  const twc = (k: number, last: number) => TWIRL_COST + (k - last <= 1 ? STAIR : 0);
  const place = (x: number, y: number, k: number) => {
    const ux = Math.cos(rad(laneDir));
    const uy = Math.sin(rad(laneDir));
    const prog = ((x - ox) * ux + (y - oy) * uy) / TILE_LEN;
    const lat = Math.abs(-(x - ox) * uy + (y - oy) * ux) / TILE_LEN;
    void k;
    // 앞으로 조금씩 나아가면 덤 (제자리에서 옆으로만 오가지 않게)
    return Math.max(0, lat - BAND) ** 2 * 2 + Math.max(0, maxProg - prog - 1) * BACK - 0.3 * Math.max(-1, Math.min(1, prog - maxProg));
  };
  for (let k = 0; k < n; k++) {
    const { t, p } = visible(k);
    const ld = lane(k);
    if (ld !== laneDir) {
      // 띠 방향이 바뀌면 지금 자리에서 새 중심선
      laneDir = ld;
      ox = xs[xs.length - 1];
      oy = ys[ys.length - 1];
      maxProg = 0;
    }
    if (gaps[k] <= 1e-9) {
      // 동타: 제자리
      midspins.push(k);
      turns.push(0);
      pauses.push(0);
      heading = norm(heading + 180);
      path.push(heading);
      const i = xs.length - 1;
      xs.push(xs[i] + TILE_LEN * Math.cos(rad(heading)));
      ys.push(ys[i] + TILE_LEN * Math.sin(rad(heading)));
      add(xs.length - 1);
      continue;
    }
    let best: { d: Dir; a: number; c: number } | null = null;
    const straight = Math.abs(t - 1) < 1e-9 || Math.abs(t - 2) < 1e-9;
    // 빗 접기 둘째 타일은 회전 방향 그대로 (90° + 90° 같은 쪽 = 되돌아오기)
    for (const d of straight || FB.has(k) ? [dir] : [dir, flip(dir)]) {
      const a = step(heading, t, d, k === 0);
      const x = xs[xs.length - 1] + TILE_LEN * Math.cos(rad(a));
      const y = ys[ys.length - 1] + TILE_LEN * Math.sin(rad(a));
      let c = place(x, y, k) + near(x, y, xs.length) + (d !== dir ? twc(k, lastTw) : 0);
      // 바로 부딪히는 것은 앞을 못 보는 것(아래 최대 1200)보다 늘 나쁘게
      if (!PS.has(k) && clash(x, y, xs.length)) c += 1e5;
      // 몇 칸 앞까지 (방향은 띠 쪽으로 고르며) 막히지 않는지
      let h = a;
      let dd = d;
      let lt = d !== dir ? k : lastTw;
      let px = x;
      let py = y;
      const sim: [number, number][] = [[x, y]];
      // 고를 수 있는 타일 LOOK개까지 (곧은 줄은 고를 게 없어 세지 않는다 — 긴 곧은 줄이 지나온 길을 가로질렀다)
      let free = 0;
      for (let q = 1; free <= LOOK && q <= 96 && k + q < n; q++) {
        const v = visible(k + q).t;
        const st2 = Math.abs(v - 1) < 1e-9 || Math.abs(v - 2) < 1e-9;
        if (!st2) free++;
        if (gaps[k + q] <= 1e-9) break;
        let ok = false;
        let pick: { a: number; x: number; y: number; d: Dir; s: number } | null = null;
        for (const d2 of st2 || FB.has(k + q) ? [dd] : [dd, flip(dd)]) {
          const a2 = step(h, v, d2, false);
          const x2 = px + TILE_LEN * Math.cos(rad(a2));
          const y2 = py + TILE_LEN * Math.sin(rad(a2));
          if (!PS.has(k + q) && clash(x2, y2, xs.length + q, sim)) continue;
          const sc = place(x2, y2, k + q) + near(x2, y2, xs.length + q) + (d2 !== dd ? twc(k + q, lt) : 0);
          if (!pick || sc < pick.s) pick = { a: a2, x: x2, y: y2, d: d2, s: sc };
          ok = true;
        }
        if (!ok || !pick) {
          c += 200 * (LOOK + 2 - free) + 2000 / q;
          break;
        }
        c += pick.s * 0.5;
        h = pick.a;
        if (pick.d !== dd) lt = k + q;
        dd = pick.d;
        px = pick.x;
        py = pick.y;
        sim.push([px, py]);
      }
      if (!best || c < best.c) best = { d, a, c };
    }
    if (best!.d !== dir) {
      twirls.push(k);
      lastTw = k;
      dir = best!.d;
    }
    turns.push(t);
    pauses.push(p);
    path.push(best!.a);
    heading = best!.a;
    const i = xs.length - 1;
    xs.push(xs[i] + TILE_LEN * Math.cos(rad(heading)));
    ys.push(ys[i] + TILE_LEN * Math.sin(rad(heading)));
    add(xs.length - 1);
    const ux = Math.cos(rad(laneDir));
    const uy = Math.sin(rad(laneDir));
    maxProg = Math.max(maxProg, ((xs[i + 1] - ox) * ux + (ys[i + 1] - oy) * uy) / TILE_LEN);
  }
  return { turns, pauses, mults, twirls, dir: startDir, midspins, path, pseudos: [...PS], hitBeats };
}
