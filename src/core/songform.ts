/**
 * 곡 구조 나누기: 박(BPM·첫 박)과 음량·onset 밀도로 마디(4박) 단위 세기를 재고,
 * 4마디 프레이즈를 인트로·벌스·빌드업·드랍·쉼(브레이크)·끝으로 나눈다. 순수 함수.
 *
 * 사람이 만든 원작 맵은 연출(번쩍임·카메라·필터·색)을 이 경계와 드랍에 몰아 둔다 —
 * 자동 연출(`autofx.ts`)이 이 결과를 쓴다.
 */
export type SectionKind = 'intro' | 'verse' | 'build' | 'drop' | 'break' | 'outro';

export interface SongSection {
  /** 첫 박 기준 박 (포함) */
  start: number;
  /** 끝 박 (미포함) */
  end: number;
  kind: SectionKind;
  /** 0~1 상대 세기 */
  energy: number;
}

export interface SongForm {
  /** 마디 첫 박이 몇 번째 박부터인지 (0~3) */
  barPhase: number;
  /** 마디별 세기 0~1 (barPhase 기준 마디 0부터) */
  bars: number[];
  sections: SongSection[];
  /** 박마다 저음 강세 0~1 (카메라 펄스 자리 고르기) */
  kick: number[];
}

interface OnsetLike {
  t: number;
  s: number;
  band?: number;
}

function rankPct(xs: number[]): number[] {
  const idx = xs.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(xs.length).fill(0);
  idx.forEach(([, i], r) => (out[i] = xs.length > 1 ? r / (xs.length - 1) : 0.5));
  return out;
}

/**
 * samples: 모노 표본, bpm·first: 곡 템포와 첫 박(초), onsets: detectOnsets 결과.
 * 곡 끝(초)까지의 박 수를 쓰며 마디가 8개 미만이면 한 구간으로 돌려준다.
 */
/** 박마다 저·중·고음 에너지 (한 극 필터로 나눔, 로그) */
function bandEnergies(samples: Float32Array, sampleRate: number, first: number, beat: number, nBeats: number): number[][] {
  const aLo = Math.exp((-2 * Math.PI * 200) / sampleRate);
  const aHi = Math.exp((-2 * Math.PI * 2500) / sampleRate);
  const out = Array.from({ length: nBeats }, () => [0, 0, 0]);
  let lo = 0;
  let lp2 = 0;
  const start = Math.max(0, Math.floor(first * sampleRate));
  let k = 0;
  let next = Math.floor((first + beat) * sampleRate);
  let cnt = 0;
  for (let i = start; i < samples.length && k < nBeats; i++) {
    const x = samples[i];
    lo = (1 - aLo) * x + aLo * lo;
    lp2 = (1 - aHi) * x + aHi * lp2;
    const hi = x - lp2;
    const mid = lp2 - lo;
    const e = out[k];
    e[0] += lo * lo;
    e[1] += mid * mid;
    e[2] += hi * hi;
    cnt++;
    if (i >= next) {
      for (let b = 0; b < 3; b++) e[b] = Math.log(1e-9 + e[b] / Math.max(1, cnt));
      k++;
      cnt = 0;
      next = Math.floor((first + (k + 1) * beat) * sampleRate);
    }
  }
  for (; k < nBeats; k++) for (let b = 0; b < 3; b++) out[k][b] = Math.log(1e-9);
  return out;
}

