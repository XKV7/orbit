import { describe, expect, it } from 'vitest';
import { planRecording, quantizeRecord } from '../src/core/autochart';
import { TILE_LEN, degToRad } from '../src/core/math';

const positions = (start: { x: number; y: number }, angles: number[]) => {
  const out = [start];
  for (const a of angles) {
    const p = out[out.length - 1];
    out.push({ x: p.x + TILE_LEN * Math.cos(degToRad(a)), y: p.y + TILE_LEN * Math.sin(degToRad(a)) });
  }
  return out.slice(1);
};

describe('recording (smart)', () => {
  it('snaps shaky presses to the beat grid', () => {
    const beats = [1.04, 1.97, 2.52, 3.03, 3.98, 4.02, 5.1];
    expect(quantizeRecord(beats)).toEqual([1, 1, 0.5, 0.5, 1, 0, 1]); // 3.98·4.02 = 함께 누름 → 동타
  });

  it('straightens fast sections with a speed change instead of a tight spiral', () => {
    const gaps = [...new Array(8).fill(1), ...new Array(48).fill(0.25), ...new Array(8).fill(1)];
    const p = planRecording(gaps, { bpm: 120, dir: 'CW', heading: 0, existing: [{ x: 0, y: 0 }] });
    expect(p.overlaps).toBe(0);
    const speeds = p.actions.filter((a) => a.type === 'SetSpeed');
    expect(speeds.length).toBeGreaterThan(0);
    expect(speeds.length).toBeLessThanOrEqual(4);
    // 빠른 구간에서 45° 꺾임만 이어지지 않는다
    const turns45 = p.angles.filter((a, i) => i > 0 && Math.abs(((a - p.angles[i - 1] + 540) % 360) - 180) === 135).length;
    expect(turns45).toBeLessThan(10);
  });

  it('never runs over tiles that already exist', () => {
    // 이미 있는 길: 왼쪽으로 20칸 갔다가 돌아와 출발 타일 바로 위쪽에 놓인 길
    const existing: { x: number; y: number }[] = [];
    for (let i = 0; i <= 20; i++) existing.push({ x: -i * TILE_LEN, y: TILE_LEN * 2 });
    for (let i = 20; i >= 0; i--) existing.push({ x: -i * TILE_LEN, y: 0 });
    const gaps = new Array(60).fill(0.5); // 90° 꺾임만 — 그냥 두면 제자리에서 맴돌며 겹친다
    const p = planRecording(gaps, { bpm: 120, dir: 'CW', heading: 0, existing });
    expect(p.overlaps).toBe(0);
    const pts = positions(existing[existing.length - 1], p.angles);
    for (const q of pts) for (const e of existing.slice(0, -2)) expect(Math.hypot(q.x - e.x, q.y - e.y)).toBeGreaterThanOrEqual(TILE_LEN * 0.6);
  });

  it('restores the base speed after a sped-up ending', () => {
    const gaps = [1, 1, 1, 1, ...new Array(24).fill(0.25)];
    const p = planRecording(gaps, { bpm: 120, dir: 'CW', heading: 0, existing: [{ x: 0, y: 0 }] });
    const last = p.actions.filter((a) => a.type === 'SetSpeed').pop();
    expect(last && last.type === 'SetSpeed' && last.floor === gaps.length && last.bpm).toBe(120);
  });
});

describe('recordShift', () => {
  it('removes a constant late offset before snapping', () => {
    const clean = [1, 2, 2.5, 3, 3.25, 3.5, 3.75, 4, 5, 6];
    const late = clean.map((b) => b + 0.09 + (Math.sin(b * 7) * 0.02));
    expect(quantizeRecord(late)).toEqual([1, 1, 0.5, 0.5, 0.25, 0.25, 0.25, 0.25, 1, 1]);
  });
});

describe('recording multi-hits and rests', () => {
  it('turns near-simultaneous presses into a short spike tile (two keys at once, like original maps)', () => {
    const gaps = quantizeRecord([1, 2, 2.03, 3, 4, 4.02, 4.04, 5], 0.1, 0.1);
    expect(gaps).toEqual([1, 1, 0, 1, 1, 0, 0, 1]);
    const p = planRecording(gaps, { bpm: 120, dir: 'CW', heading: 0, existing: [{ x: 0, y: 0 }] });
    expect(p.actions.some((a) => a.type === 'Midspin')).toBe(false);
    // 동타 자리(2·5·6)는 거의 되돌아가는 짧은 회전 (가시) — 들어온 방향에서 5°~30°만 덜 돈다
    const rel = (k: number) => {
      const prev = k === 0 ? 0 : p.angles[k - 1];
      return ((((prev + 180 - p.angles[k]) % 360) + 360) % 360);
    };
    for (const k of [2, 5, 6]) {
      const t = rel(k);
      expect(Math.min(t, 360 - t)).toBeLessThanOrEqual(30 + 1e-6);
    }
  });

  it('uses a slower section instead of pauses for long rests', () => {
    const gaps = [1, 1, 1, 1, 3, 4, 3, 4, 1, 1, 1, 1];
    const p = planRecording(gaps, { bpm: 120, dir: 'CW', heading: 0, existing: [{ x: 0, y: 0 }] });
    expect(p.actions.filter((a) => a.type === 'Pause').length).toBe(0);
    expect(p.actions.some((a) => a.type === 'SetSpeed' && (a.bpm ?? 120) < 120)).toBe(true);
    expect(p.overlaps).toBe(0);
  });
});

describe('recording: chosen events only', () => {
  const o = { bpm: 120, dir: 'CW' as const, heading: 0, existing: [{ x: 0, y: 0 }] };
  // 촘촘한 박(¼) + 동타 + 긴 쉼(4박) + 지그재그 길이 섞인 녹화
  const gaps = [1, 0.25, 0.25, 0.25, 0.25, 0, 1, 4, 1, 0.5, 0.5, 1, 0, 1, 0.25, 0.25, 0.25, 0.25, 1, 1, 1, 1];
  const types = (p: ReturnType<typeof planRecording>) => new Set(p.actions.map((a) => a.type));
  it('uses everything by default', () => {
    const t = types(planRecording(gaps, o));
    expect(t.has('SetSpeed')).toBe(true);
    // 동타는 미드스핀 이벤트 대신 짧은 가시 타일
    expect(t.has('Midspin')).toBe(false);
  });
  it('leaves out each event that is switched off', () => {
    const allOn = { speed: true, twirl: true, pause: true, midspin: true };
    for (const k of ['speed', 'twirl', 'midspin'] as const) {
      const p = planRecording(gaps, { ...o, allow: { ...allOn, [k]: false } });
      const name = { speed: 'SetSpeed', twirl: 'Twirl', midspin: 'Midspin' }[k];
      expect(types(p).has(name as 'SetSpeed')).toBe(false);
    }
    // 동타를 빼면 함께 누른 키는 한 타일로
    expect(planRecording(gaps, { ...o, allow: { ...allOn, midspin: false } }).angles.length).toBe(gaps.length - 2);
  });
  it('slows down instead of pausing when pause is off, and pauses only if speed is off too', () => {
    const allOn = { speed: true, twirl: true, pause: true, midspin: true };
    const noPause = planRecording(gaps, { ...o, allow: { ...allOn, pause: false } });
    expect(types(noPause).has('Pause')).toBe(false);
    const neither = planRecording(gaps, { ...o, allow: { ...allOn, pause: false, speed: false } });
    expect(types(neither).has('SetSpeed')).toBe(false);
    expect(types(neither).has('Pause')).toBe(true);
  });
});
