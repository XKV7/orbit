/**
 * 에디터 타임라인 '악기별 보기': 음원을 음역대(대략 악기 묶음)로 나눈다.
 * 진짜 악기 분리가 아니라 주파수 대역이라, 같은 음역의 악기(킥과 베이스 등)는 한 줄에 섞인다.
 * 여기는 DOM 없는 계산만 (대역 정의·피크·소리 시작점·재생 음량). 필터는 src/audio/bands.ts.
 */

export interface BandDef {
  /** 줄 이름 */
  name: string;
  /** 대표 악기 (안내) */
  hint: string;
  /** 대역 (Hz) — lo 0 = 저역 통과만, hi 0 = 고역 통과만 */
  lo: number;
  hi: number;
  color: string;
}

export const BANDS: BandDef[] = [
  { name: '저음', hint: '킥·베이스', lo: 0, hi: 150, color: '#ff6b6b' },
  { name: '중저음', hint: '스네어 몸통·보컬·피아노', lo: 150, hi: 800, color: '#ffb84d' },
  { name: '중고음', hint: '리드·신스·스네어 소리', lo: 800, hi: 4000, color: '#5ee08a' },
  { name: '고음', hint: '하이햇·심벌', lo: 4000, hi: 0, color: '#6cc6ff' },
];

/** 피크 배열 초당 개수 (파형과 같음) */
export const BAND_RATE = 200;

export interface BandState {
  /** 타임라인을 대역별 줄로 나눠 보기 */
  split: boolean;
  /** 줄마다 보이기 */
  show: boolean[];
  /** 줄마다 소리 끄기 */
  mute: boolean[];
  /** 이것만 듣기 (−1 = 없음) */
  solo: number;
}

export function defaultBandState(): BandState {
  return { split: false, show: BANDS.map(() => true), mute: BANDS.map(() => false), solo: -1 };
}

/** 저장된 값 읽기 (형식이 틀리면 기본값) */
export function parseBandState(s: string | null): BandState {
  const d = defaultBandState();
  if (!s) return d;
  try {
    const o = JSON.parse(s) as Partial<BandState>;
    const bools = (a: unknown, def: boolean[]) => (Array.isArray(a) && a.length === def.length ? a.map((x) => x === true) : def);
    return {
      split: o.split === true,
      show: bools(o.show, d.show),
      mute: bools(o.mute, d.mute),
      solo: typeof o.solo === 'number' && o.solo >= 0 && o.solo < BANDS.length ? Math.floor(o.solo) : -1,
    };
  } catch {
    return d;
  }
}

/**
 * 재생할 때 대역마다 음량 (1 = 그대로, 0 = 끔). 모두 켜져 있으면 null = 나누지 않고 원래 소리 그대로
 * (대역 필터를 합치면 경계 주파수가 조금 달라지므로 필요할 때만 나눈다).
 */
export function bandGains(st: BandState): number[] | null {
  if (st.solo >= 0) return BANDS.map((_, i) => (i === st.solo ? 1 : 0));
  if (!st.mute.some(Boolean)) return null;
  return st.mute.map((m) => (m ? 0 : 1));
}

/** 표본 → |최대값| 피크 (초당 rate개) */
export function peaksOf(samples: Float32Array, sampleRate: number, rate = BAND_RATE): Float32Array {
  const step = Math.max(1, Math.floor(sampleRate / rate));
  const p = new Float32Array(Math.ceil(samples.length / step));
  for (let i = 0; i < p.length; i++) {
    let m = 0;
    const end = Math.min(samples.length, (i + 1) * step);
    for (let j = i * step; j < end; j++) {
      const v = samples[j] < 0 ? -samples[j] : samples[j];
      if (v > m) m = v;
    }
    p[i] = m;
  }
  return p;
}

/** 크게 튀는 몇 개를 빼고 본 최대값 (줄마다 높이를 맞출 때 — 작은 하이햇도 보이게) */
export function robustMax(p: Float32Array): number {
  if (!p.length) return 0;
  const s = Float32Array.from(p).sort();
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.995))] || s[s.length - 1] || 0;
}

/**
 * 소리 시작점 (초): 피크 곡선이 앞보다 크게 오른 곳.
 * 오른 양이 주변 0.5초 평균의 1.6배 + 전체 크기의 4%를 넘고, 앞뒤 30ms 안에서 가장 크며, 앞 시작점과 60ms 넘게 떨어진 곳.
 */
export function onsetsOf(p: Float32Array, rate = BAND_RATE): number[] {
  const n = p.length;
  if (n < 4) return [];
  const flux = new Float32Array(n);
  for (let i = 2; i < n; i++) flux[i] = Math.max(0, p[i] - Math.max(p[i - 1], p[i - 2]) * 0.98, p[i] - p[i - 2]);
  const top = robustMax(p);
  const w = Math.round(rate * 0.25);
  const near = Math.max(1, Math.round(rate * 0.03));
  const gap = Math.round(rate * 0.06);
  // 앞뒤 평균은 누적합으로
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + flux[i];
  const out: number[] = [];
  let last = -Infinity;
  for (let i = 2; i < n; i++) {
    const f = flux[i];
    if (f <= 0) continue;
    const a = Math.max(0, i - w);
    const b = Math.min(n, i + w + 1);
    const mean = (cum[b] - cum[a]) / (b - a);
    if (f < 1.6 * mean + 0.04 * top) continue;
    let peak = true;
    for (let k = Math.max(0, i - near); k <= Math.min(n - 1, i + near); k++) {
      if (flux[k] > f || (flux[k] === f && k < i)) {
        peak = false;
        break;
      }
    }
    if (!peak || i - last < gap) continue;
    out.push(i / rate);
    last = i;
  }
  return out;
}
