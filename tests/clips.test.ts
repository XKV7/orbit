import { describe, expect, it } from 'vitest';
import { clipsFromText, clipsToText, validClip, type SavedClip } from '../src/core/clips';
import type { TileClip } from '../src/core/editorOps';

describe('보관함 (복사한 타일 묶음 저장)', () => {
  const clip: TileClip = { angles: [90, 180, 45], actions: [{ floor: 1, type: 'Twirl' }, { floor: 2, type: 'SetSpeed', bpm: 200 }], dir: 'CCW' };
  it('파일로 내보냈다 다시 읽으면 같다', () => {
    const list: SavedClip[] = [{ id: 'a', name: '마법진 1', at: 1, clip }];
    const back = clipsFromText(clipsToText(list))!;
    expect(back).toHaveLength(1);
    expect(back[0].name).toBe('마법진 1');
    expect(back[0].clip).toEqual(clip);
  });
  it('이상한 값은 걸러낸다', () => {
    expect(validClip({ angles: [], actions: [] })).toBeNull();
    expect(validClip({ angles: [1, 'x'], actions: [] })).toBeNull();
    expect(validClip(null)).toBeNull();
    const c = validClip({ angles: [0, 90], actions: [{ floor: 5, type: 'Twirl' }, { floor: 0, type: 'Nope' }, { floor: 1, type: 'Checkpoint' }], dir: 'x' })!;
    expect(c.actions).toEqual([{ floor: 1, type: 'Checkpoint' }]);
    expect(c.dir).toBe('CW');
    expect(clipsFromText('not json')).toBeNull();
    expect(clipsFromText('{"clips":[{"name":"x"}]}')).toBeNull();
  });
});
