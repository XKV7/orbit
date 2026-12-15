/**
 * 사람 맵 패턴으로 길 짜기 (사용자: '맵 개별로' → 사람 맵 패턴으로).
 *
 * 예전 길 짜기(planPath)는 소리를 고른 뒤 '겹치지 않게'만 길을 찾아, 같은 톱니(지그재그)만 이어지거나 일직선·엉킴을 오갔다.
 * 여기서는 연속한 간격(리듬)이 같은 자리에서 사람 맵이 실제로 쓴 회전 각·트윌을 사전(`HUMAN_PATTERNS`)에서 찾아 쓴다.
 * 긴 창(8음)부터 찾고 없으면 4·2·1음으로 줄인다. 후보마다 길을 그려 보고 겹침·속도 변경·많이 쓴 정도·큰 방향으로 점수를 매긴다.
 * 같은 리듬이 다시 나오면 같은 모양을 먼저 (사람 맵처럼 반복 구간은 같은 모양).
 *
 * 각 = 회전 박 t(180° = 1)이고, 그 타일의 속도 배율 m = t / 간격 — 사람이 쓴 각을 그대로 쓰면 속도(배율)가 정해진다.
 */
import { HUMAN_PATTERNS } from './humanPatterns';
import { TILE_LEN } from './math';
import type { Dir } from './types';

export interface PatternPlan {
  turns: number[];
  pauses: number[];
  mults: number[];
  twirls: number[];
  dir: Dir;
  /** 회전 0(제자리 동타) 타일 */
  midspins: number[];
  path: number[];
  /** 사전에서 찾은 타일 비율 (나머지는 가장 가까운 각) */
  matched: number;
}

const WINDOWS = [8, 4, 2, 1];
/** 겹침 1개 비용 · 속도 변경 비용 · 두 배/절반이 아닌 속도 변경 비용 · 큰 방향에서 벗어난 정도 비용 · 사전 빈도 가중 */
const CLASH = 1000;
const SPEED = 60;
const ODD_SPEED = 40;
const GOAL = 2;
const FREQ = 4;
const REPEAT_BONUS = 6;
/** 긴 창(사람이 쓴 긴 모양)을 쓰는 덤 */
const LONG_BONUS = 3;
/** 모양 뒤로 이어 그려 볼 칸 수 */
const LOOKAHEAD = 10;

const flip = (d: Dir): Dir => (d === 'CW' ? 'CCW' : 'CW');
const norm = (a: number) => ((a % 360) + 360) % 360;
const rad = (a: number) => (a * Math.PI) / 180;

type Variant = { tok: { t: number; tw: boolean }[]; count: number };

function parse(v: string): { t: number; tw: boolean }[] {
  return v.split(',').map((s) => ({ t: (parseInt(s, 10) * 15) / 180, tw: s.endsWith('t') }));
}

const cache = new Map<string, Variant[]>();
function lookup(L: number, key: string): Variant[] {
  const ck = L + '|' + key;
  let v = cache.get(ck);
  if (!v) {
    v = (HUMAN_PATTERNS[String(L)]?.[key] ?? []).map(([s, c]) => ({ tok: parse(s), count: c }));
    cache.set(ck, v);
  }
  return v;
}

/** 간격(박) → 사전 키 토큰 (1/24박, 맞지 않으면 null) */
function token(g: number, scale: number): number | null {
  const u = g * scale * 24;
  const r = Math.round(u);
  return Math.abs(u - r) < 0.15 && r >= 0 && r <= 96 ? r : null;
}

/** 사전 박 단위(사람 맵 기준 박)에 맞는 배율: 우리 박 × scale = 사전 박. 사전에 가장 많이 들어맞는 쪽 */
export function patternScale(gaps: number[]): number {
  let best = 1;
  let bestN = -1;
  for (const s of [1, 2, 0.5]) {
    let n = 0;
    for (const g of gaps) {
      const t = token(g, s);
      if (t !== null && lookup(1, String(t)).length) n += lookup(1, String(t))[0].count > 50 ? 1 : 0.3;
    }
    if (n > bestN + 1e-9) {
      bestN = n;
      best = s;
    }
  }
  return best;
}

