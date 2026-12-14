import { Inflate, inflateSync, unzipSync, Unzip, UnzipInflate } from 'fflate';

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

/** 조각 읽기가 이만큼 끝나지 않으면 멈춘 것으로 보고 오류 (예전엔 화면에 아무 반응 없이 기다렸다) */
// 30초로는 짧았다: 태블릿에서 실리룸 zip(493MB)은 첫 조각이 오기까지 30초 넘게 걸렸다 (멈춘 게 아니라 느림).
// 기다리는 동안 경과 시간을 보여 주고, 3분 동안 한 조각도 안 오면 그때 오류.
export const READ_STALL_MS = 180000;

export class ZipStallError extends Error {
  constructor(at: number) {
    super(`파일 읽기가 ${READ_STALL_MS / 60000}분 동안 멈췄어요 (위치 ${Math.round(at / 1048576)}MB)`);
    this.name = 'ZipStallError';
  }
}

async function bytesOf(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stall = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new ZipStallError(start)), READ_STALL_MS);
  });
  try {
    return new Uint8Array(await Promise.race([blob.slice(start, end).arrayBuffer(), stall]));
  } finally {
    clearTimeout(timer);
  }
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

/** 진행 알림: 읽은 바이트, 전체 바이트, 지금 항목 이름 */
export type ZipProgress = (done: number, total: number, name: string) => void;

/**
 * zip(Blob/File) → 파일들. keepAsBlob(이름, 크기)가 참인 항목은 Blob으로.
 * 작은 항목은 32MB 창으로 이어 읽어(항목마다 따로 읽으면 그림 수천 장 zip이 아주 느렸다) 그 안에서 잘라 쓴다.
 * 형식을 못 읽으면(이상한 zip) 예전처럼 통째로 읽어 fflate로 푼다.
 */
export async function readZipRandom(
  blob: Blob,
  keepAsBlob: (name: string, size: number) => boolean = () => false,
  mimeOf: (name: string) => string = () => '',
  onProgress?: ZipProgress,
): Promise<ZipContents> {
  let entries: Entry[];
  try {
    entries = await readDirectory(blob);
  } catch (e) {
    if (e instanceof ZipStallError || (e as { name?: string }).name === 'NotReadableError') throw e;
    const all = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    return { files: new Map(Object.entries(all)), blobs: new Map() };
  }
  const files = new Map<string, Uint8Array>();
  const blobs = new Map<string, Blob>();
  const WIN = 32 * 1048576;
  let winStart = 0;
  let win: Uint8Array = new Uint8Array(0);
  /** [a, b) 바이트: 창 안이면 잘라 쓰고, 아니면 a부터 창을 새로 읽는다 (창보다 큰 항목은 그것만 읽음) */
  const range = async (a: number, b: number): Promise<Uint8Array> => {
    if (a >= winStart && b <= winStart + win.length) return win.subarray(a - winStart, b - winStart);
    if (b - a > WIN) return bytesOf(blob, a, b);
    winStart = a;
    win = await bytesOf(blob, a, Math.min(blob.size, a + WIN));
    return win.subarray(0, b - a);
  };
  const list = entries.filter((en) => !en.name.endsWith('/')).sort((x, y) => x.offset - y.offset);
  let k = 0;
  let lastTick = 0;
  for (const en of list) {
    k++;
    const now = Date.now();
    if (onProgress && (now - lastTick > 150 || k === list.length)) {
      lastTick = now;
      onProgress(en.offset, blob.size, en.name);
      // 화면이 진행 표시를 그릴 틈
      await new Promise((r) => setTimeout(r, 0));
    }
    const lh = await range(en.offset, en.offset + 30);
    if (u32(lh, 0) !== 0x04034b50) throw new Error(`zip 항목 머리말이 깨짐: ${en.name}`);
    const start = en.offset + 30 + u16(lh, 26) + u16(lh, 28);
    if (en.method !== 0 && en.method !== 8) throw new Error(`지원하지 않는 압축 방식(${en.method === 99 ? '암호 걸린 zip' : en.method}): ${en.name}`);
    if (keepAsBlob(en.name, en.size)) {
      const type = mimeOf(en.name);
      blobs.set(en.name, en.method === 0 ? blob.slice(start, start + en.comp, type) : await inflateToBlob(blob, start, en.comp, type));
      continue;
    }
    const raw = await range(start, start + en.comp);
    // 창의 일부를 그대로 들고 있으면 창(32MB)이 통째로 남는다 → 압축 안 한 항목은 복사
    files.set(en.name, en.method === 0 ? raw.slice() : inflateSync(raw, { out: new Uint8Array(en.size) }));
  }
  return { files, blobs };
}

