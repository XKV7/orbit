import { describe, expect, it } from 'vitest';
import { autoChart } from '../src/core/autochart';
import { compileChart } from '../src/core/chart';
import { validateLevel } from '../src/core/level';

const SR = 8000;

function kickSong(bpm: number, first: number, beatsAt: number[], lengthSec: number): Float32Array {
  const out = new Float32Array(Math.ceil(lengthSec * SR));
  const beat = 60 / bpm;
  for (const b of beatsAt) {
    const s0 = Math.floor((first + b * beat) * SR);
    let ph = 0;
    for (let i = 0; i < 0.15 * SR; i++) {
      const t = i / SR;
      ph += (2 * Math.PI * (50 + 120 * Math.exp(-t * 30))) / SR;
      if (s0 + i < out.length) out[s0 + i] += Math.sin(ph) * Math.exp(-t * 12) * 0.8;
    }
  }
  return out;
}

describe('자동 채보: 소리 없는 곳은 채우지 않는다', () => {
  // 120 BPM: 0~63박 킥(박마다 + 반박 가끔), 64~79박(8초) 무음, 80~143박 킥, 그 뒤 12초 무음
  const bpm = 120;
  const first = 1.0;
  const beats: number[] = [];
  for (let b = 0; b < 144; b++) {
    if (b >= 64 && b < 80) continue;
    beats.push(b);
    if (b % 4 === 2) beats.push(b + 0.5);
  }
  const song = kickSong(bpm, first, beats, first + (144 * 60) / bpm + 12);
  const silent = [
    [first + (64.6 * 60) / bpm, first + (79.4 * 60) / bpm],
    [first + (144.6 * 60) / bpm, Infinity],
  ];
  for (const opt of [{ difficulty: 'normal' as const }, { difficulty: 'hard' as const }, { pgu: 15 }, { pgu: 45 }]) {
    it(JSON.stringify(opt), () => {
      const r = autoChart(song, SR, { title: 't', effects: false, ...opt });
      expect(r).not.toBeNull();
      expect(validateLevel(r!.level).ok).toBe(true);
      const c = compileChart(r!.level);
      const inSilence = c.times.slice(1).filter((t) => silent.some(([a, b]) => t > a && t < b));
      expect(inSilence).toEqual([]);
      // 끝나는 곳은 마지막 킥 근처
      expect(c.lastTime).toBeLessThan(first + (144 * 60) / bpm + 1.5);
    }, 30000);
  }
});
