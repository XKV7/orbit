import type { Action, EaseName } from './types';
import type { SongForm, SongSection } from './songform';

/**
 * 자동 연출: 곡 구조(`analyzeForm`)에 맞춰 카메라·번쩍임·트랙 색·빛 번짐·필터를 넣는다. 순수 함수.
 *
 * 사람이 만든 원작 맵 26개에서 뽑은 규칙 (그림·코드가 아니라 쓰는 방식과 숫자만):
 * - 카메라 이벤트는 분당 중앙값 39개. 가장 흔한 짝 = 박에서 '순간 확대(길이 0) → 1박 동안 원래 줌으로'(펄스),
 *   프레이즈 첫 박마다 회전 ±10° 이내를 번갈아. 줌은 대부분 기본 근처(원작 130~170%), 이징은 Out 계열.
 * - 번쩍임은 분당 약 6개 — 구간 첫 박에 흰색 40~50% → 0 (2박), 드랍 직전엔 0 → 40%로 차오름.
 * - 빌드업은 4~8박 동안 In 이징으로 천천히 줌 (드랍에서 펄스로 바뀜).
 * - 트랙 색·모양(ColorTrack·RecolorTrack)은 구간이 바뀔 때, 드랍은 네온, 빛 번짐(Bloom)도 드랍에.
 * - 타일은 몇 박 앞에서 서서히 나타나고(AnimateTrack Fade, 3~5박) 지나간 타일은 사라진다.
 */
export interface AutoFxInput {
  form: SongForm;
  /** 곡 템포(원래 BPM)와 첫 박 시각(초) — form의 박 번호 기준 */
  bpm: number;
  first: number;
  /** 컴파일한 레벨의 타일 시각(초)과 타일 BPM (연출 이벤트의 지연·길이를 그 타일 BPM 박으로 적는다) */
  times: number[];
  tileBpm: number[];
  /** 팔레트 고르기용 */
  seed?: number;
  /** 정해 둔 팔레트 (예: 레벨의 지금 색에서 만든 것 — `paletteFrom`) */
  palette?: Palette;
  /** 연출 양: 0 약하게(드랍만 마디 첫 박 펄스·번쩍임 약하게) · 1 보통 · 2 강하게(드랍은 박마다, 벌스도 반 마디) */
  amount?: 0 | 1 | 2;
}

export interface AutoFxResult {
  actions: Action[];
  trackColor: string;
  bgColor: string;
}

export interface Palette {
  track: string;
  bg: string;
  drop: string;
  calm: string;
  bgDrop: string;
  bgCalm: string;
}

/** ORBIT 자체 팔레트 (원작 그림·색 묶음을 옮긴 것이 아님) */
export const FX_PALETTES: Palette[] = [
  { track: '#6ec6ff', bg: '#0a1222', drop: '#a6f3ff', calm: '#4b6c9c', bgDrop: '#101c34', bgCalm: '#06080f' },
  { track: '#ffb36b', bg: '#170d18', drop: '#ff7aa2', calm: '#8a5f78', bgDrop: '#24101f', bgCalm: '#0b060b' },
  { track: '#7cf2c4', bg: '#0a1714', drop: '#d9ff7a', calm: '#4c8676', bgDrop: '#0f241e', bgCalm: '#050b09' },
  { track: '#c39bff', bg: '#110c20', drop: '#ff8fe3', calm: '#6a5a96', bgDrop: '#1c1233', bgCalm: '#07050d' },
  { track: '#debb7b', bg: '#0e0f16', drop: '#ffe28a', calm: '#9a845a', bgDrop: '#1a1a24', bgCalm: '#07070b' },
  { track: '#e6e6ea', bg: '#0f1014', drop: '#ffffff', calm: '#7e8088', bgDrop: '#1a1b22', bgCalm: '#060608' },
];

