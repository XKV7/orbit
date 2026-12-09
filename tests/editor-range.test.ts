import { describe, expect, it } from 'vitest';
import { compileChart } from '../src/core/chart';
import { addToRange, copyRange, deleteRange, mirrorRange, pasteAfter, rotateRange } from '../src/core/editorOps';
import { emptyLevel } from '../src/core/level';
import type { LevelData } from '../src/core/types';

function lvl(path: number[], actions: LevelData['actions'] = []): LevelData {
  const l = emptyLevel();
  l.path = path;
  l.actions = actions;
  return l;
}

describe('범위 편집', () => {
  it('복사 → 붙여넣기: 같은 모양·이벤트가 선택 타일 뒤에, 뒤 이벤트는 밀린다', () => {
    const l = lvl([0, 90, 180, 90, 0], [
      { floor: 2, type: 'Twirl' },
      { floor: 3, type: 'SetSpeed', bpm: 200 },
      { floor: 5, type: 'Checkpoint' },
    ]);
    const clip = copyRange(l, 2, 3)!;
    expect(clip.angles).toEqual([90, 180]);
    expect(clip.actions.map((a) => [a.type, a.floor])).toEqual([
      ['Twirl', 0],
      ['SetSpeed', 1],
    ]);
    const r = pasteAfter(l, 4, clip);
    expect(r.level.path).toEqual([0, 90, 180, 90, 90, 180, 0]);
    expect([r.from, r.to]).toEqual([5, 6]);
    const at = (t: string) => r.level.actions.filter((a) => a.type === t).map((a) => a.floor).sort((a, b) => a - b);
    // 붙인 자리(타일 4)는 이미 반대 방향이라 복사본의 회전 반전은 빠진다 — 붙인 구간·뒤 타일 모두 원래 방향 그대로
    expect(at('Twirl')).toEqual([2]);
    expect(at('SetSpeed')).toEqual([3, 6]);
    expect(at('Checkpoint')).toEqual([7]);
    // 붙인 타일들의 박 수가 원래 타일과 같다 (방향·각도 같음)
    const a = compileChart(l);
    const b = compileChart(r.level);
    expect(b.tiles[5].beats).toBeCloseTo(a.tiles[2].beats);
    expect(b.tiles[5].dir).toBe(a.tiles[2].dir);
    expect(b.tiles[7].dir).toBe(a.tiles[5].dir);
  });

  it('범위 지우기: 이벤트도 지우고 뒤는 당긴다, 0번 타일은 남는다', () => {
    const l = lvl([0, 90, 180, 90, 0], [
      { floor: 2, type: 'Twirl' },
      { floor: 4, type: 'Checkpoint' },
      { floor: 0, type: 'RecolorTrack', from: 1, to: 5, color: '#ff0000' } as LevelData['actions'][number],
    ]);
    const r = deleteRange(l, 2, 3);
    expect(r.level.path).toEqual([0, 90, 0]);
    expect(r.sel).toBe(1);
    expect(r.level.actions.find((a) => a.type === 'Twirl')).toBeUndefined();
    expect(r.level.actions.find((a) => a.type === 'Checkpoint')!.floor).toBe(2);
    const rc = r.level.actions.find((a) => a.type === 'RecolorTrack') as { from: number; to: number };
    expect([rc.from, rc.to]).toEqual([1, 3]);
    expect(deleteRange(l, 0, 99).level.path.length).toBe(1);
  });

  it('좌우·상하 뒤집기: 범위 안 타일 박자는 그대로', () => {
    const l = lvl([0, 60, 150, 90, 210, 0, 0]);
    const before = compileChart(l);
    for (const ax of ['h', 'v'] as const) {
      const m = mirrorRange(l, 2, 5, ax);
      const after = compileChart(m);
      for (let i = 2; i < 5; i++) expect(after.tiles[i].beats).toBeCloseTo(before.tiles[i].beats);
      expect(m.path[2]).toBe(ax === 'h' ? 30 : 210);
    }
  });

  it('범위 돌리기: 범위 안 타일 박자는 그대로, 각도는 모두 같은 만큼', () => {
    const l = lvl([0, 60, 150, 90, 210, 0, 0]);
    const before = compileChart(l);
    for (const d of [90, -45, 180, 15]) {
      const m = rotateRange(l, 2, 5, d);
      const after = compileChart(m);
      for (let i = 2; i < 5; i++) expect(after.tiles[i].beats).toBeCloseTo(before.tiles[i].beats);
      for (let i = 1; i <= 4; i++) expect((((m.path[i] - l.path[i]) % 360) + 360) % 360).toBeCloseTo(((d % 360) + 360) % 360);
      expect(m.path[0]).toBe(l.path[0]);
      expect(m.path[5]).toBe(l.path[5]);
    }
    expect(rotateRange(l, 2, 5, 360)).toBe(l);
  });

  it('범위에 이벤트 넣기', () => {
    const l = lvl([0, 0, 0, 0]);
    const r = addToRange(l, 3, 1, (f) => ({ floor: f, type: 'Checkpoint' }));
    expect(r.actions.map((a) => a.floor)).toEqual([1, 2, 3]);
  });
});