/**
 * zip을 처음부터 끝까지 **한 번만 순서대로** 읽으며 푼다 (파일 앞쪽 항목 머리말을 따라감, 목차를 먼저 읽지 않음).
 * 안드로이드 크롬은 고른 파일의 뒤쪽 조각을 바로 읽지 못하고 앞에서부터 훑는 듯해, 목차가 있는 끝(470MB)을
 * 읽는 데 30초 넘게 걸렸다(실리룸 zip 493MB). 큰 동영상·안의 zip은 바이트로 들지 않고 32MB마다 Blob으로 넘긴다.
 * 이 방식으로 못 푸는 zip(압축 안 한 항목 + 크기를 뒤에 적는 방식 등)은 목차 방식(readZipRandom)으로.
 */
export async function readZip(
  blob: Blob,
  keepAsBlob: (name: string, size: number) => boolean = () => false,
  mimeOf: (name: string) => string = () => '',
  onProgress?: ZipProgress,
): Promise<ZipContents> {
  try {
    return await readZipStream(blob, keepAsBlob, mimeOf, onProgress);
  } catch (e) {
    if (e instanceof ZipStallError || (e as { name?: string }).name === 'NotReadableError') throw e;
    return readZipRandom(blob, keepAsBlob, mimeOf, onProgress);
  }
}

async function readZipStream(
  blob: Blob,
  keepAsBlob: (name: string, size: number) => boolean,
  mimeOf: (name: string) => string,
  onProgress?: ZipProgress,
): Promise<ZipContents> {
  const files = new Map<string, Uint8Array>();
  const blobs = new Map<string, Blob>();
  let error: Error | null = null;
  let current = '';
  let count = 0;
  const uz = new Unzip((f) => {
    if (f.name.endsWith('/')) return;
    count++;
    current = f.name;
    const big = keepAsBlob(f.name, f.originalSize ?? Infinity);
    const type = big ? mimeOf(f.name) : '';
    let parts: Uint8Array[] = [];
    let partBytes = 0;
    let acc: Blob | null = big ? new Blob([], { type }) : null;
    f.ondata = (err, chunk, final) => {
      if (err) {
        error = err;
        return;
      }
      if (chunk.length) {
        parts.push(chunk);
        partBytes += chunk.length;
      }
      if (acc && (partBytes >= 32 * 1048576 || final)) {
        acc = new Blob([acc, ...(parts as Uint8Array<ArrayBuffer>[])], { type });
        parts = [];
        partBytes = 0;
      }
      if (!final) return;
      if (acc) blobs.set(f.name, acc);
      else if (parts.length === 1) files.set(f.name, parts[0]);
      else {
        const out = new Uint8Array(partBytes);
        let o = 0;
        for (const p of parts) {
          out.set(p, o);
          o += p.length;
        }
        files.set(f.name, out);
      }
    };
    if (f.compression !== 0 && f.compression !== 8) {
      error = new Error(`지원하지 않는 압축 방식(${f.compression === 99 ? '암호 걸린 zip' : f.compression}): ${f.name}`);
      return;
    }
    f.start();
  });
  uz.register(UnzipInflate);
  const reader = blob.stream().getReader();
  let read = 0;
  let lastTick = 0;
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stall = new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new ZipStallError(read)), READ_STALL_MS);
    });
    let r: ReadableStreamReadResult<Uint8Array>;
    try {
      r = await Promise.race([reader.read(), stall]);
    } finally {
      clearTimeout(timer);
    }
    if (r.done) {
      uz.push(new Uint8Array(0), true);
      break;
    }
    read += r.value.length;
    uz.push(r.value);
    if (error) throw error;
    const now = Date.now();
    if (onProgress && now - lastTick > 150) {
      lastTick = now;
      onProgress(read, blob.size, current);
      await new Promise((res) => setTimeout(res, 0));
    }
  }
  if (error) throw error;
  if (count === 0) throw new Error('zip 항목을 찾지 못함');
  onProgress?.(blob.size, blob.size, current);
  return { files, blobs };
}
