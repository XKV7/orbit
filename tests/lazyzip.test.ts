import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { readZip } from '../src/levels/lazyzip';

describe('zip 조각 읽기 (readZip)', () => {
  const big = new Uint8Array(300_000).map((_, i) => (i * 7919) % 251);
  const text = strToU8('{"hello":"세계"}'.repeat(500));
  const z = zipSync({
    'lv/level.orbit.json': [text, { level: 6 }],
    'lv/그림.png': [new Uint8Array([1, 2, 3, 4]), { level: 0 }],
    'lv/bg_stored.mp4': [big, { level: 0 }],
    'lv/bg_deflated.mp4': [big, { level: 9 }],
    'lv/empty/': new Uint8Array(0),
  });
  const blob = new Blob([z as Uint8Array<ArrayBuffer>]);

  it('통째로 읽지 않고 항목마다 풀어 같은 내용을 낸다', async () => {
    const r = await readZip(blob);
    expect([...r.files.keys()].sort()).toEqual(['lv/bg_deflated.mp4', 'lv/bg_stored.mp4', 'lv/level.orbit.json', 'lv/그림.png']);
    expect(r.files.get('lv/level.orbit.json')).toEqual(text);
    expect(r.files.get('lv/bg_deflated.mp4')).toEqual(big);
    expect(r.files.get('lv/그림.png')).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('큰 동영상은 Blob으로 (압축 안 한 것은 조각, 압축한 것은 풀어서)', async () => {
    const r = await readZip(blob, (n, size) => n.endsWith('.mp4') && size > 100_000, () => 'video/mp4');
    expect(r.files.has('lv/bg_stored.mp4')).toBe(false);
    expect(r.blobs.get('lv/bg_stored.mp4')!.type).toBe('video/mp4');
    expect(new Uint8Array(await r.blobs.get('lv/bg_stored.mp4')!.arrayBuffer())).toEqual(big);
    expect(new Uint8Array(await r.blobs.get('lv/bg_deflated.mp4')!.arrayBuffer())).toEqual(big);
    expect(r.files.get('lv/level.orbit.json')).toEqual(text);
  });

  it('zip이 아니면 오류', async () => {
    await expect(readZip(new Blob([new Uint8Array(100)]))).rejects.toThrow();
  });
});

describe('zip 안의 zip·진행 표시', () => {
  it('바깥에 레벨이 없으면 안의 zip을 열고, 진행을 알린다', async () => {
    const { filesFromList, packageFromFiles } = await import('../src/levels/package');
    const { serializeLevel, emptyLevel } = await import('../src/core/level');
    const inner = zipSync({ 'map/level.orbit.json': strToU8(serializeLevel(emptyLevel())), 'map/a.png': new Uint8Array([9, 9]) });
    const many: Record<string, Uint8Array> = {};
    for (let i = 0; i < 300; i++) many[`junk/${i}.txt`] = strToU8(`파일 ${i}`);
    const outer = zipSync({ 'inner.zip': [inner, { level: 0 }], ...many });
    const msgs: string[] = [];
    const files = await filesFromList([new File([outer as Uint8Array<ArrayBuffer>], 'outer.zip')], (m) => msgs.push(m));
    expect(files.has('map/level.orbit.json')).toBe(true);
    expect(files.get('junk/299.txt')).toEqual(strToU8('파일 299'));
    expect(msgs.some((m) => m.includes('outer.zip') && /MB/.test(m))).toBe(true);
    expect(msgs.some((m) => m.includes('inner.zip'))).toBe(true);
    expect(packageFromFiles(files).level.path.length).toBeGreaterThan(0);
  });
});

describe('한 번에 순서대로 읽기', () => {
  it('뒤쪽 조각을 읽지 않고(slice 없이) 스트림 한 번으로 푼다 — 큰 동영상은 Blob', async () => {
    const big = new Uint8Array(200_000).map((_, i) => (i * 31) % 253);
    const z = zipSync({ 'a/level.orbit.json': strToU8('{"x":1}'), 'a/bg.mp4': [big, { level: 1 }], 'a/s.ogg': [big, { level: 0 }] });
    const real = new Blob([z as Uint8Array<ArrayBuffer>]);
    // slice를 쓰면 실패하는 Blob (안드로이드에서 뒤쪽 조각 읽기가 멈춘 상황 흉내)
    const noSlice = { size: real.size, type: '', stream: () => real.stream(), slice: () => { throw new Error('slice 금지'); }, arrayBuffer: () => { throw new Error('통째로 읽기 금지'); } } as unknown as Blob;
    const prog: number[] = [];
    const r = await readZip(noSlice, (n) => n.endsWith('.mp4'), () => 'video/mp4', (d) => prog.push(d));
    expect(r.files.get('a/level.orbit.json')).toEqual(strToU8('{"x":1}'));
    expect(r.files.get('a/s.ogg')).toEqual(big);
    expect(new Uint8Array(await r.blobs.get('a/bg.mp4')!.arrayBuffer())).toEqual(big);
    expect(prog[prog.length - 1]).toBe(real.size);
  });
});
