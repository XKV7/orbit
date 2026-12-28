import { describe, expect, it } from 'vitest';
import { compileChart, condKey, orbiterAngle } from '../src/core/chart';
import { validateLevel } from '../src/core/level';
import { VisualTimeline } from '../src/core/timeline';
import { convertAdofai } from '../src/levels/adofai';

function level(obj: Record<string, unknown>) {
  const text = JSON.stringify({ ...obj, settings: { bpm: 100, offset: 500, songFilename: 'song.ogg', ...((obj.settings as object) ?? {}) } });
  const r = convertAdofai(text);
  const v = validateLevel(r.level);
  expect(v.ok, v.ok ? '' : v.errors.join('\n')).toBe(true);
  return r;
}

describe('원작 이벤트: 홀드·자동 진행·공전 곡선·조건 연출', () => {
  it('Hold 추가 바퀴 0 → 다음 타일까지 누르는 홀드 (박은 그대로)', () => {
    const r = level({ angleData: [0, 0, 0, 0], actions: [{ floor: 1, eventType: 'Hold', duration: 0 }] });
    expect(r.level.actions).toContainEqual({ floor: 1, type: 'Hold', beats: 0, toNext: true, length: 0.6 });
    expect(r.warnings.join(' ')).not.toContain('Hold');
    const ch = compileChart(r.level);
    expect(ch.tiles[1].holdToNext).toBe(true);
    expect(ch.tiles[1].beats).toBe(1);
    expect(ch.tiles[2].holdToNext).toBe(false);
  });

  it('AutoPlayTiles → 그 타일부터 자동 진행, 끄면 다시 직접', () => {
    const r = level({
      angleData: [0, 0, 0, 0, 0],
      actions: [
        { floor: 1, eventType: 'AutoPlayTiles', enabled: true },
        { floor: 3, eventType: 'AutoPlayTiles', enabled: false },
      ],
    });
    const ch = compileChart(r.level);
    expect(ch.tiles.map((t) => t.auto)).toEqual([false, true, true, false, false, false]);
    expect(r.warnings.join(' ')).not.toContain('AutoPlayTiles');
  });

  it('SetPlanetRotation → 공전 곡선 (도착 시각·각도는 그대로, 중간만 곡선)', () => {
    const r = level({ angleData: [0, 0, 0], actions: [{ floor: 1, eventType: 'SetPlanetRotation', ease: 'InSine', easeParts: 2, easePartBehavior: 'Mirror' }] });
    expect(r.level.actions).toContainEqual({ floor: 1, type: 'PlanetEase', ease: 'inSine', parts: 2, mirror: true });
    const ch = compileChart(r.level);
    const t = ch.tiles[1];
    expect(t.orbitEase).toEqual({ ease: 'inSine', parts: 2, mirror: true });
    const lin = (p: number) => t.start + (t.dir === 'CW' ? -1 : 1) * t.sweep * p;
    const at = (p: number) => orbiterAngle(t, t.time + t.duration * p);
    expect(at(0)).toBeCloseTo(lin(0));
    expect(at(0.5)).toBeCloseTo(lin(0.5));
    expect(at(1)).toBeCloseTo(lin(1));
    // 첫 조각 inSine: 처음엔 느리다
    expect(Math.abs(at(0.1) - t.start)).toBeLessThan(Math.abs(lin(0.1) - t.start));
    // 거울 조각: 둘째 조각은 처음에 빠르다
    expect(Math.abs(at(0.6) - t.start)).toBeGreaterThan(Math.abs(lin(0.6) - t.start));
    expect(ch.tiles[0].orbitEase).toBeNull();
  });

  it('미드스핀 타일의 홀드도 불러온다 (100% Judgement 81번 타일)', () => {
    const r = level({ angleData: [0, 0, 999, 180, 180], actions: [{ floor: 2, eventType: 'Hold', duration: 0 }] });
    expect(r.level.actions).toContainEqual(expect.objectContaining({ floor: 2, type: 'Hold', toNext: true }));
    expect(r.level.actions).toContainEqual({ floor: 2, type: 'Midspin' });
    expect(compileChart(r.level).tiles.length).toBe(6);
  });

  it('SetHoldSound는 경고 없이 넘긴다', () => {
    const r = level({ angleData: [0, 0, 0], actions: [{ floor: 1, eventType: 'SetHoldSound', holdStartSound: 'Fuse' }] });
    expect(r.warnings.join(' ')).not.toContain('SetHoldSound');
  });

  it('SetConditionalEvents: 다른 타일에 같은 태그가 있어도 그 타일의 조건만 부른다', () => {
    const r = level({
      angleData: [0, 0, 0, 0, 0],
      actions: [
        { floor: 1, eventType: 'SetConditionalEvents', perfectTag: 'rj' },
        { floor: 1, eventType: 'ScalePlanets', scale: 0, duration: 0, eventTag: 'rj' },
        { floor: 3, eventType: 'SetConditionalEvents', perfectTag: 'rj' },
        { floor: 3, eventType: 'ScalePlanets', scale: 250, duration: 0, eventTag: 'rj' },
      ],
    });
    const ch = compileChart(r.level);
    const tl = new VisualTimeline(ch);
    tl.trigger(1, 'rj', ch.times[2]);
    tl.update(ch.times[2] + 0.01);
    expect(tl.planetSize).toBe(0);
  });

  it('KeyLimiter → 키 개수 제한 (넘으면 무시·실패·연출)', () => {
    const r = level({
      angleData: [0, 0, 0, 0],
      actions: [
        { floor: 1, eventType: 'KeyLimiter', enabled: true, limit: 16, exceedBehaviour: 'Ignore', targetTag: '', runEventBehaviour: 'Once' },
        { floor: 2, eventType: 'KeyLimiter', enabled: true, limit: 2, exceedBehaviour: 'Kill', targetTag: '' },
        { floor: 3, eventType: 'KeyLimiter', enabled: false, limit: 2, exceedBehaviour: 'Ignore' },
      ],
    });
    const kl = r.level.actions.filter((a) => a.type === 'KeyLimit');
    expect(kl).toEqual([
      { floor: 1, type: 'KeyLimit', limit: 16, exceed: 'ignore', once: true },
      { floor: 2, type: 'KeyLimit', limit: 2, exceed: 'fail' },
      { floor: 3, type: 'KeyLimit', limit: 0, exceed: 'ignore' },
    ]);
    expect(r.warnings.join(' ')).not.toContain('KeyLimiter');
  });

  it('SetObject trackStyle → 타일 오브젝트 스타일 바꾸기', () => {
    const r = level({
      angleData: [0, 0, 0],
      decorations: [{ floor: 0, eventType: 'AddObject', objectType: 'Floor', tag: 'row', trackStyle: 'Standard' }],
      actions: [{ floor: 1, eventType: 'SetObject', tag: 'row', trackStyle: 'Neon', duration: 0 }],
    });
    const ch = compileChart(r.level);
    const tl = new VisualTimeline(ch);
    tl.update(ch.times[0]);
    expect(tl.decos[0].tileStyle).toBe('standard');
    tl.update(ch.times[2]);
    expect(tl.decos[0].tileStyle).toBe('neon');
  });

  it('SetConditionalEvents: 같은 타일의 태그 이벤트는 제자리에서 실행하지 않고 판정이 부를 때만', () => {
    const r = level({
      angleData: [0, 0, 0, 0],
      decorations: [{ floor: 0, eventType: 'AddDecoration', decorationImage: 'panel.png', tag: 'panel', opacity: 0 }],
      actions: [
        { floor: 1, eventType: 'SetConditionalEvents', perfectTag: 'NONE', lossTag: 'dead', hitTag: 'NONE' },
        { floor: 1, eventType: 'MoveDecorations', tag: 'panel', opacity: 100, duration: 0, eventTag: 'dead' },
        { floor: 1, eventType: 'Flash', duration: 1, eventTag: 'other' },
      ],
    });
    expect(r.level.actions).toContainEqual({ floor: 1, type: 'Conditional', on: { loss: 'dead' } });
    const mv = r.level.actions.find((a) => a.type === 'MoveDecorations');
    expect(mv?.cond).toBe('dead');
    const fl = r.level.actions.find((a) => a.type === 'Flash');
    expect(fl?.cond).toBeUndefined();
    expect(r.warnings.join(' ')).not.toContain('SetConditionalEvents');
    const ch = compileChart(r.level);
    expect(ch.visual.some((v) => v.action.type === 'MoveDecorations')).toBe(false);
    expect(ch.cond.get(condKey(1, 'dead'))?.length).toBe(1);
    expect(ch.tiles[1].conds).toEqual({ loss: 'dead' });
    // 실행: 부르기 전에는 숨은 채, 부르면 나타난다
    const tl = new VisualTimeline(ch);
    tl.update(ch.times[3]);
    expect(tl.decos[0].opacity).toBe(0);
    tl.trigger(1, 'dead', ch.times[3]);
    tl.update(ch.times[3] + 0.01);
    expect(tl.decos[0].opacity).toBe(1);
  });

  it("그림 이름이 아닌 구분용 이름('============= ACT 0')은 그림 없는 것으로", () => {
    const r = level({
      angleData: [0, 0, 0],
      decorations: [
        { floor: 0, eventType: 'AddDecoration', decorationImage: '============= ACT 0', tag: 'a' },
        { floor: 0, eventType: 'AddDecoration', decorationImage: 'real.png', tag: 'b' },
      ],
    });
    expect((r.level.decorations ?? []).map((d) => d.image)).toEqual(['real.png']);
  });

  it('AddObject 타일: 색 알파로 숨긴 오브젝트는 투명', () => {
    const r = level({ angleData: [0, 0, 0], decorations: [{ floor: 0, eventType: 'AddObject', objectType: 'Floor', trackColor: 'debb7b00', tag: 'o' }] });
    expect(r.level.decorations?.[0].opacity).toBe(0);
  });

  it('AddObject: 타일 번호 없으면 0번, 트랙 스타일·미드스핀 모양, MoveDecorations pivotOffset', () => {
    const r = level({
      angleData: [0, 0, 0],
      decorations: [
        { eventType: 'AddObject', objectType: 'Floor', trackType: 'Midspin', trackStyle: 'Minimal', trackColor: 'ffffffff', trackOpacity: 50, tag: 'rock', pivotOffset: [9, 0] },
        { floor: 1, eventType: 'AddObject', objectType: 'Floor', trackStyle: 'Neon', tag: 'n' },
      ],
      actions: [{ floor: 1, eventType: 'MoveDecorations', tag: 'rock', pivotOffset: [-2, null], duration: 1 }],
    });
    const [rock, neon] = r.level.decorations ?? [];
    expect(rock).toMatchObject({ floor: 0, tileStyle: 'minimal', midspin: true, opacity: 0.5, pivot: [900, 0] });
    expect(neon).toMatchObject({ floor: 1, tileStyle: 'neon' });
    const mv = r.level.actions.find((a) => a.type === 'MoveDecorations');
    expect(mv && 'pivot' in mv ? mv.pivot : null).toEqual([-200, null]);
    const ch = compileChart(r.level);
    const tl = new VisualTimeline(ch);
    tl.update(ch.times[3] + 5);
    expect(tl.decos[0].pvx).toBe(-200);
    expect(tl.decos[0].pvy).toBe(0);
  });

  it('AddObject: 행성 기준(RedPlanet/BluePlanet), 꺾임 각도·아이콘, SetObject로 바꾸기', () => {
    const r = level({
      angleData: [0, 0, 0],
      decorations: [
        { floor: 0, eventType: 'AddObject', objectType: 'Planet', relativeTo: 'RedPlanet', tag: 'p0' },
        { floor: 0, eventType: 'AddObject', objectType: 'Planet', relativeTo: 'BluePlanet', tag: 'p1' },
        { floor: 1, eventType: 'AddObject', objectType: 'Floor', trackAngle: 30, trackIcon: 'DoubleRabbit', relativeTo: 'Tile', tag: 'f' },
      ],
      actions: [{ floor: 1, eventType: 'SetObject', tag: 'f', trackAngle: 150, trackIcon: 'Snail', duration: 0 }],
    });
    const [p0, p1, f] = r.level.decorations ?? [];
    expect(p0.relativeTo).toBe('red');
    expect(p1.relativeTo).toBe('blue');
    expect(f).toMatchObject({ tileAngle: 30, tileIcon: 'speedUp2' });
    expect(f.rotation).toBeUndefined();
    expect(r.level.actions).toContainEqual(expect.objectContaining({ type: 'MoveDecorations', tag: 'f', tileAngle: 150, tileIcon: 'speedDown' }));
    const ch = compileChart(r.level);
    const tl = new VisualTimeline(ch);
    tl.update(ch.times[2]);
    expect(tl.decos[2].tileAngle).toBe(150);
    expect(tl.decos[2].tileIcon).toBe('speedDown');
  });

  it('MoveDecorations 빈 축은 다른 이동을 끊지 않는다 (Sonder 꼭짓점: x 이동 중 y 이동이 겹침)', () => {
    const r = level({
      angleData: [0, 0, 0, 0, 0, 0],
      decorations: [{ floor: 0, eventType: 'AddDecoration', decorationImage: 'c.png', tag: 'x2 y0 c', position: [0, 0], relativeTo: 'Tile' }],
      actions: [
        { floor: 1, eventType: 'MoveDecorations', tag: 'x2', positionOffset: [-1, null], duration: 2, ease: 'Linear' },
        { floor: 2, eventType: 'MoveDecorations', tag: 'y0', positionOffset: [null, 1], duration: 2, ease: 'Linear' },
      ],
    });
    const ch = compileChart(r.level);
    const tl = new VisualTimeline(ch);
    // 1번 타일 이동이 반쯤(1박) 지난 때 = 2번 타일 시각: y 이동이 막 시작
    const beat = 60 / 100;
    tl.update(ch.times[1] + 1.5 * beat);
    const d = tl.decos[0];
    // x는 계속 진행 중 (예전엔 y 이동이 시작 값으로 되써 넣어 x가 멈췄다)
    expect(d.ox).toBeCloseTo(-75, 0);
    expect(d.oy).toBeCloseTo(25, 0);
    tl.update(ch.times[1] + 10 * beat);
    expect(tl.decos[0].ox).toBeCloseTo(-100, 5);
    expect(tl.decos[0].oy).toBeCloseTo(100, 5);
  });

  it('음수 카메라 줌 = 화면 뒤집기 (절댓값 배율, 부호 유지)', () => {
    const r = level({
      angleData: [0, 0, 0],
      actions: [
        { floor: 1, eventType: 'MoveCamera', duration: 0, zoom: -300 },
        { floor: 2, eventType: 'MoveCamera', duration: 0, zoom: 200 },
      ],
    });
    const cams = r.level.actions.filter((a) => a.type === 'Camera').map((a) => (a.type === 'Camera' ? a.zoom : null));
    expect(cams[0]).toBeCloseTo(-1 / 3, 5); // 예전: 1로 잘라 100배 → 상한 20
    expect(cams[1]).toBeCloseTo(0.5, 5);
  });
});

