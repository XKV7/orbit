import { betterRecord } from '../core/record';
import type { JudgeDifficulty } from '../core/judge';

export interface UserSettings {
  musicVolume: number;
  sfxVolume: number;
  difficulty: JudgeDifficulty;
  /** 입력 오프셋 (ms). 양수 = 늦게 누르는 경향 보정. */
  inputOffset: number;
  /** 화면 오프셋 (ms). 양수 = 화면을 앞당겨 그림. */
  visualOffset: number;
  reduceEffects: boolean;
  showJudgeText: boolean;
  autoHitSound: boolean;
  beatPulse: boolean;
  /** 플레이 속도 배율 (곡과 판정 시각 모두). 1이 아니면 기록은 저장하지 않는다. */
  playbackSpeed: number;
  /** 원작(얼음과 불의 춤) 맵은 세로 화면에서도 원작의 16:9 화면이 다 보이게 (작게) */
  fitWide: boolean;
  /** 플레이할 때 전체 화면으로 (고른 사람만 — 예전 이름 fullscreen은 기본이 켜짐이라 저장된 값을 이어받지 않는다). 기기마다 */
  playFullscreen: boolean;
  /** 원작 맵은 원작 모니터 화면(16:9) 그대로만 보이게 (남는 곳은 검은 띠) */
  lockAspect: boolean;
  /** 트랙·행성 강조 (그림자 테두리, 진한 행성) — 복잡한 배경에서도 잘 보이게 */
  trackOutline: boolean;
  /** 플레이 중 화면 구석에 초당 프레임·계산 시간 표시 (느린 장면 찾기) */
  showFps: boolean;
  /** 플레이 중 진행 정보 (진행도·정확도·콤보·타일 수·음악 시간) */
  showStats: boolean;
  /** 판정 계기판 (친 타이밍 눈금·판정 수) */
  showHitMeter: boolean;
  /**
   * 그래픽 품질: auto = 느리면 알아서 낮춤, high = 늘 최고, medium = 화면 해상도 1.5배·흐림 계산 1/4,
   * low = 화면 해상도 1배·빛 번짐·잡음·글리치 끔 (렉이 심한 태블릿·폰)
   */
  graphics: GraphicsMode;
  /**
   * 보이는 범위 (%, 100 = 기본). 원작의 화면 배율(에디터에서 줌한 배율이 플레이에도 적용되는 userSizeMultiplier)처럼
   * 125면 화면이 1.25배 넓게 보인다(작게). 카메라 이벤트의 줌에 곱해진다.
   */
  viewRange: number;
}

export type GraphicsMode = 'auto' | 'high' | 'medium' | 'low';

const KEY = 'orbit.settings.v1';
const AT_KEY = 'orbit.settings.at';
const BEST_KEY = 'orbit.best.v1';
const HIT_FIX_KEY = 'orbit.settings.hitfix';

/** 설정·기록이 바뀌면 호출 (온라인 동기화용). */
let changeHook: (() => void) | null = null;
export function onLocalChange(fn: () => void): void {
  changeHook = fn;
}

export function defaultUserSettings(): UserSettings {
  return {
    musicVolume: 0.8,
    sfxVolume: 0.7,
    difficulty: 'normal',
    inputOffset: 0,
    visualOffset: 0,
    reduceEffects: false,
    showJudgeText: true,
    autoHitSound: true,
    beatPulse: true,
    playbackSpeed: 1,
    fitWide: true,
    playFullscreen: false,
    lockAspect: true,
    trackOutline: true,
    showFps: false,
    showStats: true,
    showHitMeter: true,
    graphics: 'auto',
    viewRange: 100,
  };
}

function load(): UserSettings {
  const d = defaultUserSettings();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = { ...d, ...(JSON.parse(raw) as Partial<UserSettings>) };
      // 한 번만: 타격음은 박자에 맞춰 예약(원작과 같음)으로 되돌린다 — 누른 순간 재생하면 소리 지연 때문에 노래와 어긋난다
      if (!localStorage.getItem(HIT_FIX_KEY)) {
        s.autoHitSound = true;
        localStorage.setItem(HIT_FIX_KEY, '1');
        localStorage.setItem(KEY, JSON.stringify(s));
        localStorage.setItem(AT_KEY, String(Date.now())); // 온라인 동기화에서 이 값이 이기게
      }
      return s;
    }
  } catch {
    /* 저장소 사용 불가 */
  }
  return d;
}

