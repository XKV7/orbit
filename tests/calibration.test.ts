import { describe, expect, it } from 'vitest';
import { offsetFor, type DeviceProfile } from '../src/audio/device';
import { isRestBeat, resolveTapOffset, steadyMean } from '../src/core/offset';

const prof = (lat: number, offset: number, at: number): DeviceProfile => ({ lat, offset, grade: 'A', at });

describe('device offset', () => {
  it('uses the same-kind profile even when reported latency drifts', () => {
    const list = [prof(20, 60, 1)];
    expect(offsetFor(list, 20)).toBe(60);
    expect(offsetFor(list, 55)).toBe(60); // 예전엔 지연이 바뀌면 보정을 못 찾아 0
  });
  it('keeps bluetooth and wired apart, newest wins', () => {
    const list = [prof(20, 60, 1), prof(250, 280, 2), prof(30, 70, 3)];
    expect(offsetFor(list, 25)).toBe(70);
    expect(offsetFor(list, 240)).toBe(280);
  });
  it('estimates from the other kind by latency difference', () => {
    expect(offsetFor([prof(20, 60, 1)], 220)).toBe(260);
  });
  it('falls back to reported latency when never calibrated', () => {
    expect(offsetFor([], 40)).toBe(40);
  });
});

describe('steadyMean', () => {
  it('ignores outlier taps', () => {
    expect(steadyMean([50, 52, 48, 51, 49, 50, 200])).toBeCloseTo(50, 0);
  });
});

describe('resolveTapOffset (180 BPM, rest every 4th beat)', () => {
  const B = 1000 / 3;
  // 드럼이 울리는 박에만, 실제 지연 lat으로 친 탭 (작은 흔들림)
  const taps = (lat: number, n = 24, tapRests = false) => {
    const out: number[] = [];
    for (let k = 2; out.length < n; k++) {
      if (!tapRests && isRestBeat(k)) continue;
      out.push(k * B + lat + ((k * 7) % 11) - 5);
    }
    return out;
  };
  it('finds a bluetooth delay even when the browser under-reports latency', () => {
    // 실제 280ms, 브라우저는 0ms라고 함 → 예전 방식이면 280 − 333 = −53ms
    expect(resolveTapOffset(taps(280), B, 0).offset).toBeCloseTo(280, -1);
    expect(resolveTapOffset(taps(450), B, 120).offset).toBeCloseTo(450, -1);
  });
  it('keeps small wired delays', () => {
    expect(resolveTapOffset(taps(40), B, 20).offset).toBeCloseTo(40, -1);
    expect(resolveTapOffset(taps(-30), B, 10).offset).toBeCloseTo(-30, -1);
  });
  it('does not split taps around the half-beat boundary', () => {
    const r = resolveTapOffset(taps(170), B, 0);
    expect(r.offset).toBeCloseTo(170, -1);
    expect(Math.max(...r.errs) - Math.min(...r.errs)).toBeLessThan(20);
  });
  it('falls back to the reported latency when the player also taps the rests', () => {
    expect(resolveTapOffset(taps(280, 24, true), B, 250).offset).toBeCloseTo(280, -1);
  });
});
