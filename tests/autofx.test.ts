import { describe, expect, it } from 'vitest';
import { refineTempo } from '../src/core/autochart';
import { analyzeForm } from '../src/core/songform';
import { autoEffects } from '../src/core/autofx';
import { compileChart } from '../src/core/chart';
import { validateLevel, defaultMeta, defaultSettings } from '../src/core/level';
import type { LevelData } from '../src/core/types';

const SR = 8000;

describe('자동 채보: 템포 다듬기·곡 구조·연출', () => {
  it('회귀로 BPM 소수점·첫 박을 다듬는다 (158.925 BPM, 3분 — 159로 두면 끝에서 85ms 밀림)', () => {
    const bpm = 158.925;
    const beat = 60 / bpm;
    const first = 0.37;
    const on: { t: number; s: number }[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.006;
    for (let k = 0; first + k * beat < 180; k++) {
      on.push({ t: first + k * beat + rnd(), s: 3 });
      if (k % 2) on.push({ t: first + (k + 0.5) * beat + rnd(), s: 1.2 });
    }
    const r = refineTempo(on, 159, first + 0.004);
    expect(Math.abs(r.bpm - bpm)).toBeLessThan(0.01);
    const firstErr = Math.abs(((r.first - first + beat / 2) % beat) - beat / 2);
    expect(firstErr).toBeLessThan(0.003);
  });

  it('조용한 16마디 → 큰 16마디를 드랍으로 나눈다', () => {
    const bpm = 120;
    const beat = 0.5;
    const first = 0.5;
    const bars = 48;
    const n = Math.floor((first + bars * 4 * beat + 1) * SR);
    const x = new Float32Array(n);
    const on: { t: number; s: number; band: number }[] = [];
    let seed = 3;
    const noise = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
    for (let k = 0; k < bars * 4; k++) {
      const loud = k >= 64 && k < 128; // 17~32마디가 드랍
      const amp = loud ? 0.8 : 0.12;
      const per = loud ? 4 : 1; // 드랍은 16분마다
      for (let j = 0; j < per; j++) {
        const t0 = first + (k + j / per) * beat;
        const s0 = Math.floor(t0 * SR);
        for (let i = 0; i < 0.06 * SR && s0 + i < n; i++) x[s0 + i] += amp * Math.exp(-i / (0.015 * SR)) * (Math.sin(i * 0.3) + 0.3 * noise());
        on.push({ t: t0, s: loud ? 3 : 1, band: j === 0 ? 0 : 2 });
      }
    }
    const form = analyzeForm(x, SR, bpm, first, on);
    const drop = form.sections.find((s) => s.kind === 'drop');
    expect(drop).toBeTruthy();
    expect(Math.abs(drop!.start - 64)).toBeLessThanOrEqual(4);
    expect(Math.abs(drop!.end - 128)).toBeLessThanOrEqual(8);
    expect(form.sections[0].kind).not.toBe('drop');
  });

  it('연출 이벤트는 레벨 검사를 통과하고, 드랍 첫 박에 번쩍임·카메라 펄스는 드랍 안에만', () => {
    const bpm = 120;
    const beat = 0.5;
    const first = 1;
    const level: LevelData = { version: 1, meta: defaultMeta(), settings: { ...defaultSettings(), bpm, offset: first }, path: new Array(128).fill(0), actions: [{ floor: 40, type: 'SetSpeed', bpm: 180 }] };
    const ch = compileChart(level);
    const form = {
      barPhase: 0,
      bars: [],
      kick: new Array(200).fill(1),
      sections: [
        { start: 0, end: 32, kind: 'intro' as const, energy: 0.3 },
        { start: 32, end: 48, kind: 'build' as const, energy: 0.5 },
        { start: 48, end: 80, kind: 'drop' as const, energy: 0.8 },
        { start: 80, end: 200, kind: 'outro' as const, energy: 0.2 },
      ],
    };
    const fx = autoEffects({ form, bpm, first, times: ch.times, tileBpm: ch.tiles.map((t) => t.bpm), seed: 1 });
    const lv = { ...level, actions: [...level.actions, ...fx.actions].sort((a, b) => a.floor - b.floor) };
    const v = validateLevel(JSON.parse(JSON.stringify(lv)));
    expect(v.ok).toBe(true);
    const vis = compileChart(lv).visual;
    const dropT = first + 48 * beat;
    // 드랍 첫 박(곡 시각)에 흰 번쩍임 — 타일 BPM이 바뀐 뒤라도 지연을 그 타일 BPM 박으로 적어 시각이 맞는다
    expect(vis.some((e) => e.action.type === 'Flash' && Math.abs(e.time - dropT) < 0.002 && (e.action.opacity ?? 0) >= 0.4)).toBe(true);
    // 순간 확대(길이 0) 카메라 = 펄스: 드랍 구간 안에만
    const pulses = vis.filter((e) => e.time > 0 && e.action.type === 'Camera' && e.duration === 0 && (e.action.zoom ?? 1) > 1);
    expect(pulses.length).toBeGreaterThan(5);
    expect(pulses.every((e) => e.time > dropT && e.time < first + 80 * beat)).toBe(true);
  });
});

describe('연출만 꾸미기 (decorateLevel)', () => {
  it('타일·박자 이벤트는 그대로, 연출만 더하거나 바꾼다', async () => {
    const { decorateLevel } = await import('../src/core/autochart');
    const bpm = 120;
    const beat = 0.5;
    const first = 1;
    const bars = 40;
    const n = Math.floor((first + bars * 4 * beat + 1) * SR);
    const x = new Float32Array(n);
    for (let k = 0; k < bars * 4; k++) {
      const loud = k >= 64 && k < 128;
      const per = loud ? 4 : 1;
      for (let j = 0; j < per; j++) {
        const s0 = Math.floor((first + (k + j / per) * beat) * SR);
        for (let i = 0; i < 0.05 * SR && s0 + i < n; i++) x[s0 + i] += (loud ? 0.8 : 0.15) * Math.exp(-i / (0.01 * SR)) * Math.sin(i * (j ? 1.3 : 0.2));
      }
    }
    const level: LevelData = {
      version: 1,
      meta: defaultMeta(),
      settings: { ...defaultSettings(), bpm, offset: first, trackColor: '#55aaff', bgColor: '#101020' },
      path: new Array(150).fill(0),
      actions: [
        { floor: 10, type: 'Twirl' },
        { floor: 20, type: 'SetSpeed', multiplier: 2 },
        { floor: 5, type: 'Flash', color: '#ff0000', opacity: 1 },
      ],
    };
    const add = decorateLevel(level, x, SR, { amount: 1, keepColors: true });
    expect(add.level.path).toEqual(level.path);
    expect(add.level.settings.trackColor).toBe('#55aaff');
    expect(add.level.actions.filter((a) => a.type === 'Twirl' || a.type === 'SetSpeed')).toEqual(level.actions.slice(0, 2));
    expect(add.level.actions.some((a) => a.type === 'Flash' && a.color === '#ff0000')).toBe(true);
    expect(add.added).toBeGreaterThan(10);
    expect(validateLevel(JSON.parse(JSON.stringify(add.level))).ok).toBe(true);
    // 지우고 새로: 예전 빨간 번쩍임은 없어지고 박자 이벤트는 남는다, 팔레트로 색이 바뀐다
    const rep = decorateLevel(level, x, SR, { amount: 2, replace: true, keepColors: false });
    expect(rep.removed).toBe(1);
    expect(rep.level.actions.some((a) => a.type === 'Flash' && a.color === '#ff0000')).toBe(false);
    expect(rep.level.actions.filter((a) => a.type === 'Twirl' || a.type === 'SetSpeed')).toHaveLength(2);
    // 강하게는 보통보다 카메라가 많다
    const cams = (l: LevelData) => l.actions.filter((a) => a.type === 'Camera').length;
    expect(cams(rep.level)).toBeGreaterThanOrEqual(cams(decorateLevel(level, x, SR, { amount: 0, replace: true }).level));
  });
});