export function patternPlan(gaps: number[], opts: { bpm: number; maxBpm: number; startDir?: Dir; goal?: (k: number) => number; seed?: number }): PatternPlan {
  const n = gaps.length;
  const scale = patternScale(gaps);
  const maxM = opts.maxBpm / opts.bpm;
  const xs: number[] = [0];
  const ys: number[] = [0];
  const grid = new Map<string, number[]>();
  const cell = (x: number, y: number) => `${Math.floor(x / TILE_LEN)},${Math.floor(y / TILE_LEN)}`;
  const add = (i: number) => {
    const k = cell(xs[i], ys[i]);
    const a = grid.get(k);
    if (a) a.push(i);
    else grid.set(k, [i]);
  };
  add(0);
  const clash = (x: number, y: number, upto: number): boolean => {
    const cx = Math.floor(x / TILE_LEN);
    const cy = Math.floor(y / TILE_LEN);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (j < upto - 2 && Math.hypot(x - xs[j], y - ys[j]) < TILE_LEN * 0.6) return true;
    return false;
  };

  const turns: number[] = [];
  const mults: number[] = [];
  const twirls: number[] = [];
  const midspins: number[] = [];
  const path: number[] = [];
  let dir: Dir = opts.startDir ?? 'CW';
  let heading = 0;
  let curM = 1;
  let matched = 0;
  const memory = new Map<string, string>();

  /** 후보 하나를 i부터 그려 본 비용과 결과 */
  const tryVariant = (i: number, tok: { t: number; tw: boolean }[]) => {
    let h = heading;
    let d = dir;
    let m = curM;
    let cost = 0;
    let x = xs[xs.length - 1];
    let y = ys[ys.length - 1];
    const res: { t: number; m: number; tw: boolean; a: number; x: number; y: number }[] = [];
    const pts: [number, number][] = [];
    for (let j = 0; j < tok.length; j++) {
      const g = gaps[i + j];
      const { t, tw } = tok[j];
      if (t <= 0 && g > 1e-9) return null; // 제자리는 동타 자리에만
      let mm = m;
      if (g > 1e-9) {
        mm = t / g;
        if (mm > maxM * 1.001 || mm < 0.24) return null;
        if (Math.abs(mm / m - 1) > 1e-3) {
          const l = Math.log2(mm / m);
          cost += SPEED + (Math.abs(l - Math.round(l)) < 1e-6 && Math.abs(l) <= 2 ? 0 : ODD_SPEED);
        } else mm = m;
      }
      if (tw) d = flip(d);
      const start = i + j === 0 ? 180 : h + 180;
      const a = norm(d === 'CW' ? start - t * 180 : start + t * 180);
      const nx = x + TILE_LEN * Math.cos(rad(a));
      const ny = y + TILE_LEN * Math.sin(rad(a));
      const idx = xs.length + j;
      if (clash(nx, ny, idx) || pts.slice(0, -2).some(([px, py]) => Math.hypot(nx - px, ny - py) < TILE_LEN * 0.6)) cost += CLASH;
      if (opts.goal) cost += GOAL * (1 - Math.cos(rad(a - opts.goal(i + j)))) * 0.5;
      res.push({ t, m: mm, tw, a, x: nx, y: ny });
      pts.push([nx, ny]);
      x = nx;
      y = ny;
      h = a;
      m = mm;
    }
    // 앞보기: 이 모양 뒤로 LOOKAHEAD칸을 지금 배율로 이어 그려 막히지 않는지 (막히면 방향만 바꿔 봄)
    let dd = d;
    let k = i + tok.length;
    for (let s = 0; s < LOOKAHEAD && k < n; s++, k++) {
      const t = gaps[k] * m;
      if (!(t > 0.05 && t <= 2)) break;
      let ok = false;
      for (const dc of [dd, flip(dd)]) {
        const a = norm(dc === 'CW' ? h + 180 - t * 180 : h + 180 + t * 180);
        const nx = x + TILE_LEN * Math.cos(rad(a));
        const ny = y + TILE_LEN * Math.sin(rad(a));
        if (clash(nx, ny, xs.length + tok.length + s) || pts.slice(0, -2).some(([px, py]) => Math.hypot(nx - px, ny - py) < TILE_LEN * 0.6)) continue;
        x = nx;
        y = ny;
        h = a;
        dd = dc;
        pts.push([nx, ny]);
        ok = true;
        break;
      }
      if (!ok) {
        cost += CLASH * 0.3 * (LOOKAHEAD - s);
        break;
      }
    }
    return { cost, res, d };
  };

  let i = 0;
  while (i < n) {
    let chosen: { res: { t: number; m: number; tw: boolean; a: number; x: number; y: number }[]; d: Dir } | null = null;
    let take = 1;
    let bestPer = Infinity;
    let bestMem: [string, string] | null = null;
    for (const L of WINDOWS) {
      if (i + L > n) continue;
      const toks: number[] = [];
      for (let j = 0; j < L; j++) {
        const tk = token(gaps[i + j], scale);
        if (tk === null) break;
        toks.push(tk);
      }
      if (toks.length < L) continue;
      const key = toks.join(',');
      const vs = lookup(L, key);
      if (!vs.length) continue;
      const total = vs.reduce((s, v) => s + v.count, 0);
      const prev = memory.get(L + '|' + key);
      let best: { cost: number; res: { t: number; m: number; tw: boolean; a: number; x: number; y: number }[]; d: Dir; v: string } | null = null;
      for (const v of vs) {
        const vk = v.tok.map((q) => q.t + (q.tw ? 't' : '')).join(',');
        const r = tryVariant(i, v.tok);
        if (!r) continue;
        const c = r.cost - FREQ * Math.log(v.count / total + 1e-3) - (prev === vk ? REPEAT_BONUS : 0);
        if (!best || c < best.cost) best = { cost: c, res: r.res, d: r.d, v: vk };
      }
      if (!best) continue;
      // 창 길이마다 가장 좋은 후보를 비교: 타일당 비용 − 긴 창 덤 (긴 창은 앞 절반만 확정하고 다시 찾는다)
      const tk = L <= 2 ? L : Math.ceil(L / 2);
      const per = best.cost / L - LONG_BONUS * Math.log2(L + 1);
      if (per < bestPer) {
        bestPer = per;
        chosen = best;
        take = tk;
        bestMem = [L + '|' + key, best.v];
      }
    }
    if (chosen && bestMem) {
      memory.set(bestMem[0], bestMem[1]);
      matched += take;
    }
    if (!chosen) {
      // 사전에 없는 간격: 지금 배율로 그대로, 겹치면 방향을 바꿔 본다
      const g = gaps[i];
      let m = curM;
      let t = g * m;
      while (t > 1.5 + 1e-9 && m > 0.25) {
        m /= 2;
        t = g * m;
      }
      while (t < 0.25 - 1e-9 && m * 2 <= maxM) {
        m *= 2;
        t = g * m;
      }
      const a1 = tryVariant(i, [{ t: Math.max(t, 1e-3), tw: false }]);
      const a2 = tryVariant(i, [{ t: Math.max(t, 1e-3), tw: true }]);
      const r = [a1, a2].filter(Boolean).sort((p, q) => p!.cost - q!.cost)[0];
      chosen = r ? { res: r.res, d: r.d } : { res: [{ t, m, tw: false, a: norm(heading + 180 - t * 180), x: xs[xs.length - 1], y: ys[ys.length - 1] }], d: dir };
      take = 1;
    }
    // 확정
    let d = dir;
    for (let j = 0; j < take; j++) {
      const r = chosen.res[j];
      if (r.tw) {
        d = flip(d);
        twirls.push(i + j);
      }
      turns.push(r.t);
      mults.push(r.m);
      if (r.t <= 1e-9) midspins.push(i + j);
      path.push(r.a);
      xs.push(r.x);
      ys.push(r.y);
      add(xs.length - 1);
      heading = r.a;
      curM = r.m;
    }
    dir = d;
    i += take;
  }
  return { turns, pauses: turns.map(() => 0), mults, twirls, dir: opts.startDir ?? 'CW', midspins, path, matched: matched / Math.max(1, n) };
}
