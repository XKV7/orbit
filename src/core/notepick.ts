import type { SongForm, SectionKind } from './songform';

/**
 * 자동 채보의 '칠 소리 고르기' (쉬움~극한). 순수 함수.
 *
 * 사람이 만든 원작 맵 26개를 분석해 정한 방식 (#160):
 * - 사람 맵 간격 중앙값은 1/4박(16분), 연타가 길게 이어진다(G·U 수준). 예전 자동 채보는 가장 센 소리만 골라
 *   1분에 약 160타일(사람 중앙값 약 500)로 너무 쉬웠다 → 난이도마다 '한 박에 몇 개'(npb) 목표를 두고 채운다.
 * - 사람은 킥(저음)만이 아니라 멜로디·하이햇(중·고음)을 상대적으로 더 많이 친다 → 구간마다 가장 바쁘고 규칙적인
 *   대역(레이어)을 골라 그 레이어를 따라간다(그 레이어 소리에 가산점). 예전엔 순간마다 제일 큰 소리라 리듬이 오락가락했다.
 * - 같은 리듬이 반복되는 마디는 처음 고른 채보를 그대로 쓴다(외워서 칠 수 있게).
 */
export interface PickOnset {
  t: number;
  s: number;
  band: number;
}

export interface PickConfig {
  /** 한 박에 칠 개수 목표 (구간 세기에 따라 늘고 준다) */
  npb: number;
  /** 쓸 박 분할: 2 = 8분까지, 4 = 16분까지, 8 = 32분(+셋잇단이면 6연음)까지, 12 = 12연음까지 */
  div: 2 | 4 | 8 | 12;
  /**
   * 초당 타일 목표(곡 전체 평균). 있으면 npb 대신 이것에 맞춰 한 박 개수를 정하고, 실제로 고른 수가 모자라면 목표·채우기
   * 문턱을 바꿔 몇 번(최대 7번) 다시 고른다. PGU 단계별 값은 TUF 레벨 약 1000개의 중앙값 (P10 5.3·P15 8.2·G10 14.8·U15 31/초).
   */
  tps?: number;
  /** 초당 목표를 채우려고 빈 자리 채우기 문턱을 낮출 수 있는 하한 (없으면 FILL_MIN). 높은 단계일수록 낮게(연타 더) */
  fillMin?: number;
  /** 따라가는 레이어가 아닌 작은 소리 자리도 칠 자리로 (G·U — 채우기 대신 곡의 실제 소리로 밀도를 올린다) */
  looseAt?: boolean;
  /**
   * 연타 구간: 반 마디 세기 순위가 이 값 이상이고 소리가 있는 박은 16분 자리를 모두 친다 (G·U, 없으면 안 함).
   * 사람 G·U맵(BIKE G19: 16분 연타 곧은 줄을 반 마디씩 접은 빗 모양)은 센 곳을 연타로 채운다 — 곡에서 잡힌 소리만 치면
   * 사람의 1/3~1/2 밀도였다. 긴 연타는 길 짜기의 빗 접기(laneplan COMB)가 모양을 낸다.
   */
  streamAt?: number;
  /** 셋잇단(1/3박)도 */
  triplets: boolean;
  /**
   * 셋잇단을 '조금만': 친 타일 중 셋잇단 자리 비율 상한 (P10~G7). 곡에 셋잇단 소리가 분명할 때만 — 정박·1/3·2/3박이
   * 모두 있고 16분·반박 자리엔 소리가 없는 박, 또는 2박에 걸친 2/3박 간격 셋잇단(정박·2/3·4/3박). 사람 맵 P7~P19
   * 8개(TUF 레벨 확인): 셋잇단 자리 0~1.9%, 대개 2/3박 간격.
   */
  tripletRate?: number;
  /** 타일 사이 최소 시간 (초) */
  minGapSec: number;
}

/** 구간 큰 소리 대비 이 비율 아래는 치지 않음 (매우 어려움·극한은 3/4) */
export const RAW_FLOOR = 0.28;
/** 따라가는 레이어가 아닌 대역의 소리도 그 대역 중앙값의 이 배 넘게 크면 자리로 친다 */
export let AT_ANY = 0.75;
export function setAtAny(v: number): void {
  AT_ANY = v;
}

