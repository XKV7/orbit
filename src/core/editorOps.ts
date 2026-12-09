import { compileChart } from './chart';
import { cloneLevel } from './level';
import { flipDir, mod, normDeg, snap } from './math';
import type { Action, Dir, LevelData } from './types';

/** 선택 타일 뒤에 새 타일 추가. 반환: 새 레벨과 새로 선택할 타일. */
export function insertTileAfter(level: LevelData, sel: number, angle: number): { level: LevelData; sel: number } {
  const lv = cloneLevel(level);
  const a = normDeg(angle);
  lv.path.splice(sel, 0, a);
  for (const act of lv.actions) shiftAction(act, sel, +1);
  return { level: lv, sel: sel + 1 };
}

/** 타일 sel 삭제 (타일 0은 삭제 불가). */
export function deleteTile(level: LevelData, sel: number): { level: LevelData; sel: number } {
  if (sel <= 0 || level.path.length <= 1) return { level, sel };
  const lv = cloneLevel(level);
  lv.path.splice(sel - 1, 1);
  lv.actions = lv.actions.filter((a) => a.floor !== sel);
  for (const act of lv.actions) shiftAction(act, sel, -1);
  const n = lv.path.length + 1;
  lv.actions = lv.actions.filter((a) => a.floor < n);
  return { level: lv, sel: sel - 1 };
}

function shiftAction(a: Action, pivot: number, d: 1 | -1): void {
  if (a.floor > pivot) a.floor += d;
  if (a.type === 'RecolorTrack' || a.type === 'MoveTrack' || a.type === 'TrackBase') {
    if (a.from > pivot) a.from += d;
    if (d > 0 ? a.to > pivot : a.to >= pivot) a.to += d;
    if (a.to < a.from) a.to = a.from;
  }
}

/** 타일 sel 뒤를 모두 지운다 (sel이 도착 타일이 됨). 녹화 덮어쓰기용. */
export function truncateAfter(level: LevelData, sel: number): LevelData {
  const lv = cloneLevel(level);
  lv.path = lv.path.slice(0, Math.max(1, sel));
  const last = lv.path.length;
  lv.actions = lv.actions
    .filter((a) => a.floor <= last && !(a.floor === last && (a.type === 'Hold' || a.type === 'Pause' || a.type === 'Midspin')))
    .filter((a) => !((a.type === 'RecolorTrack' || a.type === 'MoveTrack') && a.from > last));
  for (const a of lv.actions) if ((a.type === 'RecolorTrack' || a.type === 'MoveTrack' || a.type === 'TrackBase') && a.to > last) a.to = last;
  return lv;
}

/** 선택 타일의 나가는 방향 설정. */
export function setOutAngle(level: LevelData, sel: number, angle: number): LevelData {
  if (sel >= level.path.length) return level;
  const lv = cloneLevel(level);
  lv.path[sel] = normDeg(angle);
  return lv;
}

export function addAction(level: LevelData, action: Action): LevelData {
  const lv = cloneLevel(level);
  lv.actions.push(action);
  if (action.type === 'Midspin' && action.floor > 0 && action.floor < lv.path.length) {
    lv.path[action.floor] = normDeg(lv.path[action.floor - 1] + 180);
  }
  return lv;
}

export function removeAction(level: LevelData, index: number): LevelData {
  const lv = cloneLevel(level);
  lv.actions.splice(index, 1);
  return lv;
}

export function replaceAction(level: LevelData, index: number, action: Action): LevelData {
  const lv = cloneLevel(level);
  lv.actions[index] = action;
  return lv;
}

/** smart = 정리 (박자 맞춤·속도 변경·겹침 없음, autochart.planRecording), 나머지는 누른 간격 그대로 각도로 */
export type RecordMode = 'smart' | 'zigzag' | 'oneway' | 'straight';

export interface RecordResult {
  angles: number[];
  /** 추가 타일 기준 상대 floor에 넣을 Twirl (0 = 첫 추가 타일의 출발 타일). */
  twirls: number[];
}

/**
 * 녹화 모드: 누른 간격(초) → 박 수 → θ(15° 스냅) → 각도.
 * @param entry 첫 출발 타일의 공전 시작 각도
 * @param dir 첫 출발 타일의 회전 방향
 */