export const settings: UserSettings = load();

export const SPEED_OPTIONS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5];

export function saveSettings(at = Date.now(), notify = true): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
    localStorage.setItem(AT_KEY, String(at));
  } catch {
    /* 무시 */
  }
  if (notify) changeHook?.();
}

/** 설정을 마지막으로 바꾼 시각 (ms, 모르면 0). */
export function settingsChangedAt(): number {
  try {
    return Number(localStorage.getItem(AT_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** 다른 기기에서 받은 설정 적용 (알 수 없는 키·잘못된 타입은 무시). */
export function applyRemoteSettings(remote: Record<string, unknown>, at: number): void {
  const d = defaultUserSettings() as unknown as Record<string, unknown>;
  const cur = settings as unknown as Record<string, unknown>;
  for (const k of Object.keys(d)) {
    const v = remote[k];
    if (!(k in remote) || typeof v !== typeof d[k] || (typeof v === 'number' && !Number.isFinite(v))) continue;
    if (k === 'difficulty' && !['lenient', 'normal', 'strict'].includes(v as string)) continue;
    // 그래픽 품질은 기기마다 (PC는 높음, 태블릿은 낮음처럼) — 온라인 동기화로 덮어쓰지 않는다
    if (k === 'graphics' || k === 'viewRange' || k === 'playFullscreen') continue;
    cur[k] = v;
  }
  saveSettings(at, false);
}

let bestCache: Record<string, number> | null = null;
function bests(): Record<string, number> {
  if (!bestCache) {
    try {
      bestCache = JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}') as Record<string, number>;
    } catch {
      bestCache = {};
    }
  }
  return bestCache;
}

export function getBest(id: string): number | null {
  return bests()[id] ?? null;
}

/** 판정 난이도 이름 (기록 옆에 붙인다) */
export const JUDGE_NAME: Record<JudgeDifficulty, string> = { lenient: '느슨', normal: '보통', strict: '엄격' };

const BEST_DIFF_KEY = 'orbit.best.diff.v1';
let bestDiffCache: Record<string, JudgeDifficulty> | null = null;
function bestDiffs(): Record<string, JudgeDifficulty> {
  if (!bestDiffCache) {
    try {
      bestDiffCache = JSON.parse(localStorage.getItem(BEST_DIFF_KEY) ?? '{}') as Record<string, JudgeDifficulty>;
    } catch {
      bestDiffCache = {};
    }
  }
  return bestDiffCache;
}
/** 최고 기록을 낸 판정 난이도 (모르면 null — 이 기능 전 기록·다른 기기에서 동기화된 기록) */
export function getBestDiff(id: string): JudgeDifficulty | null {
  return bestDiffs()[id] ?? null;
}

const BEST_CP_KEY = 'orbit.best.cp.v1';
let bestCpCache: Record<string, { acc: number; cp: number }> | null = null;
function bestCps(): Record<string, { acc: number; cp: number }> {
  if (!bestCpCache) {
    try {
      bestCpCache = JSON.parse(localStorage.getItem(BEST_CP_KEY) ?? '{}') as Record<string, { acc: number; cp: number }>;
    } catch {
      bestCpCache = {};
    }
  }
  return bestCpCache;
}
/**
 * 최고 기록의 체크포인트 사용 횟수 (기기마다 기억). 기록한 정확도가 지금 최고 정확도와 다르면
 * (이 기능 전 기록·다른 기기에서 동기화된 기록) 모른다 → 0.
 */
export function getBestCp(id: string): number {
  const e = bestCps()[id];
  return e && e.acc === bests()[id] ? e.cp : 0;
}

/**
 * 최고 기록 갱신 (그때의 판정 난이도·체크포인트 횟수도 기억). 체크포인트 적은 순 → 정확도 순으로 나을 때만. 갱신되면 true.
 */
export function submitBest(id: string, acc: number, diff?: JudgeDifficulty, cp = 0): boolean {
  const b = bests();
  if (b[id] !== undefined && !betterRecord({ acc, cp }, { acc: b[id], cp: getBestCp(id) })) return false;
  b[id] = acc;
  const c = bestCps();
  c[id] = { acc, cp };
  try {
    localStorage.setItem(BEST_CP_KEY, JSON.stringify(c));
  } catch {
    /* 저장 못 해도 기록은 남긴다 */
  }
  {
    const d = bestDiffs();
    if (diff) d[id] = diff;
    else delete d[id]; // 예전 기록의 난이도가 새 기록에 붙지 않게
    try {
      localStorage.setItem(BEST_DIFF_KEY, JSON.stringify(d));
    } catch {
      /* 저장 못 해도 기록은 남긴다 */
    }
  }
  storeBests();
  changeHook?.();
  return true;
}

function storeBests(): void {
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(bests()));
  } catch {
    /* 무시 */
  }
}

export function allBests(): Record<string, number> {
  return { ...bests() };
}

/** 최고 기록 전체 (정확도·체크포인트 횟수·판정 난이도) — 기기 사이 동기화용 */
export interface BestRecord {
  acc: number;
  cp: number;
  diff?: JudgeDifficulty;
}
const DIFFS: readonly JudgeDifficulty[] = ['lenient', 'normal', 'strict'];

export function allRecords(): Record<string, BestRecord> {
  const out: Record<string, BestRecord> = {};
  for (const [id, acc] of Object.entries(bests())) {
    const diff = getBestDiff(id);
    out[id] = diff ? { acc, cp: getBestCp(id), diff } : { acc, cp: getBestCp(id) };
  }
  return out;
}

/**
 * 다른 기기의 기록과 합침 — 순위와 같은 순서(체크포인트 적은 순 → 정확도 순)로 나은 쪽.
 * 같은 기록인데 이 기기만 판정 난이도를 모르면 받아 온 것을 쓴다. 바뀐 게 있으면 true.
 */
export function mergeRecords(remote: Record<string, unknown>): boolean {
  const b = bests();
  const c = bestCps();
  const d = bestDiffs();
  let changed = false;
  for (const [id, raw] of Object.entries(remote)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const acc = r.acc;
    const cp = r.cp;
    if (typeof acc !== 'number' || !Number.isFinite(acc) || typeof cp !== 'number' || !Number.isInteger(cp) || cp < 0) continue;
    const diff = DIFFS.includes(r.diff as JudgeDifficulty) ? (r.diff as JudgeDifficulty) : undefined;
    const local = b[id] === undefined ? null : { acc: b[id], cp: getBestCp(id) };
    if (!local || betterRecord({ acc, cp }, local)) {
      b[id] = acc;
      c[id] = { acc, cp };
      if (diff) d[id] = diff;
      else delete d[id];
      changed = true;
    } else if (local.acc === acc && local.cp === cp && diff && !d[id]) {
      d[id] = diff;
      changed = true;
    }
  }
  if (changed) {
    storeBests();
    try {
      localStorage.setItem(BEST_CP_KEY, JSON.stringify(c));
      localStorage.setItem(BEST_DIFF_KEY, JSON.stringify(d));
    } catch {
      /* 무시 */
    }
  }
  return changed;
}

/** 다른 기기의 기록과 합침 (레벨마다 높은 쪽). 바뀐 게 있으면 true. */
export function mergeBests(remote: Record<string, number>): boolean {
  const b = bests();
  let changed = false;
  for (const [k, v] of Object.entries(remote)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    // 숫자만 있는 예전 형식 — 이 기기 기록이 없을 때만 (체크포인트·난이도를 몰라 순위 순서로 비교할 수 없다)
    if (b[k] === undefined) {
      b[k] = v;
      changed = true;
    }
  }
  if (changed) storeBests();
  return changed;
}
