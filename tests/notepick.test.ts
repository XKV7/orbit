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

  it('P10~G7(셋잇단 조금만): 셋잇단 소리가 분명한 곳에만 조금', () => {
    // 120BPM: 8분 리듬 마디 사이사이에 2/3박 간격 셋잇단(정박·2/3·4/3박) 마디, 마디마다 조금씩 세기가 달라 반복 마디가 아님
    const bpm = 120;
    const beat = 60 / bpm;
    const first = 0.5;
    const bars = 64;
    const onsets: { t: number; s: number; band: number }[] = [];
    for (let m = 0; m < bars; m++) {
      const trip = m % 8 === 5;
      const pos = trip ? [0, 2 / 3, 4 / 3, 2, 8 / 3, 10 / 3] : [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5];
      for (const p of pos) onsets.push({ t: first + (m * 4 + p) * beat, s: 40 + ((m * 7 + p * 13) % 9), band: 1 });
      for (let i = 0; i < 4; i++) onsets.push({ t: first + (m * 4 + i) * beat + 0.001, s: 50, band: 0 });
    }
    const nBeats = bars * 4;
    const form: SongForm = { barPhase: 0, bars: new Array(bars).fill(0.5), sections: [{ start: 0, end: nBeats, kind: 'verse', energy: 0.5 }], kick: [] };
    const end = first + nBeats * beat + 1;
    const isTrip = (b: number) => Math.abs(b * 3 - Math.round(b * 3)) < 1e-6 && Math.abs(b * 2 - Math.round(b * 2)) > 1e-6;
    const light: PickConfig = { npb: 1.5, div: 2, triplets: true, tripletRate: 0.02, minGapSec: 0.15 };
    const none: PickConfig = { npb: 1.5, div: 2, triplets: false, minGapSec: 0.15 };
    const a = pickNotes(onsets, bpm, first, form, end, light);
    const b = pickNotes(onsets, bpm, first, form, end, none);
    const ta = a.filter(isTrip).length;
    expect(b.filter(isTrip).length).toBe(0);
    expect(ta).toBeGreaterThan(0);
    // 조금만: 친 타일의 약 2% (첫 셋잇단 허용 몫 포함 넉넉히 4%)
    expect(ta / a.length).toBeLessThan(0.04);
    // 셋잇단 자리는 모두 2/3박 간격 묶음(정박·2/3·4/3)
    for (const x of a.filter(isTrip)) {
      const h = Math.floor(x / 2) * 2;
      expect(a.some((y) => Math.abs(y - h) < 1e-6)).toBe(true);
    }
  });

  it('초당 타일 목표(tps)에 맞춰 고른다', () => {
    const s = song(32);
    const dur = s.end - 1 - s.first;
    for (const tps of [2, 4, 7]) {
      const cfg: PickConfig = { npb: 1, tps, div: 4, triplets: false, minGapSec: 0.06 };
      const r = pickNotes(s.onsets, s.bpm, s.first, s.form, s.end, cfg).length / dur;
      expect(r).toBeGreaterThan(tps * 0.75);
      expect(r).toBeLessThan(tps * 1.25);
    }
  });
});
