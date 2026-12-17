import { describe, expect, it } from 'vitest';
import { findSongTempo } from '../src/core/autochart';

describe('BPM · 첫 박 찾기 (findSongTempo)', () => {
  it('킥은 정박, 큰 하이햇은 반 박 자리, 2초 무음 뒤 시작 → 128 BPM · 첫 박 2초', () => {
    const sr = 22050;
    const bpm = 128;
    const beat = 60 / bpm;
    const start = 2;
    const x = new Float32Array(sr * 40);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let k = 0; start + k * beat < 39; k++) {
      const t = start + k * beat;
      const s0 = Math.round(t * sr);
      for (let j = 0; j < sr * 0.25; j++) {
        const tt = j / sr;
        x[s0 + j] += 0.6 * Math.exp(-tt * 14) * Math.sin(2 * Math.PI * (50 * tt + (100 / 30) * (1 - Math.exp(-tt * 30))));
      }
      const h0 = Math.round((t + beat / 2) * sr);
      for (let j = 0; j < sr * 0.04; j++) x[h0 + j] += 0.7 * Math.exp((-j / sr) * 90) * rnd();
    }
    const r = findSongTempo(x, sr)!;
    expect(r).not.toBeNull();
    expect(r.bpm).toBe(128);
    expect(Math.abs(r.offset - start)).toBeLessThan(0.015);
  });
});