const KIND_FACTOR: Record<SectionKind, number> = { intro: 0.6, verse: 0.9, build: 1.0, drop: 1.3, break: 0.5, outro: 0.55 };

interface Slot {
  /** 첫 박 기준 박 위치 */
  b: number;
  /** 대역별 세기 (그 대역 중앙값으로 나눔) */
  sb: [number, number, number];
  /** 박 안 자리 무게 (정박 > 반박 > 16분 > 셋잇단) */
  metric: number;
  /** 원래 세기 중 가장 큰 것 (너무 약한 소리 거르기) */
  raw: number;
}

/** 박 안 자리 종류: 정박 = null, 셋잇단 = 'T', 반박·16분 = 'S' */
function gridKind(rel: number): 'T' | 'S' | null {
  const f = rel - Math.floor(rel + 1e-6);
  if (f < 1e-6) return null;
  // 셋잇단·6연음·12연음 자리(1/12 단위인데 1/8 단위가 아닌 곳) = T
  return Math.abs(f * 12 - Math.round(f * 12)) < 1e-6 && Math.abs(f * 8 - Math.round(f * 8)) > 1e-6 ? 'T' : 'S';
}

function median(xs: number[]): number {
  if (!xs.length) return 1;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1] || 1;
}

/** 박 위치 x(박)를 허용 격자에 맞춘다. 맞는 자리가 없으면 null */
function snap(x: number, beatSec: number, cfg: PickConfig): { b: number; metric: number } | null {
  const tol = Math.min(0.035 / beatSec, 0.09);
  const cands: { b: number; metric: number }[] = [];
  const sd = cfg.div === 12 ? 8 : cfg.div;
  const q4 = Math.round(x * sd) / sd;
  const frac4 = ((q4 % 1) + 1) % 1;
  const m4 = frac4 < 1e-6 ? 1 : Math.abs(frac4 - 0.5) < 1e-6 ? 0.7 : 0.5;
  cands.push({ b: q4, metric: m4 });
  if (cfg.triplets) {
    const tdiv = cfg.div === 12 ? 12 : cfg.div === 8 ? 6 : 3;
    const q3 = Math.round(x * tdiv) / tdiv;
    const frac3 = ((q3 % 1) + 1) % 1;
    // 조금만 모드: 16분 자리에 더 가까운 소리는 셋잇단으로 잡지 않는다 (16분을 안 쓰는 격자라 1/4박 소리가 1/3로 끌려갔다)
    const near16 = cfg.tripletRate !== undefined && Math.abs(Math.round(x * 4) / 4 - x) <= Math.abs(q3 - x);
    if (frac3 > 1e-6 && !near16) cands.push({ b: q3, metric: 0.45 });
  }
  let best: { b: number; metric: number } | null = null;
  let bestE = tol;
  for (const c of cands) {
    const e = Math.abs(c.b - x);
    if (e <= bestE) {
      bestE = e;
      best = c;
    }
  }
  return best;
}

/**
 * onsets(곡 시각)·템포·곡 구조 → 칠 박 위치(첫 박 기준, 오름차순).
 */
