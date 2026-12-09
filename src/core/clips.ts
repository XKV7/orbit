import { ACTION_TYPES } from './level';
import type { Action } from './types';
import type { TileClip } from './editorOps';

/** 보관함에 저장한 타일 묶음 (복사한 모양·이벤트) — 다른 레벨을 만들 때 다시 붙여 넣는다 */
export interface SavedClip {
  id: string;
  name: string;
  /** 저장 시각 (ms) */
  at: number;
  clip: TileClip;
}

/** 파일로 주고받을 때 맨 위 표시 */
export const CLIP_FILE_TAG = 'orbit-clips';
export const CLIP_FILE_EXT = '.orbit-clips.json';

/** 믿을 수 없는 값(저장소·파일)에서 타일 묶음을 꺼낸다. 이상하면 null */
export function validClip(x: unknown): TileClip | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (!Array.isArray(o.angles) || o.angles.length === 0 || o.angles.length > 100000) return null;
  if (!o.angles.every((a) => typeof a === 'number' && Number.isFinite(a))) return null;
  if (!Array.isArray(o.actions)) return null;
  const n = o.angles.length;
  const types = new Set<string>(ACTION_TYPES);
  const actions: Action[] = [];
  for (const a of o.actions) {
    if (!a || typeof a !== 'object') return null;
    const r = a as Record<string, unknown>;
    if (typeof r.type !== 'string' || !types.has(r.type)) continue; // 모르는 이벤트는 버림 (다른 판에서 만든 것)
    if (typeof r.floor !== 'number' || !Number.isInteger(r.floor) || r.floor < 0 || r.floor >= n) continue;
    actions.push(JSON.parse(JSON.stringify(r)) as Action);
  }
  const dir = o.dir === 'CCW' ? 'CCW' : 'CW';
  return { angles: (o.angles as number[]).slice(), actions, dir };
}

export function validSaved(x: unknown): SavedClip | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const clip = validClip(o.clip);
  if (!clip) return null;
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 60) : '이름 없음';
  const id = typeof o.id === 'string' && o.id ? o.id.slice(0, 40) : newClipId();
  const at = typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : Date.now();
  return { id, name, at, clip };
}

export function newClipId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** 보관함 → 파일 내용 */
export function clipsToText(list: SavedClip[]): string {
  return JSON.stringify({ [CLIP_FILE_TAG]: 1, clips: list });
}

/** 파일 내용 → 묶음들 (보관함 파일·묶음 하나 모두 받음). 읽을 수 없으면 null */
export function clipsFromText(text: string): SavedClip[] | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const raw = Array.isArray(o.clips) ? o.clips : Array.isArray(v) ? (v as unknown[]) : [v];
  const out = raw.map(validSaved).filter((c): c is SavedClip => !!c);
  return out.length ? out : null;
}
