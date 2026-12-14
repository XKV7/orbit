import { Inflate, inflateSync, unzipSync } from 'fflate';

/**
 * zip을 통째로 메모리에 읽지 않고 파일(Blob)에서 필요한 조각만 잘라 읽어 푼다.
 *
 * 예전에는 zip 전체를 ArrayBuffer로 읽은 뒤(493MB) fflate가 안의 파일을 전부 다시 풀어(또 수백 MB)
 * 태블릿에서 탭 메모리가 넘쳤다 — 크롬은 이때 읽기를 NotReadableError로 실패시켜 '권한을 잃었다'는 안내가 떴다.
 * 이제 중앙 디렉터리만 읽고 파일마다 그 부분만 잘라 풀며, 큰 동영상(`keepAsBlob`)은 바이트로 들고 있지 않고
 * Blob으로 둔다(압축 안 한 항목은 원본 파일의 조각 그대로 — 메모리 0, 압축한 항목은 조금씩 풀어 Blob으로 이어 붙임).
 */
export interface ZipContents {
  files: Map<string, Uint8Array>;
  /** 바이트 대신 Blob으로 둔 큰 항목 (배경 동영상 등) */
  blobs: Map<string, Blob>;
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 2 ** 32;

async function bytesOf(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

/** fflate와 같은 이름 읽기: UTF-8 표시(비트 11)가 있으면 UTF-8, 없으면 latin1 (깨진 이름은 zipNameCandidates가 되살린다) */
function decodeName(b: Uint8Array, utf8: boolean): string {
  if (utf8) return new TextDecoder().decode(b);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}

interface Entry {
  name: string;
  method: number;
  comp: number;
  size: number;
  offset: number;
}

async function readDirectory(blob: Blob): Promise<Entry[]> {
  const len = blob.size;
  const tailStart = Math.max(0, len - 65557);
  const tail = await bytesOf(blob, tailStart, len);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--)
    if (u32(tail, i) === 0x06054b50) {
      e = i;
      break;
    }
  if (e < 0) throw new Error('zip 끝 표시를 찾지 못함');
  let count = u16(tail, e + 10);
  let cdSize = u32(tail, e + 12);
  let cdOff = u32(tail, e + 16);
  // zip64
  if (cdOff === 0xffffffff || cdSize === 0xffffffff || count === 0xffff) {
    const loc = e - 20;
    if (loc < 0 || u32(tail, loc) !== 0x07064b50) throw new Error('zip64 위치 표시 없음');
    const z64 = u64(tail, loc + 8);
    const rec = await bytesOf(blob, z64, z64 + 56);
    if (u32(rec, 0) !== 0x06064b50) throw new Error('zip64 끝 표시 없음');
    count = u64(rec, 32);
    cdSize = u64(rec, 40);
    cdOff = u64(rec, 48);
  }
  const cd = await bytesOf(blob, cdOff, cdOff + cdSize);
  const out: Entry[] = [];
  let p = 0;
  for (let k = 0; k < count && p + 46 <= cd.length; k++) {
    if (u32(cd, p) !== 0x02014b50) throw new Error('zip 목록이 깨짐');
    const flags = u16(cd, p + 8);
    const method = u16(cd, p + 10);
    let comp = u32(cd, p + 20);
    let size = u32(cd, p + 24);
    const nl = u16(cd, p + 28);
    const xl = u16(cd, p + 30);
    const cl = u16(cd, p + 32);
    let offset = u32(cd, p + 42);
    const name = decodeName(cd.subarray(p + 46, p + 46 + nl), (flags & 0x800) !== 0);
    // zip64 추가 정보: 0xffffffff인 칸만 순서대로 들어 있다
    let x = p + 46 + nl;
    const xe = x + xl;
    while (x + 4 <= xe) {
      const id = u16(cd, x);
      const sz = u16(cd, x + 2);
      if (id === 1) {
        let q = x + 4;
        if (size === 0xffffffff) (size = u64(cd, q)), (q += 8);
        if (comp === 0xffffffff) (comp = u64(cd, q)), (q += 8);
        if (offset === 0xffffffff) offset = u64(cd, q);
      }
      x += 4 + sz;
    }
    out.push({ name, method, comp, size, offset });
    p += 46 + nl + xl + cl;
  }
  return out;
}

/** 압축된 큰 항목을 조금씩 풀어 Blob으로 (풀린 바이트를 한꺼번에 들고 있지 않게 32MB마다 Blob으로 넘긴다) */
async function inflateToBlob(blob: Blob, start: number, comp: number, type: string): Promise<Blob> {
  const CHUNK = 4 * 1048576;
  let acc: Blob = new Blob([], { type });
  let parts: Uint8Array[] = [];
  let partBytes = 0;
  const flush = () => {
    if (!parts.length) return;
    acc = new Blob([acc, ...(parts as Uint8Array<ArrayBuffer>[])], { type });
    parts = [];
    partBytes = 0;
  };
  const inf = new Inflate((chunk) => {
    parts.push(chunk);
    partBytes += chunk.length;
    if (partBytes >= 32 * 1048576) flush();
  });
  for (let o = 0; o < comp; o += CHUNK) {
    const end = Math.min(comp, o + CHUNK);
    inf.push(await bytesOf(blob, start + o, start + end), end >= comp);
  }
  flush();
  return acc;
}

/**
 * zip(Blob/File) → 파일들. keepAsBlob(이름, 크기)가 참인 항목은 Blob으로.
 * 형식을 못 읽으면(이상한 zip) 예전처럼 통째로 읽어 fflate로 푼다.
 */
export async function readZip(blob: Blob, keepAsBlob: (name: string, size: number) => boolean = () => false, mimeOf: (name: string) => string = () => ''): Promise<ZipContents> {
  let entries: Entry[];
  try {
    entries = await readDirectory(blob);
  } catch {
    const all = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    return { files: new Map(Object.entries(all)), blobs: new Map() };
  }
  const files = new Map<string, Uint8Array>();
  const blobs = new Map<string, Blob>();
  for (const en of entries) {
    if (en.name.endsWith('/')) continue;
    const lh = await bytesOf(blob, en.offset, en.offset + 30);
    if (u32(lh, 0) !== 0x04034b50) throw new Error(`zip 항목 머리말이 깨짐: ${en.name}`);
    const start = en.offset + 30 + u16(lh, 26) + u16(lh, 28);
    if (en.method !== 0 && en.method !== 8) throw new Error(`지원하지 않는 압축 방식(${en.method}): ${en.name}`);
    if (keepAsBlob(en.name, en.size)) {
      const type = mimeOf(en.name);
      blobs.set(en.name, en.method === 0 ? blob.slice(start, start + en.comp, type) : await inflateToBlob(blob, start, en.comp, type));
      continue;
    }
    const raw = await bytesOf(blob, start, start + en.comp);
    files.set(en.name, en.method === 0 ? raw : inflateSync(raw, { out: new Uint8Array(en.size) }));
  }
  return { files, blobs };
}
