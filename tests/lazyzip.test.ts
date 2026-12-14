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