/** 채우기 문턱을 낮출 수 있는 하한 (1 = 그대로) */
export let FILL_MIN = 0.85;
export function setFillMin(v: number): void {
  FILL_MIN = v;
}
/** 같은 결(박자 단위)이 이 박 수보다 길게 이어지면 이어 가기를 어렵게 한다 (사람 맵: 같은 간격 연타 최장 중앙값 약 45타일) */
export let STREAM_BEATS = 24;
export function setStreamBeats(v: number): void {
  STREAM_BEATS = v;
}
/** 반 마디 세기 순위 → 밀도 배율의 곡선 지수 (클수록 조용한 곳·센 곳 차이가 큼; 사람 맵 10초당 밀도 변동계수 중앙값 0.40) */
export let RANK_POW = 1.6;
export function setRankPow(v: number): void {
  RANK_POW = v;
}
export function pickNotes(onsets: PickOnset[], bpm: number, first: number, form: SongForm, songEnd: number, cfg: PickConfig): number[] {
  if (!cfg.tps) return pickOnce(onsets, bpm, first, form, songEnd, cfg, 1);
  // 초당 목표: 곡마다 잡히는 소리 수가 달라 한 박 목표만으로는 모자라거나 넘친다 → 고른 수를 보고 다시 (최대 7번)
  const beat = 60 / bpm;
  const dur = Math.max(1, songEnd - first);
  const want = cfg.tps;
  let npb = want * beat;
  // 채우기 문턱은 단계마다 고정 — 모자란다고 계속 낮추면 소리 없는 자리까지 같은 연타로 메워졌다(사용자)
  const fill = cfg.fillMin ?? 1;
  let best: number[] = [];
  let bestErr = Infinity;
  let prevRate = 0;
  for (let i = 0; i < 7; i++) {
    const res = pickOnce(onsets, bpm, first, form, songEnd, { ...cfg, npb }, fill);
    const rate = res.length / dur;
    const err = Math.abs(Math.log(Math.max(rate, 0.05) / want));
    if (err < bestErr) {
      bestErr = err;
      best = res;
    }
    if (rate >= want * 0.92 && rate <= want * 1.1) break;
    const k = want / Math.max(rate, 0.05);
    // (연타 구간을 넓혀 목표를 채우면 곡 대부분이 같은 간격 연타 한 가지가 됐다 — 연타는 센 구간에만)
    npb *= Math.max(0.6, Math.min(2.2, k));
    // 한 박 목표를 올려도 더 늘지 않으면(곡의 소리를 다 잡음) 그만
    if (rate - prevRate < want * 0.01 && i > 0) break;
    prevRate = rate;
    // 모자라도 빈 자리 채우기는 조금만 느슨하게 — 예전엔 문턱을 0.12까지 낮춰 소리 없는 자리까지 메워, U20이 곡 내내
    // 같은 1/12박 일자 연타(간격 99%가 한 가지, 1152타일 직선)가 됐다(사용자). 곡에 소리가 없으면 목표보다 성겨도 된다.

  }
  return best;
}

