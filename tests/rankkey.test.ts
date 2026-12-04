import { describe, expect, it } from 'vitest';
import { adofaiRankKey, rankKey } from '../src/online/cloud';
import type { LevelPackage } from '../src/levels/package';
import type { LevelData } from '../src/core/types';

const level = (over: Partial<LevelData> = {}): LevelData =>
  ({
    version: 1,
    meta: { title: 'Song', artist: 'Artist' },
    settings: { bpm: 150 },
    path: [0, 90, 180],
    actions: [{ floor: 1, type: 'Twirl' }],
    decorations: [],
    ...over,
  }) as unknown as LevelData;

const pkg = (lv: LevelData, extra: Partial<LevelPackage> = {}): LevelPackage => ({ id: 'local-123', level: lv, files: new Map(), builtin: false, warnings: [], imported: 'adofai', ...extra });

describe('원작 맵 순위 열쇠', () => {
  it('같은 맵이면 패키지 id와 상관없이 같은 열쇠', () => {
    const a = rankKey(pkg(level()));
    const b = rankKey(pkg(level(), { id: 'local-999' }));
    expect(a).toMatch(/^adofai-[0-9a-f]{16}$/);
    expect(a).toBe(b);
  });
  it('연출(장식·필터)만 다르면 같은 열쇠, 길·박자가 다르면 다른 열쇠', () => {
    const base = adofaiRankKey(level());
    expect(adofaiRankKey(level({ actions: [{ floor: 1, type: 'Twirl' }, { floor: 2, type: 'Filter' } as never] }))).toBe(base);
    expect(adofaiRankKey(level({ path: [0, 90, 90] }))).not.toBe(base);
    expect(adofaiRankKey(level({ settings: { bpm: 151 } as never }))).not.toBe(base);
    expect(adofaiRankKey(level({ actions: [{ floor: 2, type: 'Twirl' }] as never }))).not.toBe(base);
  });
  it('원작이 아닌 기기 레벨은 순위 없음', () => {
    expect(rankKey(pkg(level(), { imported: undefined }))).toBeNull();
  });
});
