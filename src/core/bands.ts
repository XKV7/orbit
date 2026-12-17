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
  /** 소리 시작점을 찾을 때 음량을 재는 창 (초) — 낮은 소리일수록 한 번 떨리는 데 오래 걸려 길게 */
  win: number;
}

export const BANDS: BandDef[] = [
  { name: '저음', hint: '킥·베이스', lo: 0, hi: 150, color: '#ff6b6b', win: 0.025 },
  { name: '중저음', hint: '스네어 몸통·보컬·피아노', lo: 150, hi: 800, color: '#ffb84d', win: 0.012 },
  { name: '중고음', hint: '리드·신스·스네어 소리', lo: 800, hi: 4000, color: '#5ee08a', win: 0.006 },
  { name: '고음', hint: '하이햇·심벌', lo: 4000, hi: 0, color: '#6cc6ff', win: 0.004 },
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

/**
 * 칸 i가 덮는 표본 [a, b): 칸 경계를 초 단위로 정확히 (i / rate초).
 * 예전엔 칸 폭을 floor(표본율 / rate)로 잘라 22050·44100Hz에서 칸이 조금 짧았고(110 = 200.45칸/초),
 * 곡 뒤로 갈수록 파형·소리 시작점이 늦게 그려졌다 (1분에 약 0.14초, 3분이면 0.4초).
 */
export function binRange(i: number, sampleRate: number, rate: number, len: number): [number, number] {
  return [Math.min(len, Math.round((i * sampleRate) / rate)), Math.min(len, Math.round(((i + 1) * sampleRate) / rate))];
}

/** 표본 → |최대값| 피크 (초당 rate개, 칸 i = i/rate초부터) */
export function peaksOf(samples: Float32Array, sampleRate: number, rate = BAND_RATE): Float32Array {
  const p = new Float32Array(Math.ceil((samples.length * rate) / sampleRate));
  for (let i = 0; i < p.length; i++) {
    let m = 0;
    const [a, end] = binRange(i, sampleRate, rate, samples.length);
    for (let j = a; j < end; j++) {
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
 * 소리 시작점을 찾을 음량 곡선: 칸(초당 rate개)마다 그 칸 끝까지 win초 동안의 제곱 평균(RMS).
 * 파형 그리기용 피크(5ms 안 최대값)는 낮은 소리에서 칸마다 크게 출렁여(60Hz 한 번 떨림 = 16ms)
 * 소리 시작점이 아무 데나 잡혔다 — 떨림 한 번 이상을 평균해 고르게.
 */
export function envelopeOf(samples: Float32Array, sampleRate: number, win: number, rate = BAND_RATE): Float32Array {
  const wn = Math.max(1, Math.round(win * sampleRate));
  const n = Math.ceil((samples.length * rate) / sampleRate);
  const cum = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i++) cum[i + 1] = cum[i] + samples[i] * samples[i];
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const b = binRange(i, sampleRate, rate, samples.length)[1];
    const a = Math.max(0, b - wn);
    e[i] = b > a ? Math.sqrt((cum[b] - cum[a]) / (b - a)) : 0;
  }
  return e;
}

/** 대역마다 오름을 재는 칸 수: 음량 창 길이만큼 (최소 2칸 = 10ms) */
export function onsetSpan(b: BandDef, rate = BAND_RATE): number {
  return Math.max(2, Math.round(b.win * rate));
}

/**
 * 소리 시작점 (초): 음량 곡선(envelopeOf)을 로그로 눌러(작은 소리의 시작도 보이게) span칸(기본 10ms — 천천히 커지는 저음은 더 길게) 동안 크게 오른 곳.
 * 오른 양이 앞뒤 0.25초 평균의 1.5배 + 0.2(약 1.2배 커짐)를 넘고, 앞뒤 40ms 안에서 가장 크며, 앞 시작점과 70ms 넘게 떨어진 곳.
 * 자리는 가장 크게 오른 칸이 아니라 오르기 시작한 칸 (바닥에서 이번 오름의 15%를 넘은 첫 칸).
 */
export function onsetsOf(env: Float32Array, rate = BAND_RATE, span = 2): number[] {
  const n = env.length;
  if (n < 4) return [];
  const top = robustMax(env);
  if (top <= 0) return [];
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.log(1 + (200 * env[i]) / top);
  const flux = new Float32Array(n);
  for (let i = span; i < n; i++) flux[i] = Math.max(0, c[i] - c[i - span]);
  const w = Math.round(rate * 0.25);
  const near = Math.max(1, Math.round(rate * 0.04));
  const gap = Math.round(rate * 0.07);
  const back = Math.round(rate * 0.05);
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + flux[i];
  const out: number[] = [];
  let last = -Infinity;
  let lastK = -1;
  for (let i = 2; i < n; i++) {
    const f = flux[i];
    if (f <= 0 || env[i] < 0.06 * top) continue; // 거의 안 들리는 소리(줄 높이의 6% 아래)는 빼기 — 조용한 인트로에 점이 가득했다
    const a = Math.max(0, i - w);
    const b = Math.min(n, i + w + 1);
    const mean = (cum[b] - cum[a]) / (b - a);
    if (f < 1.5 * mean + 0.2) continue;
    let peak = true;
    for (let k = Math.max(0, i - near); k <= Math.min(n - 1, i + near); k++) {
      if (flux[k] > f || (flux[k] === f && k < i)) {
        peak = false;
        break;
      }
    }
    if (!peak || i - last < gap) continue;
    // 오르기 시작한 칸까지 되짚기
    const lo = Math.max(lastK + 1, i - back);
    let base = c[i];
    for (let k = lo; k <= i; k++) if (c[k] < base) base = c[k];
    const lim = base + 0.15 * (c[i] - base);
    let k = i;
    while (k > lo && c[k - 1] > lim) k--;
    out.push(k / rate);
    last = i;
    lastK = k;
  }
  return out;
}
