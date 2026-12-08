import { describe, expect, it } from 'vitest';
import { betterRecord, compareRecords, formatRecord } from '../src/core/record';

describe('기록 비교 (체크포인트 적은 순 → 정확도)', () => {
  it('체크포인트가 적으면 정확도가 낮아도 위', () => {
    expect(betterRecord({ acc: 70, cp: 0 }, { acc: 99, cp: 3 })).toBe(true);
    expect(betterRecord({ acc: 99, cp: 3 }, { acc: 70, cp: 0 })).toBe(false);
  });
  it('같은 횟수면 정확도', () => {
    expect(betterRecord({ acc: 80, cp: 2 }, { acc: 79, cp: 2 })).toBe(true);
    expect(betterRecord({ acc: 79, cp: 2 }, { acc: 79, cp: 2 })).toBe(false);
  });
  it('정렬과 표시', () => {
    const rows = [{ acc: 99, cp: 5 }, { acc: 60 }, { acc: 90, cp: 1 }, { acc: 95 }];
    rows.sort(compareRecords);
    expect(rows.map(formatRecord)).toEqual(['95.00%', '60.00%', '90.00% (1)', '99.00% (5)']);
  });
});
