import { describe, expect, it } from 'vitest';
import { AutoQuality, FramePacer, LOWEST, QUALITY } from '../src/core/pacer';

/** hz 화면에서 10초 동안 실제로 그린 간격들 */
function gaps(hz: number, half: boolean): number[] {
  const p = new FramePacer();
  const at: number[] = [];
  for (let i = 0; i < hz * 11; i++) {
    const t = 1000 + (i * 1000) / hz + Math.sin(i * 7.3) * 0.3; // 조금 흔들리는 갱신 시각
    if (i === hz) p.half = half;
    if (p.tick(t) && i > hz) at.push(t);
  }
  return at.slice(1).map((t, i) => t - at[i]);
}

/** 단계마다 프레임 시간이 cost(level)인 기기를 60Hz로 돌린다 → 단계 기록 */
function run(cost: (level: number, sec: number) => number, secs: number, baseRes = 2, filters = true): { q: AutoQuality; log: [number, number][] } {
  const q = new AutoQuality();
  q.reset(0, 0);
  const log: [number, number][] = [];
  for (let t = 1000; t < secs * 1000; ) {
    const ms = Math.ceil(cost(q.level, t / 1000) / 16.67 - 1e-6) * 16.67; // 화면 주기에 맞춰 반올림
    t += ms;
    if (q.frame(ms, filters, baseRes, t)) log.push([t / 1000, q.level]);
  }
  return { q, log };
}

describe('프레임 간격', () => {
  it('120·144Hz를 절반으로 그릴 때 간격이 고르다 (8ms·25ms가 섞이지 않는다)', () => {
    for (const hz of [120, 144]) {
      const g = gaps(hz, true);
      const want = 2000 / hz;
      expect(Math.max(...g)).toBeLessThan(want + 1);
      expect(Math.min(...g)).toBeGreaterThan(want - 1);
    }
  });
  it('60·90Hz 화면은 절반으로 그리지 않는다', () => {
    for (const hz of [60, 90]) expect(Math.max(...gaps(hz, true))).toBeLessThan(1000 / hz + 1);
  });
});

describe('자동 화질', () => {
  it('빠른 기기는 그대로 둔다', () => {
    expect(run(() => 9, 60).log).toEqual([]);
  });
  it('느린 기기는 3초 안에 60fps가 되는 단계까지 내려가고, 거의 거기 머문다', () => {
    const cost = [45, 38, 24, 14, 11, 8];
    const { q, log } = run((l) => cost[l], 180);
    expect(log[0][0]).toBeLessThan(2.5);
    expect(log.find(([, l]) => l >= 3)![0]).toBeLessThan(4);
    expect(q.level).toBeGreaterThanOrEqual(3);
    expect(log.length).toBeLessThan(10); // 왔다 갔다 하지 않는다
  });
  it('끝까지 낮춰도 소용없으면(배터리 절약 30fps 고정) 흐리게 두지 않는다', () => {
    const { q, log } = run(() => 33, 30);
    expect(log.some(([, l]) => l === LOWEST)).toBe(true);
    expect(q.level).toBeLessThanOrEqual(1);
  });
  it('배율 1 화면에서 필터가 없으면 낮출 것이 없다', () => {
    expect(run(() => 40, 20, 1, false).log).toEqual([]);
  });
  it('무거운 장면이 지나가면 되돌린다', () => {
    const { q } = run((l, s) => (s < 10 && l < 3 ? 30 : 8), 120);
    expect(q.level).toBe(0);
    expect(QUALITY[0].res).toBe(Infinity);
  });
});
