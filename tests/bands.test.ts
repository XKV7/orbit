import { describe, expect, it } from 'vitest';
import { BANDS, bandGains, defaultBandState, envelopeOf, onsetsOf, parseBandState, peaksOf } from '../src/core/bands';

describe('타임라인 악기별(음역대)', () => {
  it('재생 음량: 모두 켜면 나누지 않음, 끄기·이것만 듣기', () => {
    const st = defaultBandState();
    expect(bandGains(st)).toBeNull();
    st.mute[0] = true;
    expect(bandGains(st)).toEqual([0, 1, 1, 1]);
    st.solo = 3;
    expect(bandGains(st)).toEqual([0, 0, 0, 1]);
    expect(BANDS.length).toBe(4);
  });
  it('저장 값 읽기 (틀린 형식은 기본값)', () => {
    expect(parseBandState('{bad')).toEqual(defaultBandState());
    const s = parseBandState(JSON.stringify({ split: true, show: [true, false, true, true], mute: [false, false, true, false], solo: 9 }));
    expect(s.split).toBe(true);
    expect(s.show[1]).toBe(false);
    expect(s.mute[2]).toBe(true);
    expect(s.solo).toBe(-1);
  });
  it('소리 시작점: 0.5초마다 짧은 타격음 → 그 자리', () => {
    const sr = 8000;
    const x = new Float32Array(sr * 4);
    const hits = [0.5, 1, 1.5, 2, 2.5, 3, 3.5];
    for (const t of hits) for (let i = 0; i < 400; i++) x[Math.round(t * sr) + i] = Math.sin(i * 0.7) * Math.exp(-i / 80);
    for (let i = 0; i < x.length; i++) x[i] += (((i * 7919) % 101) / 101 - 0.5) * 0.01; // 약한 잡음
    const on = onsetsOf(envelopeOf(x, sr, 0.006));
    expect(on.length).toBe(hits.length);
    on.forEach((t, i) => expect(Math.abs(t - hits[i])).toBeLessThan(0.015));
  });
  it('22050Hz 긴 곡: 뒤로 갈수록 점·파형이 밀리지 않음 (칸 경계를 초 단위로)', () => {
    const sr = 22050;
    const x = new Float32Array(sr * 181);
    const hits = [1, 60, 120, 180];
    for (const t of hits) for (let i = 0; i < 2000; i++) x[Math.round(t * sr) + i] = Math.sin(i * 0.5) * Math.exp(-i / 400);
    const on = onsetsOf(envelopeOf(x, sr, 0.006));
    expect(on.length).toBe(hits.length);
    on.forEach((t, i) => expect(Math.abs(t - hits[i])).toBeLessThan(0.008));
    const p = peaksOf(x, sr);
    expect(p.length).toBe(181 * 200);
    expect(p[180 * 200 - 1]).toBe(0);
    expect(p[180 * 200 + 1]).toBeGreaterThan(0.5);
  });
});