export function recordToAngles(
  intervals: number[],
  bpm: number,
  entry: number,
  dir: Dir,
  mode: RecordMode,
): RecordResult {
  const angles: number[] = [];
  const twirls: number[] = [];
  let start = entry;
  let d = dir;
  let turnSign = 1;
  intervals.forEach((sec, k) => {
    const beats = (sec * bpm) / 60;
    let theta = snap(beats * 180, 15);
    theta = Math.min(360, Math.max(15, theta));
    if (mode === 'straight' && Math.abs(theta - 180) <= 30) theta = 180;
    const isTurn = theta !== 180 && theta !== 360;
    if (mode === 'zigzag' && isTurn) {
      // 좌·우 꺾임을 번갈아: 필요하면 Twirl로 회전 방향 반전.
      const want: Dir = turnSign > 0 ? dir : flipDir(dir);
      if (want !== d) {
        twirls.push(k);
        d = want;
      }
      turnSign = -turnSign;
    }
    const target = d === 'CW' ? start - theta : start + theta;
    const a = normDeg(target);
    angles.push(a);
    start = mod(a + 180, 360);
  });
  return { angles, twirls };
}

/** 선택 타일 뒤에 1박 직진 타일 count개 채우기. */
export function fillStraight(level: LevelData, sel: number, count: number, bpm?: number): { level: LevelData; sel: number } {
  let lv = level;
  let s = sel;
  const dir = s === 0 ? 0 : lv.path[s - 1];
  if (bpm && bpm > 0) {
    lv = cloneLevel(lv);
    lv.actions = lv.actions.filter((a) => !(a.floor === s && a.type === 'SetSpeed'));
    lv.actions.push({ floor: s, type: 'SetSpeed', bpm });
  }
  for (let i = 0; i < count; i++) {
    const r = insertTileAfter(lv, s, dir);
    lv = r.level;
    s = r.sel;
  }
  return { level: lv, sel: s };
}

export interface FitRhythmResult {
  level: LevelData;
  /** BPM을 정한 타일 수 */
  changed: number;
  /** 건너뛴 타일 (미드스핀 등 회전이 0인 타일) */
  skipped: number;
  /** 쓴 기준 BPM */
  baseBpm: number;
}

/**
 * 정박 맞추기 (마법진): from번 타일부터 to번 타일까지, 치는 순간이 모두 정박(기준 BPM의 targetBeats 박 간격)에 오게
 * 타일마다 BPM을 정한다 — 원작 에디터 가이드의 'magic shape': 각도가 제각각인 모양을 180° 직선을 정박으로 치는 것처럼.
 *   BPM_i = 기준 BPM × (그 타일의 박 수 = 회전각/180) ÷ 목표 박 수   (쉼·홀드 박이 있으면 양쪽에 더한다)
 * - from~to-1 타일(=from에서 to까지 가는 구간)의 속도 바꾸기(SetSpeed)는 지우고 새로 넣는다.
 * - to번 타일에는 원래 그 자리의 BPM을 다시 넣어 뒤쪽 박자는 바뀌지 않는다 (이미 BPM 속도 바꾸기가 있으면 그대로).
 * - 회전이 0인 타일(미드스핀)은 건너뛴다 (앞뒤를 합쳐 한 박).
 * baseBpm을 비우면 범위 안 속도 바꾸기를 뺐을 때 from번 타일의 BPM (같은 범위에 다시 눌러도 결과가 같다).
 */
export function fitRhythm(level: LevelData, from: number, to: number, targetBeats: number, baseBpm?: number): FitRhythmResult {
  const before = compileChart(level);
  const last = before.finish;
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(last, Math.max(from, to)) - 1;
  const lv = cloneLevel(level);
  lv.actions = lv.actions.filter((x) => !(x.type === 'SetSpeed' && x.floor >= a && x.floor <= b));
  const base = baseBpm && baseBpm > 0 ? baseBpm : (compileChart(lv).tiles[a]?.bpm ?? level.settings.bpm);
  if (!(targetBeats > 0) || b < a) return { level, changed: 0, skipped: 0, baseBpm: base };
  let changed = 0;
  let skipped = 0;
  for (let i = a; i <= b; i++) {
    const t = before.tiles[i];
    const turn = t.theta / 180;
    if (!(turn > 1e-9)) {
      skipped++;
      continue;
    }
    const extra = t.pauseBeats + t.holdBeats;
    const bpm = (base * (turn + extra)) / (targetBeats + extra);
    lv.actions.push({ floor: i, type: 'SetSpeed', bpm: Math.round(bpm * 1e6) / 1e6 });
    changed++;
  }
  // 뒤쪽 박자 지키기: 범위 다음 타일은 원래 BPM으로
  const next = b + 1;
  if (next <= last) {
    const own = lv.actions.filter((x) => x.type === 'SetSpeed' && x.floor === next);
    // 배율(×)로 된 속도 바꾸기는 앞 타일 BPM에 곱하므로, 앞이 바뀐 지금은 원래 결과 BPM으로 바꿔 둔다
    if (own.length === 0 || own.some((x) => x.type === 'SetSpeed' && x.bpm === undefined)) {
      lv.actions = lv.actions.filter((x) => !(x.type === 'SetSpeed' && x.floor === next));
      lv.actions.push({ floor: next, type: 'SetSpeed', bpm: before.tiles[next].bpm });
    }
  }
  return { level: lv, changed, skipped, baseBpm: base };
}