describe('가림막 깊이 범위 (원작 useMaskingDepth)', () => {
  it('범위가 있는 가림막은 [작은 값, 큰 값]으로, 범위 없는 가림막은 그대로', () => {
    const lv = {
      angleData: [0, 0, 0],
      settings: { bpm: 120 },
      actions: [],
      decorations: [
        { eventType: 'AddDecoration', tag: 'm1', decorationImage: 'a.png', maskingType: 'Mask', useMaskingDepth: true, maskingFrontDepth: 80, maskingBackDepth: 0 },
        { eventType: 'AddDecoration', tag: 'm2', decorationImage: 'a.png', maskingType: 'Mask', useMaskingDepth: false, maskingFrontDepth: -1, maskingBackDepth: -1 },
        { eventType: 'AddDecoration', tag: 'logo', decorationImage: 'b.png', maskingType: 'VisibleInsideMask', depth: -72 },
      ],
    };
    const r = convertAdofai(JSON.stringify(lv));
    const ds = (r.level.decorations ?? []) as { tags?: string[]; tag?: string; mask?: string; maskRange?: [number, number] }[];
    const by = (t: string) => ds.find((d) => (d.tags ?? [d.tag]).includes(t))!;
    expect(by('m1').maskRange).toEqual([0, 80]);
    expect(by('m2').maskRange).toBeUndefined();
    expect(by('logo').mask).toBe('inside');
  });
});

