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
  /** 쓸 박 분할: 2 = 8분까지, 4 = 16분까지 */
  div: 2 | 4;
  /** 셋잇단(1/3박)도 */
  triplets: boolean;
  /** 타일 사이 최소 시간 (초) */
  minGapSec: number;
}

/** 구간 큰 소리 대비 이 비율 아래는 치지 않음 (매우 어려움·극한은 3/4) */
export const RAW_FLOOR = 0.28;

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

function median(xs: number[]): number {
  if (!xs.length) return 1;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1] || 1;
}

/** 박 위치 x(박)를 허용 격자에 맞춘다. 맞는 자리가 없으면 null */
function snap(x: number, beatSec: number, cfg: PickConfig): { b: number; metric: number } | null {
  const tol = Math.min(0.035 / beatSec, 0.09);
  const cands: { b: number; metric: number }[] = [];
  const q4 = Math.round(x * cfg.div) / cfg.div;
  const frac4 = ((q4 % 1) + 1) % 1;
  const m4 = frac4 < 1e-6 ? 1 : Math.abs(frac4 - 0.5) < 1e-6 ? 0.7 : 0.5;
  cands.push({ b: q4, metric: m4 });
  if (cfg.triplets) {
    const q3 = Math.round(x * 3) / 3;
    const frac3 = ((q3 % 1) + 1) % 1;
    if (frac3 > 1e-6) cands.push({ b: q3, metric: 0.45 });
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
export function pickNotes(onsets: PickOnset[], bpm: number, first: number, form: SongForm, songEnd: number, cfg: PickConfig): number[] {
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
  // 3) 마디마다 목표 개수만큼 — 반복되는 마디는 앞 채보를 그대로
  const barStart = form.barPhase;
  const barKeys: { vec: number[]; picks: number[]; kind: SectionKind }[] = [];
  let last = -Infinity;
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
    for (let j = barKeys.length - 1; j >= Math.max(0, barKeys.length - 32); j--) {
      const k = barKeys[j];
      if ((k.kind === 'drop') !== (sec.kind === 'drop')) continue;
      const n2 = Math.hypot(...k.vec) || 1;
      let dot = 0;
      for (let i = 0; i < vec.length; i++) dot += vec[i] * k.vec[i];
      if (dot / (norm * n2) > 0.93) {
        picks = k.picks;
        break;
      }
    }
    if (!picks) {
      const energy = form.bars[m] ?? 0.5;
      const kf = 1 + (KIND_FACTOR[sec.kind] - 1) * contrast;
      const ef = 1 + (Math.min(1.25, 0.6 + energy * 0.8) - 1) * contrast;
      const quota = Math.max(1, Math.round(cfg.npb * 4 * kf * ef));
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
      const ranked = inBar.filter((s) => Math.max(...s.sb) > 0.35 && s.raw >= secRaw * (cfg.npb >= 2.5 ? RAW_FLOOR * 0.75 : RAW_FLOOR)).sort((a, b) => score(b) - score(a));
      // 또렷한 소리(구간 큰 소리의 절반 넘게)는 레이어가 아니어도 먼저 — 목표 개수도 그만큼 늘림(상한 1.2배)
      // (쉬움은 정박 위주가 먼저라 이 우선순위를 쓰지 않음)
      const strong = (s: Slot) => !easy && s.raw >= secRaw * 0.5;
      ranked.sort((a, b) => Number(strong(b)) - Number(strong(a)) || score(b) - score(a));
      const want = Math.min(Math.round(quota * 1.2), Math.max(quota, ranked.filter(strong).length));
      const chosen: number[] = [];
      for (const s of ranked) {
        if (chosen.length >= want) break;
        const rel = s.b - b0;
        if (chosen.some((c) => Math.abs(c - rel) < minGapBeats - 1e-6)) continue;
        chosen.push(rel);
      }
      picks = chosen.sort((a, b) => a - b);
    }
    barKeys.push({ vec, picks, kind: sec.kind });
    for (const rel of picks) {
      const b = b0 + rel;
      if (b - last < minGapBeats - 1e-6 || b <= 0) continue;
      out.push(b);
      last = b;
    }
  }
  // 마디 위상 앞(0~barPhase 박)의 소리
  return out.sort((a, b) => a - b);
}