export function analyzeForm(samples: Float32Array, sampleRate: number, bpm: number, first: number, onsets: OnsetLike[]): SongForm {
  const beat = 60 / bpm;
  const dur = samples.length / sampleRate;
  const nBeats = Math.max(1, Math.floor((dur - first) / beat));
  // 박마다 음량(RMS)·onset 세기 합·저음 onset
  const loud = new Array<number>(nBeats).fill(0);
  const dens = new Array<number>(nBeats).fill(0);
  const kick = new Array<number>(nBeats).fill(0);
  const step = Math.max(1, Math.floor(sampleRate * 0.005));
  for (let k = 0; k < nBeats; k++) {
    const a = Math.floor((first + k * beat) * sampleRate);
    const b = Math.min(samples.length, Math.floor((first + (k + 1) * beat) * sampleRate));
    let s = 0;
    let c = 0;
    for (let i = Math.max(0, a); i < b; i += step) {
      s += samples[i] * samples[i];
      c++;
    }
    loud[k] = c ? Math.sqrt(s / c) : 0;
  }
  for (const o of onsets) {
    const x = (o.t - first) / beat;
    const k = Math.floor(x + 0.08);
    if (k < 0 || k >= nBeats) continue;
    dens[k] += Math.min(o.s, 4);
    // 박 자리(±0.08박)의 저음(또는 대역 모를 때 아무) 소리 = 강세
    if (Math.abs(x - Math.round(x)) < 0.08 && (o.band === undefined || o.band === 0)) kick[Math.round(x)] = Math.max(kick[Math.round(x)] ?? 0, o.s);
  }
  // 박마다 특징 (저·중·고음 에너지, onset 밀도) — 차원마다 표준화
  const band = bandEnergies(samples, sampleRate, first, beat, nBeats);
  const feat = band.map((e, k) => [e[0], e[1], e[2], Math.log(1 + dens[k])]);
  for (let d = 0; d < 4; d++) {
    let m = 0;
    for (const f of feat) m += f[d];
    m /= feat.length;
    let v = 0;
    for (const f of feat) v += (f[d] - m) ** 2;
    const sd = Math.sqrt(v / feat.length) || 1;
    for (const f of feat) f[d] = (f[d] - m) / sd;
  }
  // 누적합으로 구간 평균을 빠르게
  const cum: number[][] = [[0, 0, 0, 0]];
  for (const f of feat) cum.push(cum[cum.length - 1].map((v, d) => v + f[d]));
  const meanOf = (a: number, b: number) => {
    a = Math.max(0, a);
    b = Math.min(nBeats, b);
    const n = Math.max(1, b - a);
    return cum[b].map((v, d) => (v - cum[a][d]) / n);
  };
  const dist = (x: number[], y: number[]) => Math.sqrt(x.reduce((s, v, d) => s + (v - y[d]) ** 2, 0));
  // 경계 세기: 앞 w박 평균과 뒤 w박 평균의 거리 (2마디·4마디 창 평균)
  const novelty = new Array<number>(nBeats + 1).fill(0);
  for (let k = 4; k <= nBeats - 4; k++) {
    let v = 0;
    for (const w of [8, 16]) v += dist(meanOf(k - w, k), meanOf(k, k + w));
    novelty[k] = v / 2;
  }
  // 마디 위상: 경계 세기가 마디 첫 박(4박 중 한 자리)에 가장 몰리는 자리 + 저음 강세
  const phaseScore = [0, 0, 0, 0];
  for (let k = 4; k <= nBeats - 4; k++) phaseScore[k % 4] += novelty[k] + 0.05 * Math.min(kick[k] ?? 0, 4);
  let barPhase = 0;
  for (let p = 1; p < 4; p++) if (phaseScore[p] > phaseScore[barPhase]) barPhase = p;

  // 마디 세기 = 음량 백분위·밀도 백분위 평균
  const nBars = Math.max(1, Math.floor((nBeats - barPhase) / 4));
  const bl: number[] = [];
  const bd: number[] = [];
  for (let m = 0; m < nBars; m++) {
    let l = 0;
    let d = 0;
    for (let j = 0; j < 4; j++) {
      const k = barPhase + m * 4 + j;
      l += loud[k] ?? 0;
      d += dens[k] ?? 0;
    }
    bl.push(l / 4);
    bd.push(d / 4);
  }
  const pl = rankPct(bl);
  const pd = rankPct(bd);
  // 음량이 아주 작은 마디(무음)는 백분위와 상관없이 0 쪽으로
  const maxL = Math.max(...bl, 1e-9);
  const bars = bl.map((l, m) => Math.min(1, (0.6 * pl[m] + 0.4 * pd[m]) * Math.min(1, (l / maxL) * 4)));

  const kickN = (() => {
    const s = [...kick].filter((v) => v > 0).sort((a, b) => a - b);
    const ref = s.length ? s[Math.floor(s.length * 0.9)] : 1;
    return kick.map((v) => Math.min(1, v / (ref || 1)));
  })();

  if (nBars < 8) {
    return { barPhase, bars, kick: kickN, sections: [{ start: 0, end: nBeats, kind: 'verse', energy: 0.5 }] };
  }

  // 경계: 마디 첫 박 중 경계 세기가 앞뒤 2마디 안에서 가장 크고 충분히 큰 곳 (2마디 넘게 떨어지게)
  const lines: number[] = [];
  for (let k = barPhase; k <= nBeats; k += 4) lines.push(k);
  const nv = lines.map((k) => novelty[k] ?? 0);
  const sortedNv = [...nv].sort((x, y) => x - y);
  const th = sortedNv[Math.floor(sortedNv.length * 0.7)];
  const cuts: number[] = [0];
  for (let i = 0; i < lines.length; i++) {
    const k = lines[i];
    if (k < 8 || k > nBeats - 8 || nv[i] < th) continue;
    let peak = true;
    for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 2); j++) if (j !== i && nv[j] > nv[i]) peak = false;
    if (peak && k - cuts[cuts.length - 1] >= 8) cuts.push(k);
  }
  cuts.push(nBeats);
  const barE = (k: number) => bars[Math.max(0, Math.min(nBars - 1, Math.floor((k - barPhase) / 4)))] ?? 0;
  const fine: { start: number; end: number; e: number }[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    let s0 = 0;
    let c = 0;
    for (let k = cuts[i]; k < cuts[i + 1]; k += 4) {
      s0 += barE(k);
      c++;
    }
    fine.push({ start: cuts[i], end: cuts[i + 1], e: c ? s0 / c : 0 });
  }
  const es = fine.map((p) => p.e);
  const sorted = [...es].sort((a, b) => a - b);
  const hiTh = Math.max(0.55, sorted[Math.floor(sorted.length * 0.6)]);
  const loTh = Math.min(0.4, sorted[Math.floor(sorted.length * 0.25)]);
  const kinds: SectionKind[] = fine.map((p) => (p.e >= hiTh ? 'drop' : p.e <= loTh ? 'break' : 'verse'));
  // 빌드업: 드랍 바로 앞 프레이즈가 드랍이 아니면
  for (let i = 1; i < kinds.length; i++) if (kinds[i] === 'drop' && kinds[i - 1] !== 'drop' && kinds[i - 1] !== 'build') kinds[i - 1] = 'build';
  // 인트로·끝: 앞뒤의 드랍 아닌 조용한 부분
  for (let i = 0; i < kinds.length && kinds[i] !== 'drop' && kinds[i] !== 'build'; i++) {
    if (fine[i].e > hiTh * 0.9) break;
    kinds[i] = 'intro';
  }
  for (let i = kinds.length - 1; i >= 0 && kinds[i] !== 'drop' && kinds[i] !== 'build'; i--) kinds[i] = 'outro';
  // 같은 종류가 이어지면 합친다
  const sections: SongSection[] = [];
  fine.forEach((p, i) => {
    const last = sections[sections.length - 1];
    if (last && last.kind === kinds[i]) {
      const w0 = last.end - last.start;
      const w1 = p.end - p.start;
      last.energy = (last.energy * w0 + p.e * w1) / (w0 + w1);
      last.end = p.end;
    } else sections.push({ start: p.start, end: p.end, kind: kinds[i], energy: p.e });
  });
  return { barPhase, bars, kick: kickN, sections };
}
