import { describe, expect, it } from 'vitest';
import { pguFromLabel, pguLabel } from '../src/core/pgu';
import { parseLevelJson, serializeLevel } from '../src/core/level';
import { demoLevels } from '../src/levels/demos';

describe('PGU 난이도', () => {
  it('번호 ↔ 이름', () => {
    expect(pguLabel(1)).toBe('P1');
    expect(pguLabel(20)).toBe('P20');
    expect(pguLabel(21)).toBe('G1');
    expect(pguLabel(60)).toBe('U20');
    expect(pguLabel(0)).toBeNull();
    expect(pguLabel(61)).toBeNull();
    for (let n = 1; n <= 60; n++) expect(pguFromLabel(pguLabel(n)!)).toBe(n);
    expect(pguFromLabel('g12')).toBe(32);
    expect(pguFromLabel('P21')).toBe(0);
  });
  it('레벨에 저장·불러오기 (범위 밖은 버림)', () => {
    const lv = structuredClone(demoLevels()[0].level);
    lv.meta.pgu = 33;
    const r = parseLevelJson(serializeLevel(lv));
    expect(r.ok && r.level.meta.pgu).toBe(33);
    lv.meta.pgu = 99;
    const r2 = parseLevelJson(serializeLevel(lv));
    expect(r2.ok && r2.level.meta.pgu).toBeUndefined();
  });
});