/**
 * 각도를 바꿔도 박자 유지: before → after 로 바뀐 타일(from~to)의 길이(초)가 예전과 같도록 그 타일들에 속도 바꾸기(BPM)를 넣는다.
 * 마법진을 만들 때 각도를 꺾을 때마다 박자가 틀어지지 않게 (나가는 각도를 바꾸면 그 타일과 다음 타일 회전이 함께 바뀐다).
 * 뒤 타일은 예전 BPM으로 돌려놓는다. 회전이 0인 타일(미드스핀)은 그대로.
 */
export function keepTiming(before: LevelData, after: LevelData, from: number, to: number): LevelData {
  const b = compileChart(before);
  const c = compileChart(after);
  const last = c.finish;
  const lo = Math.max(0, from);
  const hi = Math.min(last - 1, to);
  if (hi < lo) return after;
  const lv = cloneLevel(after);
  for (let i = lo; i <= hi; i++) {
    const dur = b.tiles[i]?.duration ?? 0;
    const beats = c.tiles[i].beats;
    if (!(dur > 1e-9) || !(beats > 1e-9)) continue;
    // 길이가 그대로면 손대지 않는다
    if (Math.abs(c.tiles[i].duration - dur) < 1e-9) continue;
    lv.actions = lv.actions.filter((x) => !(x.type === 'SetSpeed' && x.floor === i));
    lv.actions.push({ floor: i, type: 'SetSpeed', bpm: Math.round(((beats * 60) / dur) * 1e6) / 1e6 });
  }
  const next = hi + 1;
  if (next <= last && b.tiles[next]) {
    const own = lv.actions.filter((x) => x.type === 'SetSpeed' && x.floor === next);
    if (own.length === 0 || own.some((x) => x.type === 'SetSpeed' && x.bpm === undefined)) {
      lv.actions = lv.actions.filter((x) => !(x.type === 'SetSpeed' && x.floor === next));
      const prev = compileChart(lv).tiles[next];
      // 이미 예전 BPM이면 속도 바꾸기를 더하지 않는다
      if (Math.abs(prev.bpm - b.tiles[next].bpm) > 1e-9) lv.actions.push({ floor: next, type: 'SetSpeed', bpm: b.tiles[next].bpm });
    }
  }
  return lv;
}

export interface SpinResult {
  level: LevelData;
  /** 시작 각도 → 끝 각도 (°), 걸리는 박 수 (시작 타일 BPM 기준) */
  from: number;
  to: number;
  beats: number;
}

/**
 * 카메라 계속 회전: from번 타일부터 to번 타일까지 카메라가 degrees만큼 고르게(일정한 속도로) 돈다 (원작 MoveCamera 회전 + Linear).
 * from번 타일에 카메라 이벤트(회전 = 그때 각도 + degrees, 길이 = 두 타일 사이 시간을 from 타일 BPM 박으로, 이징 linear)를 넣는다.
 * 카메라 회전 값은 '최종 각도'라 돌고 난 뒤 그 각도에 머문다. 360처럼 한 바퀴를 넣으면 제자리로 보인다.
 * 시작 각도 = from 타일 시각까지 실행된 카메라 이벤트의 마지막 회전 값 (없으면 0, 조건 연출은 셈하지 않음).
 */