export function autoEffects(inp: AutoFxInput): AutoFxResult {
  const { form, bpm, first, times, tileBpm } = inp;
  const beat = 60 / bpm;
  const pal = inp.palette ?? FX_PALETTES[Math.abs(Math.floor(inp.seed ?? bpm * 7)) % FX_PALETTES.length];
  const amount = inp.amount ?? 1;
  const flashK = amount === 0 ? 0.6 : amount === 2 ? 1.25 : 1;
  const n = times.length;
  const lastT = times[n - 1];
  const out: Action[] = [];
  const at = (b: number) => first + b * beat;

  /** 곡 시각 T에 일어나도록: 그 전에 친 마지막 타일 + 지연(그 타일 BPM 박) */
  const floorAt = (T: number) => {
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (times[m] <= T + 1e-4) lo = m;
      else hi = m - 1;
    }
    return lo;
  };
  const put = (T: number, a: Record<string, unknown> & { type: Action['type'] }, durSec?: number) => {
    if (T > lastT + 0.01) return;
    const f = floorAt(T);
    const k = tileBpm[f] / 60;
    const delay = Math.max(0, (T - times[f]) * k);
    const ev: Record<string, unknown> = { ...a, floor: f };
    if (delay > 1e-3) ev.delay = Math.round(delay * 1000) / 1000;
    if (durSec !== undefined) ev.duration = Math.round(Math.max(0, durSec * k) * 1000) / 1000;
    out.push(ev as unknown as Action);
  };
  /** 박 수(곡 템포 기준) → 초 */
  const sec = (beats: number) => beats * beat;

  // ── 시작: 타일이 8박 앞에서 서서히 나타나고 지나간 타일은 2박 뒤 사라진다 (TrackAnim 박 수는 그 이벤트 타일 BPM 기준)
  const k0 = tileBpm[0] / bpm;
  out.push({ floor: 0, type: 'TrackAnim', appear: 'fade', beatsAhead: Math.round(8 * k0 * 100) / 100, disappear: 'fade', beatsBehind: Math.round(2 * k0 * 100) / 100 });

  const sections = form.sections.filter((s) => at(s.start) < lastT - 0.2);
  let rotSign = 1;
  let bloomOn = false;
  const filtersOn = new Set<string>();
  const offFilters = (T: number) => {
    for (const f of filtersOn) put(T, { type: 'Filter', filter: f, enabled: false }, sec(1));
    filtersOn.clear();
  };

  sections.forEach((s: SongSection, i) => {
    const T = Math.max(times[0], at(s.start));
    const len = s.end - s.start;
    const next = sections[i + 1];
    const f0 = floorAt(T);
    const recolor = (color: string, style: 'standard' | 'neon', dur: number) =>
      put(T, { type: 'RecolorTrack', from: Math.max(0, f0 - 2), to: n - 1, color, style }, sec(dur));

    if (s.kind !== 'drop' && bloomOn) {
      put(T, { type: 'Bloom', enabled: false });
      bloomOn = false;
    }
    if (s.kind !== 'break') offFilters(T);

    switch (s.kind) {
      case 'intro': {
        // 조금 당겨 있다가 8박 동안 기본 줌으로
        if (i === 0) put(times[0], { type: 'Camera', zoom: 1.12, rotation: 0 }, 0);
        put(Math.max(times[0], T), { type: 'Camera', zoom: 1, ease: 'outSine' }, sec(Math.min(8, len)));
        put(T, { type: 'Background', color: pal.bgCalm }, sec(2));
        break;
      }
      case 'verse': {
        put(T, { type: 'Flash', color: '#ffffff', opacity: 0.25 * flashK, endOpacity: 0 }, sec(2));
        put(T, { type: 'Camera', zoom: 1, rotation: 0, ease: 'outQuad' }, sec(2));
        put(T, { type: 'Background', color: pal.bg }, sec(2));
        recolor(pal.track, 'standard', 1);
        break;
      }
      case 'build': {
        // 빌드업 내내 천천히 당겨 오고 살짝 기울고, 마지막 4박에 흰 빛이 차오른다
        put(T, { type: 'Camera', zoom: 1.22, rotation: 6 * rotSign, ease: 'inQuad' }, sec(len));
        rotSign = -rotSign;
        const fl = Math.min(4, len);
        put(at(s.end - fl), { type: 'Flash', color: '#ffffff', opacity: 0, endOpacity: 0.35 }, sec(fl));
        put(T, { type: 'Background', color: pal.bg }, sec(2));
        recolor(pal.track, 'standard', 1);
        break;
      }
      case 'drop': {
        put(T, { type: 'Flash', color: '#ffffff', opacity: Math.min(0.7, 0.5 * flashK), endOpacity: 0 }, sec(2));
        put(T, { type: 'Camera', zoom: 0.94, rotation: 0, ease: 'outQuad' }, sec(1));
        put(T, { type: 'Background', color: pal.bgDrop }, sec(1));
        recolor(pal.drop, 'neon', 0.5);
        if (!bloomOn) {
          put(T, { type: 'Bloom', enabled: true, intensity: 0.7, threshold: 0.45, color: pal.drop });
          bloomOn = true;
        }
        if (s.energy > 0.68) put(T, { type: 'Shake', strength: 0.12, frequency: 14, fadeOut: true }, sec(1));
        pulses(s, 0.94, 1.075, 'drop');
        break;
      }
      case 'break': {
        put(T, { type: 'Flash', color: '#000000', opacity: 0.55, endOpacity: 0 }, sec(4));
        put(T, { type: 'Camera', zoom: 0.86, rotation: 0, ease: 'outSine' }, sec(4));
        put(T, { type: 'Background', color: pal.bgCalm }, sec(4));
        recolor(pal.calm, 'standard', 2);
        if (!filtersOn.has('Vignette')) {
          put(T, { type: 'Filter', filter: 'Vignette', enabled: true, intensity: 0.45, ease: 'outSine' }, sec(2));
          filtersOn.add('Vignette');
        }
        break;
      }
      case 'outro': {
        put(T, { type: 'Camera', zoom: 0.8, rotation: 0, ease: 'inOutSine' }, sec(Math.max(4, len)));
        put(T, { type: 'Background', color: pal.bgCalm }, sec(4));
        recolor(pal.calm, 'standard', 2);
        break;
      }
    }
    // 드랍이 아닌 벌스에도 마디 첫 박에 약한 펄스
    if (s.kind === 'verse' && amount > 0) pulses(s, 1, 1.035, 'verse');
    void next;
  });
  if (bloomOn) put(lastT, { type: 'Bloom', enabled: false });
  // 마지막 타일 1박 뒤까지 검게
  put(Math.max(times[0], lastT - sec(4)), { type: 'Flash', color: '#000000', opacity: 0, endOpacity: 0.85 }, sec(4));

  /**
   * 카메라 펄스: 마디 첫 박(+ 강세가 큰 반 마디)에 순간 확대 → 원래 줌으로 (1박, 짧으면 0.4초).
   * 프레이즈(4마디) 첫 박에는 회전을 ±4°로 번갈아.
   */
  function pulses(s: SongSection, base: number, peak: number, mode: 'drop' | 'verse') {
    const minGap = mode === 'drop' ? (amount === 0 ? 4 : bpm > 165 ? 2 : 1) : amount === 2 ? 2 : 4;
    let last = -Infinity;
    for (let k = s.start + 1; k < s.end; k++) {
      const inBar = (((k - form.barPhase) % 4) + 4) % 4;
      const kick = form.kick[k] ?? 0;
      const want =
        inBar === 0 ||
        (amount > 0 && mode === 'drop' && ((inBar === 2 && kick >= 0.35) || kick >= 0.85 || (amount === 2 && kick >= 0.4))) ||
        (amount === 2 && mode === 'verse' && inBar === 2);
      if (!want || k - last < minGap) continue;
      last = k;
      const T = at(k);
      if (T >= lastT - 0.05) break;
      const strong = inBar === 0;
      const z = strong ? peak : 1 + (peak - 1) * 0.6;
      put(T, { type: 'Camera', zoom: base * z }, 0);
      const back = Math.min(sec(1), Math.max(0.4, sec(0.75)));
      const e: EaseName = 'outQuad';
      const ph = Math.round((k - form.barPhase) / 4);
      if (mode === 'drop' && strong && ph % 4 === 0) {
        put(T, { type: 'Camera', zoom: base, rotation: 4 * rotSign, ease: e }, back * 2);
        rotSign = -rotSign;
      } else put(T, { type: 'Camera', zoom: base, ease: e }, back);
    }
  }

  out.sort((a, b) => a.floor - b.floor || (a.delay ?? 0) - (b.delay ?? 0));
  return { actions: out, trackColor: pal.track, bgColor: pal.bg };
}

/** 레벨의 지금 트랙·배경 색으로 팔레트 만들기 (드랍 = 밝게, 쉼 = 어둡게·채도 낮게) */
export function paletteFrom(track: string, bg: string): Palette {
  const rgb = (h: string) => {
    const m = /^#?([0-9a-f]{6})/i.exec(h.trim());
    const v = m ? parseInt(m[1], 16) : 0xdebb7b;
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  };
  const hex = (c: number[]) => '#' + c.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
  const mix = (a: number[], b: number[], t: number) => a.map((x, i) => x + (b[i] - x) * t);
  const t = rgb(track);
  const b = rgb(bg);
  const grey = (c: number[]) => {
    const l = (c[0] + c[1] + c[2]) / 3;
    return [l, l, l];
  };
  return {
    track: hex(t),
    bg: hex(b),
    drop: hex(mix(t, [255, 255, 255], 0.35)),
    calm: hex(mix(mix(t, grey(t), 0.5), [0, 0, 0], 0.35)),
    bgDrop: hex(mix(b, t, 0.12)),
    bgCalm: hex(mix(b, [0, 0, 0], 0.5)),
  };
}