describe('MoveCamera 위치 두 칸 다 빈칸', () => {
  it('기준을 적었어도 위치·진행 중 이동을 되돌리지 않는다 (Skyscape)', async () => {
    const { convertAdofai } = await import('../src/levels/adofai');
    const { compileChart } = await import('../src/core/chart');
    const { VisualTimeline } = await import('../src/core/timeline');
    const lv = {
      angleData: Array(40).fill(0),
      settings: { bpm: 120, relativeTo: 'Player', zoom: 100 },
      actions: [
        { floor: 2, eventType: 'MoveCamera', duration: 0, relativeTo: 'Tile', position: [0, 0] },
        { floor: 2, eventType: 'MoveCamera', duration: 8, relativeTo: 'Tile', position: [null, 10] },
        { floor: 3, eventType: 'MoveCamera', duration: 1, relativeTo: 'Tile', position: [null, null], rotation: 5 },
      ],
      decorations: [],
    };
    const r = convertAdofai(JSON.stringify(lv));
    const ch = compileChart(r.level);
    const tl = new VisualTimeline(ch);
    tl.update(ch.tiles[2].time + 60 / 120 * 8 + 0.01);
    expect(tl.camera.oy).toBeCloseTo(1000, 0);
    expect(tl.camera.rotation).toBeCloseTo(5, 3);
  });
});