export function spinCamera(level: LevelData, from: number, to: number, degrees: number): SpinResult | null {
  const ch = compileChart(level);
  const a = Math.max(0, Math.min(from, to, ch.finish));
  const b = Math.min(ch.finish, Math.max(from, to));
  if (b <= a || !Number.isFinite(degrees) || degrees === 0) return null;
  const t0 = ch.tiles[a].time;
  let rot = 0;
  for (const v of ch.visual) {
    if (v.time > t0 + 1e-9) break;
    if (v.action.type === 'Camera' && v.action.rotation !== undefined) rot = v.action.rotation;
  }
  const beats = ((ch.tiles[b].time - t0) * ch.tiles[a].bpm) / 60;
  if (!(beats > 0)) return null;
  const to2 = Math.round((rot + degrees) * 1e6) / 1e6;
  const lv = addAction(level, { floor: a, type: 'Camera', rotation: to2, duration: Math.round(beats * 1e6) / 1e6, ease: 'linear' });
  return { level: lv, from: rot, to: to2, beats };
}

// ───────────── 범위 편집 (여러 타일 선택: 복사·붙여넣기·지우기·뒤집기·이벤트 넣기) ─────────────

const RANGED = (a: Action): a is Extract<Action, { from: number; to: number }> =>
  a.type === 'RecolorTrack' || a.type === 'MoveTrack' || a.type === 'TrackBase';

/** 복사한 타일 묶음: 각 타일로 들어오는 방향(각도)과, 묶음 첫 타일 기준 번호로 옮긴 이벤트 */
export interface TileClip {
  angles: number[];
  actions: Action[];
  /** 복사한 첫 타일 바로 앞 타일의 공전 방향 — 붙일 자리 방향이 다르면 회전 반전으로 맞춘다 (박자 그대로) */
  dir: Dir;
}

function toggleTwirl(lv: LevelData, f: number): void {
  if (f < 0 || f > lv.path.length) return;
  const i = lv.actions.findIndex((a) => a.floor === f && a.type === 'Twirl');
  if (i >= 0) lv.actions.splice(i, 1);
  else lv.actions.push({ floor: f, type: 'Twirl' } as Action);
}

/** 범위 [from, to] 정리: 0번 타일은 들어오는 방향이 없어 1번부터, 끝은 도착 타일까지 */
export function clampRange(level: LevelData, from: number, to: number): [number, number] | null {
  const lo = Math.max(1, Math.min(from, to));
  const hi = Math.min(level.path.length, Math.max(from, to));
  return lo <= hi ? [lo, hi] : null;
}

/** 타일 from~to 복사: 그 타일들로 들어오는 각도(path[i-1])와 그 타일들의 이벤트 */
export function copyRange(level: LevelData, from: number, to: number): TileClip | null {
  const r = clampRange(level, from, to);
  if (!r) return null;
  const [lo, hi] = r;
  const angles = level.path.slice(lo - 1, hi);
  const actions = level.actions
    .filter((a) => a.floor >= lo && a.floor <= hi)
    .map((a) => {
      const c = JSON.parse(JSON.stringify(a)) as Action;
      c.floor -= lo;
      if (RANGED(c)) {
        c.from = Math.max(0, c.from - lo);
        c.to = Math.max(c.from, c.to - lo);
      }
      return c;
    });
  return { angles, actions, dir: compileChart(level).tiles[lo - 1].dir };
}

/** 각 타일 번호 x > pivot 를 k만큼 민다 (범위 이벤트의 from·to 포함) */
function shiftAll(lv: LevelData, pivot: number, k: number): void {
  for (const a of lv.actions) {
    if (a.floor > pivot) a.floor += k;
    if (RANGED(a)) {
      if (a.from > pivot) a.from += k;
      if (a.to > pivot) a.to += k;
    }
  }
}

/** 선택 타일 sel 뒤에 복사한 타일 묶음을 끼운다. 반환: 새 레벨과 붙인 범위 */
export function pasteAfter(level: LevelData, sel: number, clip: TileClip): { level: LevelData; from: number; to: number } {
  const lv = cloneLevel(level);
  const k = clip.angles.length;
  const at = Math.min(sel, lv.path.length);
  lv.path.splice(at, 0, ...clip.angles.map(normDeg));
  shiftAll(lv, at, k);
  for (const a of clip.actions) {
    const c = JSON.parse(JSON.stringify(a)) as Action;
    c.floor += at + 1;
    if (RANGED(c)) {
      c.from += at + 1;
      c.to += at + 1;
    }
    lv.actions.push(c);
  }
  // 붙인 자리 앞 공전 방향이 복사한 곳과 다르면 붙인 구간만 반대로 돌게 (뒤는 원래 방향)
  const before = compileChart(level).tiles[at].dir;
  if (before !== clip.dir) toggleTwirl(lv, at + 1);
  // 붙인 구간이 끝난 뒤 (예전 다음 타일)는 붙이기 전과 같은 방향으로
  if (at + k + 1 <= lv.path.length && compileChart(lv).tiles[at + k].dir !== before) toggleTwirl(lv, at + k + 1);
  return { level: lv, from: at + 1, to: at + k };
}

