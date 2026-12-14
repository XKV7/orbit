import { beforeAll, describe, expect, it } from 'vitest';

// 설정 모듈은 localStorage를 쓴다 — 노드 시험용 간단한 대역
beforeAll(() => {
  const m = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
});

describe('최고 기록 기기 간 동기화 (체크포인트·판정 난이도 포함)', () => {
  it('받은 기록이 순위 순서로 나을 때만 바꾸고, 난이도·횟수도 함께', async () => {
    const s = await import('../src/game/settings');
    s.submitBest('a', 90, 'normal', 3);
    s.submitBest('b', 95, 'strict', 0);
    s.mergeRecords({
      a: { acc: 80, cp: 1, diff: 'lenient' }, // 체크포인트가 적어 더 나음 → 바뀜
      b: { acc: 99, cp: 2, diff: 'normal' }, // 정확도는 높지만 체크포인트가 많음 → 그대로
      c: { acc: 70, cp: 0, diff: 'strict' }, // 이 기기에 없던 레벨
      d: { acc: 'x', cp: 0 }, // 잘못된 값은 무시
    });
    expect([s.getBest('a'), s.getBestCp('a'), s.getBestDiff('a')]).toEqual([80, 1, 'lenient']);
    expect([s.getBest('b'), s.getBestCp('b'), s.getBestDiff('b')]).toEqual([95, 0, 'strict']);
    expect([s.getBest('c'), s.getBestCp('c'), s.getBestDiff('c')]).toEqual([70, 0, 'strict']);
    expect(s.getBest('d')).toBeNull();
    expect(s.allRecords().a).toEqual({ acc: 80, cp: 1, diff: 'lenient' });
  });
  it('같은 기록인데 이 기기만 난이도를 모르면 받아 온다', async () => {
    const s = await import('../src/game/settings');
    s.mergeBests({ e: 88 }); // 예전 형식(숫자만)
    expect(s.getBestDiff('e')).toBeNull();
    s.mergeRecords({ e: { acc: 88, cp: 0, diff: 'normal' } });
    expect(s.getBestDiff('e')).toBe('normal');
  });
});
