import { describe, expect, it } from 'vitest';
import { pickNotes, type PickConfig } from '../src/core/notepick';
import type { SongForm } from '../src/core/songform';

const EASY: PickConfig = { npb: 0.9, div: 2, triplets: false, minGapSec: 0.26 };
const MASTER: PickConfig = { npb: 3.8, div: 4, triplets: true, minGapSec: 0.065 };

/** 120BPM, 4마디 반복: 킥(저음) 정박 + 하이햇(고음) 16분 + 작은 잔향 */
function song(bars: number) {
  const bpm = 120;
  const beat = 60 / bpm;
  const first = 0.5;
  const onsets: { t: number; s: number; band: number }[] = [];
  for (let m = 0; m < bars; m++)
    for (let i = 0; i < 16; i++) {
      const b = m * 4 + i / 4;
      if (i % 4 === 0) onsets.push({ t: first + b * beat, s: 60, band: 0 });
      onsets.push({ t: first + b * beat + 0.002, s: i % 2 === 0 ? 30 : 22, band: 2 });
      // 킥 바로 뒤 같은 대역 잔향 (치지 않아야 함)
      if (i % 4 === 0) onsets.push({ t: first + b * beat + 0.06, s: 10, band: 0 });
    }
  const nBeats = bars * 4;
  const form: SongForm = {
    barPhase: 0,
    bars: new Array(bars).fill(0.5),
    sections: [{ start: 0, end: nBeats, kind: 'verse', energy: 0.5 }],
    kick: [],
  };
  return { onsets, bpm, first, form, end: first + nBeats * beat + 1 };
}

describe('pickNotes (칠 소리 고르기)', () => {
  it('난이도가 높을수록 촘촘하고, 쉬움은 정박 위주', () => {
    const s = song(16);
    const easy = pickNotes(s.onsets, s.bpm, s.first, s.form, s.end, EASY);
    const master = pickNotes(s.onsets, s.bpm, s.first, s.form, s.end, MASTER);
    expect(master.length).toBeGreaterThan(easy.length * 2);
    expect(easy.filter((b) => Math.abs(b - Math.round(b)) < 1e-6).length / easy.length).toBeGreaterThan(0.7);
    // 극한은 박 사이(반박·16분)도 친다
    expect(master.some((b) => Math.abs(b - Math.round(b)) > 1e-6)).toBe(true);
    // 격자 밖(잔향 자리)은 없음
    for (const b of master) expect(Math.abs(b * 12 - Math.round(b * 12))).toBeLessThan(1e-6);
  });

  it('같은 리듬의 마디는 같은 채보', () => {
    const s = song(16);
    const picks = pickNotes(s.onsets, s.bpm, s.first, s.form, s.end, MASTER);
    const bar = (m: number) => picks.filter((b) => b >= m * 4 && b < m * 4 + 4).map((b) => +(b - m * 4).toFixed(4));
    // (앞 몇 마디는 곡 첫머리라 덜 잡을 수 있고, 더 잘 잡은 마디가 나오면 그 뒤로는 그것을 따른다)
    for (let m = 5; m < 14; m++) expect(bar(m)).toEqual(bar(4));
  });
});