/** 타일 from~to 지우기 (0번 타일은 남김). 반환: 새 레벨과 선택할 타일 */
export function deleteRange(level: LevelData, from: number, to: number): { level: LevelData; sel: number } {
  const r = clampRange(level, from, to);
  if (!r) return { level, sel: Math.max(0, Math.min(from, to)) };
  let [lo, hi] = r;
  // 도착 타일까지 지우면 길이 하나도 안 남지 않게 (타일 하나는 남긴다)
  if (hi - lo + 1 >= level.path.length) lo = Math.max(lo, hi - level.path.length + 2);
  if (lo > hi) return { level, sel: from };
  const k = hi - lo + 1;
  const lv = cloneLevel(level);
  lv.path.splice(lo - 1, k);
  lv.actions = lv.actions.filter((a) => a.floor < lo || a.floor > hi);
  for (const a of lv.actions) {
    if (a.floor > hi) a.floor -= k;
    if (RANGED(a)) {
      const m = (x: number) => (x > hi ? x - k : x >= lo ? lo - 1 : x);
      a.from = Math.max(0, m(a.from));
      a.to = Math.max(a.from, m(a.to));
    }
  }
  const n = lv.path.length;
  lv.actions = lv.actions.filter((a) => a.floor <= n);
  return { level: lv, sel: lo - 1 };
}

/**
 * 타일 from~to 모양 뒤집기 (좌우: 180° − 각도, 상하: −각도).
 * 거울에 비친 길은 공전 방향이 반대여야 박자가 같으므로, 범위 첫 타일과 끝 타일에서 회전 방향을 뒤집는다 (Twirl 넣기/빼기).
 * 범위 첫 타일 앞·끝 타일은 한쪽 각도만 뒤집혀 길이가 바뀔 수 있다 (이어지는 곳).
 */
export function mirrorRange(level: LevelData, from: number, to: number, axis: 'h' | 'v'): LevelData {
  const r = clampRange(level, from, to);
  if (!r) return level;
  const [lo, hi] = r;
  const lv = cloneLevel(level);
  // 범위 타일로 들어오는 각도 (lo-1 .. hi-1) — 범위 안 타일은 들어오고 나가는 각도가 모두 뒤집힌다
  for (let i = lo - 1; i <= hi - 1; i++) lv.path[i] = normDeg(axis === 'h' ? 180 - lv.path[i] : -lv.path[i]);
  const toggle = (f: number) => toggleTwirl(lv, f);
  // 타일 lo~hi-1은 공전 방향 반대로 (박자 그대로), hi부터 원래 방향
  toggle(lo);
  toggle(hi);
  return lv;
}

/**
 * 타일 from~to 모양을 통째로 돌리기 (+ = 반시계, 도 단위): 범위 타일로 들어오는 각도에 모두 같은 각을 더한다.
 * 범위 안 타일끼리 꺾이는 각은 그대로라 박자도 그대로. 범위 첫 타일 앞·끝 타일(이어지는 곳)은 길이가 바뀔 수 있다.
 */
export function rotateRange(level: LevelData, from: number, to: number, degrees: number): LevelData {
  const r = clampRange(level, from, to);
  if (!r || !Number.isFinite(degrees) || degrees % 360 === 0) return level;
  const [lo, hi] = r;
  const lv = cloneLevel(level);
  for (let i = lo - 1; i <= hi - 1; i++) lv.path[i] = normDeg(lv.path[i] + degrees);
  return lv;
}

/** 타일 from~to 각각에 같은 이벤트 넣기 (make가 타일 번호마다 새 이벤트를 만든다) */
export function addToRange(level: LevelData, from: number, to: number, make: (floor: number) => Action): LevelData {
  const lo = Math.max(0, Math.min(from, to));
  const hi = Math.min(level.path.length, Math.max(from, to));
  const lv = cloneLevel(level);
  for (let f = lo; f <= hi; f++) lv.actions.push(make(f));
  return lv;
}