function pickOnce(onsets: PickOnset[], bpm: number, first: number, form: SongForm, songEnd: number, cfg: PickConfig, fill: number): number[] {
  const beat = 60 / bpm;
  const nBeats = Math.floor((songEnd - first) / beat);
  if (nBeats < 8) return [];
  // 대역별 세기 정규화 (킥은 원래 크다 — 대역끼리 견줄 수 있게)
  const med = [0, 1, 2].map((b) => median(onsets.filter((o) => o.band === b).map((o) => o.s)));
  // 큰 소리 바로 뒤(120ms 안)의 같은 대역 작은 소리(그 소리의 40% 미만)는 꼬리·잔향 — 사람은 따로 치지 않는다
  const sorted = [...onsets].sort((a, b) => a.t - b.t);
  const clean: PickOnset[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const o = sorted[i];
    let masked = false;
    for (let j = i - 1; j >= 0 && o.t - sorted[j].t < 0.12; j--) if (sorted[j].band === o.band && sorted[j].s * 0.4 > o.s) masked = true;
    if (!masked) clean.push(o);
  }
  // 1) 격자 자리마다 대역별 세기
  const slots = new Map<string, Slot>();
  for (const o of clean) {
    const x = (o.t - first) / beat;
    if (x <= 0.01 || x >= nBeats) continue;
    const sn = snap(x, beat, cfg);
    if (!sn) continue;
    const key = sn.b.toFixed(4);
    let sl = slots.get(key);
    if (!sl) {
      sl = { b: sn.b, sb: [0, 0, 0], metric: sn.metric, raw: 0 };
      slots.set(key, sl);
    }
    const v = Math.min(4, o.s / med[o.band]);
    if (v > sl.sb[o.band]) sl.sb[o.band] = v;
    if (o.s > sl.raw) sl.raw = o.s;
  }
  // 목표 개수를 채우려고 거의 안 들리는 소리(잔향·잡음)까지 치지 않게: 곡의 큰 소리(상위 10%)의 25% 아래는 버림
  const raws = [...slots.values()].map((x) => x.raw).sort((a, b) => a - b);
  const loud = raws[Math.floor(raws.length * 0.9)] ?? 0;
  for (const [k, x] of slots) if (x.raw < loud * 0.25) slots.delete(k);
  const all = [...slots.values()].sort((a, b) => a.b - b.b);
  const minGapBeats = cfg.minGapSec / beat;
  /** 쉬움: 정박을 훨씬 더 선호 */
  const easy = cfg.npb < 1.2;
  const out: number[] = [];

  // 2) 구간마다 따라갈 레이어: 대역별 '격자 위 소리 합 × 규칙성(같은 간격이 이어지는 비율)'이 가장 큰 대역
  const sectionOf = (b: number) => form.sections.find((s) => b >= s.start && b < s.end) ?? form.sections[form.sections.length - 1];
  const leadOf = new Map<SectionKind | number, number>();
  form.sections.forEach((sec, i) => {
    const inSec = all.filter((s) => s.b >= sec.start && s.b < sec.end);
    let best = 0;
    let bestV = -1;
    for (let band = 0; band < 3; band++) {
      const hits = inSec.filter((s) => s.sb[band] >= 0.8);
      let reg = 0;
      for (let k = 2; k < hits.length; k++) if (Math.abs(hits[k].b - hits[k - 1].b - (hits[k - 1].b - hits[k - 2].b)) < 1e-6) reg++;
      // 사람 맵은 중·고음을 더 따라간다 → 약간 가산
      const v = hits.reduce((a, s) => a + Math.min(2, s.sb[band]), 0) * (0.5 + reg / Math.max(1, hits.length)) * (band === 0 ? 0.85 : 1);
      if (v > bestV) {
        bestV = v;
        best = band;
      }
    }
    leadOf.set(i, best);
  });

  const secLoud = new Map<number, number>();
  form.sections.forEach((sec, i) => {
    const r = all.filter((x) => x.b >= sec.start && x.b < sec.end).map((x) => x.raw).sort((a, b) => a - b);
    secLoud.set(i, r[Math.floor(r.length * 0.9)] ?? 0);
  });
  // 곡 세기 차이: 마디별 소리 합의 하위 20% / 상위 20%. 곡 내내 비슷하면(합성 킥 반복 등) 구간 종류·세기로
  // 개수를 거의 바꾸지 않는다 (form은 순위라 고른 곡에서도 '쉼'·'드랍'을 억지로 나눈다)
  const barSum: number[] = [];
  for (const sl of all) {
    const m = Math.floor((sl.b - form.barPhase) / 4);
    if (m >= 0) barSum[m] = (barSum[m] ?? 0) + sl.raw;
  }
  const bs = [...barSum].map((v) => v ?? 0).sort((a, b) => a - b);
  const p20 = bs[Math.floor(bs.length * 0.2)] ?? 0;
  const p80 = bs[Math.floor(bs.length * 0.8)] ?? 0;
  const contrast = p80 > 0 ? Math.max(0, Math.min(1, (1 - p20 / p80) / 0.5)) : 1;
  // 반 마디(2박)마다 세기 순위 0~1 — 사람 맵은 조용한 곳은 1박, 센 곳은 16분 연타로 밀도 차이가 크다
  // (사람 맵 'R': 10초당 타일 32~114, 예전 자동은 34~67로 거의 고르게)
  const halfSum = new Map<number, number>();
  for (const sl of all) {
    const hIdx = Math.floor((sl.b - form.barPhase) / 2);
    if (hIdx >= 0) halfSum.set(hIdx, (halfSum.get(hIdx) ?? 0) + Math.min(1.5, Math.max(...sl.sb)) + sl.raw / (loud || 1));
  }
  const nHalf = Math.ceil((nBeats - form.barPhase) / 2);
  const hv0 = Array.from({ length: nHalf }, (_, i) => halfSum.get(i) ?? 0);
  // 앞뒤 2마디를 섞어 부드럽게 (반 마디마다 들쭉날쭉하면 연타가 자꾸 끊겼다 — 사람은 구간 단위로 결을 정한다)
  const hv = hv0.map((_, i) => {
    let a = 0;
    let w = 0;
    for (let d = -2; d <= 2; d++) {
      const v = hv0[i + d];
      if (v === undefined) continue;
      const k = d === 0 ? 2 : 1;
      a += v * k;
      w += k;
    }
    return a / w;
  });
  const hSorted = [...hv].sort((a, b) => a - b);
  const halfRank = (i: number) => {
    const v = hv[i] ?? 0;
    let lo = 0;
    while (lo < hSorted.length && hSorted[lo] < v) lo++;
    let hi = lo;
    while (hi < hSorted.length && hSorted[hi] <= v) hi++;
    // 같은 값은 가운데 순위 (곡 내내 같은 세기면 0.5)
    return hSorted.length > 1 ? (lo + Math.max(lo, hi - 1)) / 2 / (hSorted.length - 1) : 0.5;
  };
  // 3) 마디마다 목표 개수만큼 — 반복되는 마디는 앞 채보를 그대로
  const barStart = form.barPhase;
  const barKeys: { vec: number[]; picks: number[]; kind: SectionKind }[] = [];
  let prevL = 0;
  let sameBeats = 0;
  let last = -Infinity;
  const light = cfg.triplets && cfg.tripletRate !== undefined;
  let tripHits = 0;
  /** 이어 친 연타 박 수 · 연타 뒤 쉬는 박 수 */
  let streamRun = 0;
  let streamRest = 0;
  /** 조금만 모드에서 지금 셋잇단을 더 넣어도 되나 (지금까지 친 타일 대비 비율) */
  const tripBudget = () => !light || tripHits + 3 <= (cfg.tripletRate ?? 0) * out.length + 1;
  for (let m = 0; barStart + m * 4 < nBeats; m++) {
    const b0 = barStart + m * 4;
    const b1 = b0 + 4;
    const secIdx = form.sections.findIndex((s) => b0 >= s.start && b0 < s.end);
    const sec = form.sections[Math.max(0, secIdx)] ?? sectionOf(b0);
    const lead = leadOf.get(Math.max(0, secIdx)) ?? 0;
    const inBar = all.filter((s) => s.b >= b0 && s.b < b1);
    // 마디 지문: 16칸(+셋잇단 12칸)에 레이어 세기 — 반복 마디 찾기
    const vec = new Array<number>(cfg.triplets ? 28 : 16).fill(0);
    for (const s of inBar) {
      const rel = s.b - b0;
      const i16 = Math.round(rel * 4);
      const v = s.sb[lead] + 0.3 * Math.max(...s.sb);
      if (Math.abs(rel * 4 - i16) < 1e-6) vec[i16] = Math.max(vec[i16], v);
      else if (cfg.triplets) vec[16 + Math.round(rel * 3)] = Math.max(vec[16 + Math.round(rel * 3)] ?? 0, v);
    }
    const norm = Math.hypot(...vec) || 1;
    let picks: number[] | null = null;
    let same: (typeof barKeys)[number] | null = null;
    for (let j = barKeys.length - 1; j >= Math.max(0, barKeys.length - 32); j--) {
      const k = barKeys[j];
      if ((k.kind === 'drop') !== (sec.kind === 'drop')) continue;
      const n2 = Math.hypot(...k.vec) || 1;
      let dot = 0;
      for (let i = 0; i < vec.length; i++) dot += vec[i] * k.vec[i];
      if (dot / (norm * n2) > 0.93) {
        same = k;
        break;
      }
    }
    {
      const kf = 1 + (KIND_FACTOR[sec.kind] - 1) * contrast;
      const score = (s: Slot) => {
        const lay = s.sb[lead];
        const any = Math.max(...s.sb);
        // 이어지는 연타(앞뒤 16분에도 레이어 소리)에 가산 — 사람 맵은 연타를 끊지 않고 친다
        const near = (d: number) => slots.get((s.b + d).toFixed(4))?.sb[lead] ?? 0;
        const stream = near(-1 / cfg.div) > 0.6 && near(1 / cfg.div) > 0.6 ? 0.35 : 0;
        return (lay * 1.0 + any * 0.45) * (easy ? 0.2 + s.metric : 0.6 + s.metric * 0.6) + stream;
      };
      // 이 구간의 큰 소리(상위 10%) 대비 너무 약한 소리는 목표 개수를 못 채워도 치지 않는다
      // (조용한 부분은 사람 맵처럼 성기게 — 예전엔 목표를 채우려고 잔향·꼬리까지 쳤다)
      const secRaw = secLoud.get(Math.max(0, secIdx)) ?? 0;
      const floorR = secRaw * (cfg.npb >= 2.5 ? RAW_FLOOR * 0.75 : RAW_FLOOR);
      const ok = (sl: Slot | undefined) => !!sl && Math.max(...sl.sb) > 0.35 && sl.raw >= floorR;
      // 따라가는 레이어(lead)의 소리가 있는 자리 — 아무 소리나 세면 하이햇 때문에 거의 늘 반박이 차서
      // 처음부터 끝까지 같은 반박 연타가 됐다 (사람 맵은 멜로디·킥 리듬을 따라 쉼표가 있다)
      const at = (rel: number) => {
        const sl = slots.get((b0 + rel).toFixed(4));
        return ok(sl) && (cfg.looseAt || sl!.sb[lead] >= 0.4 || Math.max(...sl!.sb) >= AT_ANY || sl!.raw >= secRaw * 0.6) ? sl! : null;
      };
      // 사람 맵처럼 '결'을 고른다: 반 마디(2박)마다 한 가지 박자 단위(2박·1박·반박·셋잇단·16분)를 정하고 그 단위의
      // 자리를 친다. 16분이 대부분 차 있으면 빈 자리도 채워 연타(스트림)로 — 예전엔 소리마다 따로 골라 반박·16분·셋잇단이
      // 마구 섞였고(사람 맵 'R'과 같은 곡: 사람 16분 41%·반박 26%·1박 24%, 자동은 반박 40%·1박 5%·5/12박 같은 간격),
      // 16분 연타가 끊겨 곧은 줄 대신 계단 모양이 됐다.
      const LEVELS = (cfg.div === 12 ? [12, 8, 6, 4, 3, 2, 1, 0.5] : cfg.div === 8 ? (cfg.triplets ? [8, 6, 4, 3, 2, 1, 0.5] : [8, 4, 2, 1, 0.5]) : cfg.triplets && !light ? [4, 3, 2, 1, 0.5] : light ? [...(cfg.div === 4 ? [4] : []), 3, 2, 1, 0.5] : cfg.div === 4 ? [4, 2, 1, 0.5] : [2, 1, 0.5]).filter((L) => 1 / L >= minGapBeats - 1e-6);
      const chosen: number[] = [];
      const canAdd = (rel: number, free = false) => {
        if (chosen.some((c) => Math.abs(c - rel) < minGapBeats - 1e-6)) return false;
        // 6·12연음 결은 원래 셋잇단·16분 자리가 섞여 있다
        if (free) return true;
        // 한 박 안에서 셋잇단과 16분·반박을 섞지 않는다 (5/12·1/6박 같은 어색한 간격)
        const kind = gridKind(rel);
        return !(kind && chosen.some((c) => Math.floor(c + 1e-6) === Math.floor(rel + 1e-6) && gridKind(c) && gridKind(c) !== kind));
      };
      for (let h0 = 0; h0 < 4; h0 += 2) {
        // 반 마디 목표 개수: 세기 순위로 크게 (난이도 npb의 0.4배 ~ 1.2배/박), 구간 종류는 절반만 반영
        const pr = halfRank(Math.floor((b0 + h0 - form.barPhase) / 2));
        // 조용한 곳은 성기게, 센 곳은 촘촘하게 (평균 배율은 약 0.8로 예전과 같게)
        const wantH = 2 * cfg.npb * (0.25 + 1.45 * Math.pow(pr, RANK_POW)) * (1 + (kf - 1) * 0.5);
        const before = chosen.length;
        // 박마다 결을 고른다 (반 마디 안에서도 1박은 4분, 다음 박은 셋잇단처럼 바뀔 수 있게)
        const wantB = wantH / 2;
        let nAll = 0;
        // 조금만 모드: 2박에 걸친 2/3박 간격 셋잇단 (정박·2/3·4/3박에 소리, 반박·1.5박엔 없음 — 둘째 정박의 킥은 그대로 둔다)
        if (light && 2 / 3 >= minGapBeats - 1e-6 && tripBudget()) {
          const tp = [h0, h0 + 2 / 3, h0 + 4 / 3];
          const clear = ![0.5, 1.5].some((d) => at(h0 + d));
          if (clear && tp.every((r) => at(r)) && tp.every((r) => canAdd(r))) {
            for (const r of tp) chosen.push(r);
            prevL = 1.5;
            continue;
          }
        }
        // 연타 구간: 센 반 마디는 16분(가장 촘촘한 4분할) 자리를 모두
        // 연타 단위: 목표 초당 타일(약간 넘게)에 가장 가까운 4·8분할 (105 BPM 곡의 U단계는 32분 — 16분만으로는 초당 7타일에 막혔다)
        let streamL = 0;
        if (cfg.div >= 4) {
          const goal = (cfg.tps ?? 0) * 1.15;
          let bestD = Infinity;
          for (const L of [4, 8]) {
            if (!LEVELS.includes(L)) continue;
            const d = Math.abs(Math.log((L * bpm) / 60 / Math.max(1, goal)));
            if (d < bestD) {
              bestD = d;
              streamL = L;
            }
          }
        }
        // 연타는 8박까지 잇고 2박은 쉰다 (사람 맵 같은 간격 연타 최장 중앙값 약 45타일 — 끝없이 이으면 '기관총' 채보)
        let resting = streamRest > 0;
        if (resting) streamRest -= 2;
        if (!resting && streamRun >= 8) {
          // 8박 연타 뒤 이 반 마디(2박)는 쉰다
          streamRun = 0;
          resting = true;
        }
        const canStream = !resting;
        if (cfg.streamAt !== undefined && streamL && pr >= cfg.streamAt && canStream) {
          streamRun += 2;
          for (let u0 = h0; u0 < h0 + 2; u0++) {
            // 그 박에 소리가 하나도 없으면(쉼) 연타하지 않는다
            const any = Array.from({ length: streamL }, (_, i) => i / streamL).some((d) => !!at(u0 + d) || ok(slots.get((b0 + u0 + d).toFixed(4))));
            if (!any) continue;
            for (let i = 0; i < streamL; i++) {
              const r = u0 + i / streamL;
              if (canAdd(r, true)) chosen.push(r);
            }
            nAll += streamL;
          }
          prevL = streamL;
          sameBeats = 0;
          continue;
        }
        if (!resting) streamRun = 0;
        for (let u0 = h0; u0 < h0 + 2; u0++) {
          const posOf = (c: number) => (c >= 1 ? Array.from({ length: Math.round(c) }, (_, i) => u0 + i / c) : u0 === h0 ? [u0] : []);
          let L = LEVELS[LEVELS.length - 1];
          let cov = 0;
          for (const c of LEVELS) {
            const pos = posOf(c);
            const have = pos.filter((r) => at(r)).length;
            // 목표보다 자리가 많아도 실제 소리 수가 목표 안이면 그 단위로 (빈 자리는 채우지 않음)
            if (have > wantB * 1.3 + 1e-6 && c !== LEVELS[LEVELS.length - 1] && !(light && c === 3)) continue;
            // 연타 뒤 쉬는 박은 연타보다 성기게 (같은 간격이 끝없이 이어지지 않게)
            if (resting && streamL && c >= streamL / 2 && c !== LEVELS[LEVELS.length - 1]) continue;
            const cv = pos.length ? have / pos.length : 0;
            // 셋잇단은 셋잇단 자리(1/3·2/3)가 둘 다 있고 16분 자리(1/4·3/4)엔 소리가 없어야 (16분 연타의 흔들림이 셋잇단으로 잡히곤 했다)
            const tripOk =
              c !== 3 ||
              (pos.slice(1).every((r) => at(r)) && !at(u0 + 0.25) && !at(u0 + 0.75) && (!light || (!!at(u0) && !at(u0 + 0.5) && tripBudget())));
            // 바로 앞 박과 같은 결이면 조금 덜 차 있어도 이어 간다 (연타를 끊지 않게)
            // 같은 결이 STREAM_BEATS박 넘게 이어졌으면 이어 가기 덤 대신 문턱을 올려, 곡에 빈틈이 있는 곳에서 끊기게
            const longRun = c === prevL && sameBeats >= STREAM_BEATS;
            const thr = ((c >= 3 ? 0.45 : c === 2 ? 0.5 : 0.35) + (longRun ? 0.2 : c === prevL ? -0.15 : 0)) * fill;
            if (tripOk && cv >= thr) {
              L = c;
              cov = cv;
              break;
            }
          }
          sameBeats = L === prevL ? sameBeats + 1 : 0;
          prevL = L;
          const pos = posOf(L);
          nAll += pos.length;
          const fillOk = pos.length <= wantB * 1.3 + 1e-6;
          for (const r of pos) {
            // 연타·일정한 박은 빈 자리도 채운다 (사람 맵은 스트림을 끊지 않는다)
            if ((at(r) || (fillOk && L >= 1 && sameBeats < STREAM_BEATS && cov >= (L >= 3 ? 0.6 : 0.7) * fill)) && canAdd(r, L >= 6)) chosen.push(r);
          }
        }
        const n = nAll;
        // 그 단위 밖의 또렷한 소리 몇 개 (당김음 등)
        const extra = inBar
          .filter((sl) => sl.b >= b0 + h0 && sl.b < b0 + h0 + 2 && ok(sl) && sl.raw >= secRaw * 0.6)
          .sort((a, b) => score(b) - score(a));
        let room = Math.max(easy ? 0 : 1, Math.floor(n * 0.25));
        for (const sl of extra) {
          if (room <= 0 || chosen.length - before >= wantH * 1.3) break;
          const rel = sl.b - b0;
          if (chosen.some((c) => Math.abs(c - rel) < 1e-6) || !canAdd(rel)) continue;
          // 조금만 모드: 셋잇단 자리는 위의 셋잇단 묶음으로만 (따로 끼우면 셋잇단이 상한을 훌쩍 넘었다)
          if (light && gridKind(rel) === 'T') continue;
          chosen.push(rel);
          room--;
        }
      }
      picks = chosen.sort((a, b) => a - b);
      // 같은 리듬의 앞 마디가 있으면 그 채보를 그대로 — 단, 이 마디에서 고른 쪽이 더 많이 잡으면(앞 마디는 곡 첫머리라
      // 덜 잡는 등) 이것을 쓰고 이후 같은 마디들도 이것을 따르게 한다
      // (조금만 모드: 셋잇단이 든 마디를 베끼면 셋잇단이 상한을 넘을 때는 베끼지 않는다)
      const tripCopy = light && same && !tripBudget() && same.picks.some((r) => gridKind(r) === 'T');
      if (same && !tripCopy) {
        if (same.picks.length >= picks.length) picks = same.picks;
        else same.picks = picks;
      }
    }
    barKeys.push({ vec, picks: picks!, kind: sec.kind });
    if (light) tripHits += picks!.filter((r) => gridKind(r) === 'T').length;
    for (const rel of picks!) {
      const b = b0 + rel;
      if (b - last < minGapBeats - 1e-6 || b <= 0) continue;
      out.push(b);
      last = b;
    }
  }
  // 마디 위상 앞(0~barPhase 박)의 소리
  return out.sort((a, b) => a - b);
}