describe('장식을 타일과 같은 깊이에 (syncFloorDepth)', () => {
  const deco = (x: object) => level({ angleData: [0, 0, 0], decorations: [{ floor: 1, eventType: 'AddDecoration', decorationImage: 'a.png', relativeTo: 'Tile', depth: -1, ...x }] }).level.decorations![0];
  it('켜져 있고 타일 기준이면 그 타일 층에, 아니면 예전처럼', () => {
    expect(deco({ syncFloorDepth: true }).syncDepth).toBe(true);
    expect(deco({ syncFloorDepth: 'Enabled' }).syncDepth).toBe(true);
    expect(deco({ syncFloorDepth: false }).syncDepth).toBeUndefined();
    expect(deco({ syncFloorDepth: true, relativeTo: 'Camera' }).syncDepth).toBeUndefined();
  });
});

describe('예전 형식의 화면 고정 장식', () => {
  const deco = (x: object) => level({ angleData: [0, 0, 0], decorations: [{ floor: 1, eventType: 'AddDecoration', decorationImage: 'a.png', relativeTo: 'Tile', ...x }] }).level.decorations![0];
  const lock = (o: object) => ({ components: '\n"scrLockToCamera":{\n' + JSON.stringify(o).slice(1, -1) + '\n}\n' });
  it('scrLockToCamera의 자리·회전·크기 고정', () => {
    expect(deco(lock({ lockPos: true, lockRot: true, lockScale: true }))).toMatchObject({ relativeTo: 'camera' });
    expect(deco(lock({ lockPos: true, lockRot: true, lockScale: true })).lockScale).toBeUndefined();
    expect(deco(lock({ lockPos: true }))).toMatchObject({ relativeTo: 'camera', lockScale: true });
    expect(deco(lock({ lockPos: false, lockRot: true, lockScale: true }))).toMatchObject({ relativeTo: 'tile', lockRotation: true, lockScale: true });
    expect(deco({ components: '' }).relativeTo).toBe('tile');
  });
  it('"Enabled"·"Disabled" 글자로 적힌 값', () => {
    expect(deco({ lockScale: 'Enabled', lockRotation: 'Enabled', imageSmoothing: 'Disabled' })).toMatchObject({ lockScale: true, lockRotation: true, smooth: false });
    expect(deco({ lockScale: 'Disabled', imageSmoothing: 'Enabled' }).lockScale).toBeUndefined();
  });
});
