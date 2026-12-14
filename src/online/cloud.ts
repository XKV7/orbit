import { betterRecord, compareRecords } from '../core/record';
import type { FirebaseApp } from 'firebase/app';
import type { Auth, User } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import { parseLevelJson, serializeLevel } from '../core/level';
import { findBlob, findFile, findSong, levelFileNames, packageFromFiles, type LevelPackage } from '../levels/package';
import { firebaseConfig, onlineAvailable } from './config';

/**
 * Firebase 연동 (온라인 레벨·음원·기록·설정). firebase SDK는 처음 쓸 때 동적으로 불러온다.
 *
 * Firestore 구조 (규칙: firestore.rules)
 *   levels/{id}            레벨 정보 + 레벨 JSON 문자열, ownerUid, ready
 *   levels/{id}/chunks/{k}  음원·이미지 바이트를 750KB 조각으로 (Storage 없이 무료 요금제로 동작)
 *   scores/{levelKey}__{uid} 레벨별 한 사람의 최고 정확도 (더 높을 때만 갱신)
 *   users/{uid}            닉네임, 설정, 최고 기록 (본인만 읽기·쓰기)
 */

export const CHUNK_BYTES = 750_000;
/** 올릴 수 있는 파일 하나의 최대 크기. */
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
/** 레벨 하나에 올릴 수 있는 파일 수 (firestore.rules와 같음) */
export const MAX_FILES = 200;
/** 레벨 데이터가 이보다 크면(문서 한도 1MB) 조각 파일로 올린다 */
const LEVEL_INLINE_MAX = 850_000;
const LEVEL_FILE = '__level.orbit.json';

export interface CloudLevel {
  id: string;
  title: string;
  artist: string;
  author: string;
  ownerUid: string;
  bpm: number;
  tiles: number;
  difficulty: number;
  /** PGU 난이도 1~60 (0 = 미정) */
  pgu: number;
  hasSong: boolean;
  bytes: number;
  createdAt: number;
}

export interface ScoreRow {
  uid: string;
  name: string;
  acc: number;
  /** 체크포인트 사용 횟수 (예전 기록은 0) */
  cp: number;
  at: number;
  /** 판정 난이도 (lenient·normal·strict, 예전 기록은 없음) */
  diff?: string;
}

interface Sdk {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  fa: typeof import('firebase/auth');
  fs: typeof import('firebase/firestore');
}

let sdkPromise: Promise<Sdk> | null = null;

function sdk(): Promise<Sdk> {
  if (!onlineAvailable()) return Promise.reject(new Error('온라인 기능을 쓸 수 없는 환경입니다.'));
  sdkPromise ??= (async () => {
    const [{ initializeApp }, fa, fs] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
    const app = initializeApp(firebaseConfig!);
    // App Check (Fraud Defense = reCAPTCHA Enterprise, 클래식 v3는 지원 종료): 이 사이트에서 온 요청만 Firebase가 받게 — 사이트 키가 있을 때만 (콘솔에서 '적용'을 켜야 실제로 막힌다)
    const env = import.meta.env as Record<string, string | undefined>;
    if (env.VITE_FIREBASE_APPCHECK_KEY && env.VITE_FIREBASE_EMULATOR !== '1') {
      try {
        const ac = await import('firebase/app-check');
        ac.initializeAppCheck(app, { provider: new ac.ReCaptchaEnterpriseProvider(env.VITE_FIREBASE_APPCHECK_KEY), isTokenAutoRefreshEnabled: true });
      } catch (e) {
        console.warn('[ORBIT] App Check 시작 실패', e);
      }
    }
    const auth = fa.getAuth(app);
    const db = fs.getFirestore(app);
    // 로컬 시험용: VITE_FIREBASE_EMULATOR=1 이면 에뮬레이터에 연결
    if ((import.meta.env as Record<string, string | undefined>).VITE_FIREBASE_EMULATOR === '1') {
      fa.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      fs.connectFirestoreEmulator(db, '127.0.0.1', 8080);
      // 자동 시험용 로그인 (에뮬레이터 빌드에서만 존재)
      (window as unknown as Record<string, unknown>).__orbitTestSignIn = async (name: string) => {
        const c = await fa.signInAnonymously(auth);
        await fa.updateProfile(c.user, { displayName: name });
      };
    }
    return { app, auth, db, fa, fs };
  })();
  return sdkPromise;
}

// ───────────────────────── 로그인 ─────────────────────────

export interface Profile {
  uid: string;
  name: string;
}

let me: Profile | null = null;
const listeners = new Set<(p: Profile | null) => void>();

export function currentProfile(): Profile | null {
  return me;
}

/** 로그인 상태 변화를 듣는다. 등록 즉시 현재 상태로 한 번 호출. 해제 함수 반환. */
export function onProfile(fn: (p: Profile | null) => void): () => void {
  listeners.add(fn);
  fn(me);
  return () => listeners.delete(fn);
}

function emit(): void {
  for (const fn of listeners) fn(me);
}

let authResolved: () => void = () => {};
const authReadyP = new Promise<void>((r) => (authResolved = r));
/** 처음 로그인 상태(유지된 로그인 포함)가 정해질 때까지 기다린다 (최대 5초). */
export function authReady(): Promise<void> {
  return Promise.race([authReadyP, new Promise<void>((r) => setTimeout(r, 5000))]);
}

/** 앱 시작 시 호출: 로그인 유지·리디렉트 결과를 반영하고 설정을 동기화한다. */
export async function initOnline(onSignedIn: (uid: string) => Promise<void>): Promise<void> {
  if (!onlineAvailable()) return;
  const { auth, fa } = await sdk();
  fa.getRedirectResult(auth).catch(() => undefined);
  fa.onAuthStateChanged(auth, (u: User | null) => {
    void (async () => {
      if (!u) {
        me = null;
        emit();
        authResolved();
        return;
      }
      me = { uid: u.uid, name: await loadNickname(u) };
      emit();
      authResolved();
      try {
        await onSignedIn(u.uid);
      } catch (e) {
        console.warn('[ORBIT] 설정 동기화 실패', e);
      }
    })();
  });
}

export async function signIn(): Promise<void> {
  const { auth, fa } = await sdk();
  const provider = new fa.GoogleAuthProvider();
  try {
    await fa.signInWithPopup(auth, provider);
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    // 팝업이 막힌 브라우저(일부 모바일·앱 내 브라우저)는 페이지 이동 방식으로
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') await fa.signInWithRedirect(auth, provider);
    else if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') throw e;
  }
}

export async function signOut(): Promise<void> {
  const { auth, fa } = await sdk();
  await fa.signOut(auth);
}

async function loadNickname(u: User): Promise<string> {
  const { db, fs } = await sdk();
  try {
    const snap = await fs.getDoc(fs.doc(db, 'users', u.uid));
    const n = snap.exists() ? (snap.data().nickname as string | undefined) : undefined;
    if (n) return n;
  } catch {
    /* 첫 로그인 */
  }
  return cleanName(u.displayName || '플레이어');
}

export function cleanName(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 20) || '플레이어';
}

export async function setNickname(name: string): Promise<void> {
  if (!me) throw new Error('로그인이 필요합니다.');
  const { db, fs } = await sdk();
  const n = cleanName(name);
  await fs.setDoc(fs.doc(db, 'users', me.uid), { nickname: n }, { merge: true });
  me = { ...me, name: n };
  emit();
}

// ───────────────────────── 설정·기록 동기화 ─────────────────────────

export interface UserData {
  settings?: Record<string, unknown>;
  settingsAt?: number;
  best?: Record<string, number>;
  /** 최고 기록 전체 (정확도·체크포인트 횟수·판정 난이도) — best는 예전 버전 호환용 숫자만 */
  bestRec?: Record<string, { acc: number; cp: number; diff?: string }>;
}

export async function loadUserData(uid: string): Promise<UserData> {
  const { db, fs } = await sdk();
  const snap = await fs.getDoc(fs.doc(db, 'users', uid));
  return snap.exists() ? (snap.data() as UserData) : {};
}

export async function saveUserData(uid: string, data: UserData): Promise<void> {
  const { db, fs } = await sdk();
  await fs.setDoc(fs.doc(db, 'users', uid), data, { merge: true });
}

// ───────────────────────── 온라인 레벨 ─────────────────────────

/** 올릴 파일: 레벨이 쓰는 음원·배경·장식 그림 (+ 원작 레벨 파일: 받을 때 새 변환기로 다시 변환). */
export function referencedFiles(pkg: LevelPackage): { name: string; data: Uint8Array }[] {
  const names = levelFileNames(pkg);
  const out: { name: string; data: Uint8Array }[] = [];
  for (const n of names) {
    if (!n || out.some((o) => o.name === n)) continue;
    // Blob으로 둔 큰 파일은 올리지 않는다 (files엔 크기 읽기용 머리말만 있다)
    if (findBlob(pkg, n)) continue;
    const d = n === pkg.level.settings.songFile ? findSong(pkg.files, n) : findFile(pkg.files, n);
    if (d) out.push({ name: n, data: d });
  }
  return out;
}

export async function uploadLevel(pkg: LevelPackage, files: { name: string; data: Uint8Array }[], onProgress?: (r: number) => void): Promise<string> {
  if (!me) throw new Error('로그인이 필요합니다.');
  for (const f of files) if (f.data.length > MAX_FILE_BYTES) throw new Error(`'${f.name}'이(가) 너무 큽니다 (${(f.data.length / 1048576).toFixed(1)}MB, 최대 15MB).`);
  const { db, fs } = await sdk();
  const lv = pkg.level;
  // 큰 레벨(장식·이벤트가 많은 원작 맵)은 레벨 데이터도 조각 파일로 — 문서에는 빈 문자열
  let levelJson = serializeLevel(lv);
  let levelInFiles = false;
  if (levelJson.length >= LEVEL_INLINE_MAX) {
    files = [...files, { name: LEVEL_FILE, data: new TextEncoder().encode(levelJson) }];
    levelJson = '';
    levelInFiles = true;
  }
  if (files.length > MAX_FILES) throw new Error(`파일이 너무 많습니다 (${files.length}개, 최대 ${MAX_FILES}개).`);
  const ref = fs.doc(fs.collection(db, 'levels'));
  const total = files.reduce((s, f) => s + f.data.length, 0);
  await fs.setDoc(ref, {
    title: (lv.meta.title || '제목 없음').slice(0, 100),
    artist: (lv.meta.artist || '').slice(0, 100),
    author: me.name,
    ownerUid: me.uid,
    bpm: lv.settings.bpm,
    tiles: lv.path.length + 1,
    difficulty: lv.meta.difficulty,
    pgu: lv.meta.pgu ?? 0,
    hasSong: files.some((f) => f.name === lv.settings.songFile),
    bytes: total,
    files: files.map((f) => ({ name: f.name, size: f.data.length, chunks: Math.max(1, Math.ceil(f.data.length / CHUNK_BYTES)) })),
    levelJson,
    levelInFiles,
    ready: false,
    createdAt: fs.serverTimestamp(),
  });
  let done = 0;
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    const n = Math.max(1, Math.ceil(f.data.length / CHUNK_BYTES));
    for (let i = 0; i < n; i++) {
      const part = f.data.subarray(i * CHUNK_BYTES, Math.min(f.data.length, (i + 1) * CHUNK_BYTES));
      await fs.setDoc(fs.doc(db, 'levels', ref.id, 'chunks', `${fi}_${i}`), { f: fi, i, data: fs.Bytes.fromUint8Array(part) });
      done += part.length;
      onProgress?.(total ? done / total : 1);
    }
  }
  await fs.updateDoc(ref, { ready: true });
  onProgress?.(1);
  return ref.id;
}

export async function listLevels(max = 100): Promise<CloudLevel[]> {
  const { db, fs } = await sdk();
  const q = fs.query(fs.collection(db, 'levels'), fs.orderBy('createdAt', 'desc'), fs.limit(max));
  const snap = await fs.getDocs(q);
  const out: CloudLevel[] = [];
  snap.forEach((d) => {
    const x = d.data();
    if (!x.ready) return;
    out.push({
      id: d.id,
      title: String(x.title ?? ''),
      artist: String(x.artist ?? ''),
      author: String(x.author ?? ''),
      ownerUid: String(x.ownerUid ?? ''),
      bpm: Number(x.bpm) || 0,
      tiles: Number(x.tiles) || 0,
      difficulty: Number(x.difficulty) || 1,
      pgu: Number(x.pgu) || 0,
      hasSong: !!x.hasSong,
      bytes: Number(x.bytes) || 0,
      createdAt: x.createdAt?.toMillis?.() ?? 0,
    });
  });
  return out;
}

export const cloudPackageId = (docId: string) => `cloud-${docId}`;

export async function downloadLevel(docId: string, onProgress?: (r: number) => void): Promise<LevelPackage> {
  const { db, fs } = await sdk();
  const snap = await fs.getDoc(fs.doc(db, 'levels', docId));
  if (!snap.exists()) throw new Error('레벨이 삭제되었습니다.');
  const x = snap.data();
  const metas = (x.files ?? []) as { name: string; size: number; chunks: number }[];
  const chunks = await fs.getDocs(fs.collection(db, 'levels', docId, 'chunks'));
  const parts = new Map<number, Uint8Array[]>();
  chunks.forEach((c) => {
    const d = c.data();
    const arr = parts.get(d.f) ?? [];
    arr[d.i] = (d.data as import('firebase/firestore').Bytes).toUint8Array();
    parts.set(d.f, arr);
  });
  onProgress?.(1);
  const files = new Map<string, Uint8Array>();
  metas.forEach((m, fi) => {
    const arr = parts.get(fi) ?? [];
    if (arr.length !== m.chunks || arr.some((a) => !a)) return; // 일부 조각이 없으면 그 파일은 건너뜀 (합성 비트)
    const out = new Uint8Array(m.size);
    let o = 0;
    for (const a of arr) {
      out.set(a, o);
      o += a.length;
    }
    files.set(m.name.split('/').pop() ?? m.name, out);
  });
  const inline = files.get(LEVEL_FILE);
  files.delete(LEVEL_FILE);
  const r = parseLevelJson(inline ? new TextDecoder().decode(inline) : String(x.levelJson ?? ''));
  if (!r.ok) throw new Error(`레벨 데이터가 손상되었습니다: ${r.errors[0] ?? ''}`);
  const warnings = [...r.warnings];
  if (r.level.settings.songFile && !findFile(files, r.level.settings.songFile)) warnings.push('음원을 받지 못해 합성 비트로 대체합니다.');
  // 원작 레벨 파일이 같이 올라와 있으면 지금 변환기로 다시 변환 (변환 개선이 바로 반영되게)
  if ([...files.keys()].some((n) => n.toLowerCase().endsWith('.adofai'))) {
    try {
      const re = packageFromFiles(files, cloudPackageId(docId));
      re.level.meta = r.level.meta;
      return { ...re, warnings: [] };
    } catch {
      // 다시 변환이 안 되면 올라온 레벨 그대로
    }
  }
  return { id: cloudPackageId(docId), level: r.level, files, builtin: false, warnings };
}

// ───────────────────────── 영구 목록 (모든 사람의 레벨 선택 화면) ─────────────────────────
//   featured/{levelId}  { by: 올린 사람 uid, at: 시각 } — levels/{levelId}를 모든 사람의 목록에 고정

/** 영구 목록의 레벨들: 레벨 정보만 (음원·그림은 고를 때 downloadLevel로 받는다). */
export async function listFeatured(): Promise<LevelPackage[]> {
  const { db, fs } = await sdk();
  const snap = await fs.getDocs(fs.query(fs.collection(db, 'featured'), fs.orderBy('at', 'asc'), fs.limit(200)));
  const out = await Promise.all(
    snap.docs.map(async (d): Promise<LevelPackage | null> => {
      try {
        const lv = await fs.getDoc(fs.doc(db, 'levels', d.id));
        if (!lv.exists() || !lv.data().ready) return null;
        const r = parseLevelJson(lv.data().levelInFiles ? await levelJsonFromChunks(d.id, lv.data()) : String(lv.data().levelJson ?? ''));
        if (!r.ok) return null;
        return { id: cloudPackageId(d.id), level: r.level, files: new Map(), builtin: false, warnings: [], featured: d.id, remote: d.id };
      } catch {
        return null;
      }
    }),
  );
  return out.filter((p): p is LevelPackage => !!p);
}

/** 영구 목록을 바꿀 수 있는 계정 이름 형식: '-MAFD'로 끝남 (firestore.rules isMafd와 같음) */
export const PERMANENT_SUFFIX = '-MAFD';
export function canManagePermanent(name: string | undefined | null): boolean {
  return !!name && name.endsWith(PERMANENT_SUFFIX);
}

/** 서버 규칙이 읽는 닉네임(users/{uid}.nickname)을 지금 이름으로 저장해 둔다 (처음 로그인해 아직 저장 안 된 경우). */
async function storeNickname(): Promise<void> {
  if (!me) return;
  const { db, fs } = await sdk();
  await fs.setDoc(fs.doc(db, 'users', me.uid), { nickname: me.name }, { merge: true });
}

/** 조각 파일로 올린 레벨 데이터만 받는다 (영구 목록 — 음원·그림은 고를 때). */
async function levelJsonFromChunks(docId: string, x: Record<string, unknown>): Promise<string> {
  const { db, fs } = await sdk();
  const metas = (x.files ?? []) as { name: string; size: number; chunks: number }[];
  const fi = metas.findIndex((m) => m.name === LEVEL_FILE);
  if (fi < 0) return '';
  const snap = await fs.getDocs(fs.query(fs.collection(db, 'levels', docId, 'chunks'), fs.where('f', '==', fi)));
  const arr: Uint8Array[] = [];
  snap.forEach((c) => {
    const d = c.data();
    arr[d.i] = (d.data as import('firebase/firestore').Bytes).toUint8Array();
  });
  if (arr.length !== metas[fi].chunks || arr.some((a) => !a)) return '';
  const out = new Uint8Array(metas[fi].size);
  let o = 0;
  for (const a of arr) {
    out.set(a, o);
    o += a.length;
  }
  return new TextDecoder().decode(out);
}

export async function featureLevel(docId: string): Promise<void> {
  if (!me) throw new Error('로그인이 필요합니다.');
  await storeNickname();
  const { db, fs } = await sdk();
  await fs.setDoc(fs.doc(db, 'featured', docId), { by: me.uid, at: fs.serverTimestamp() });
}

export async function unfeatureLevel(docId: string): Promise<void> {
  await storeNickname();
  const { db, fs } = await sdk();
  await fs.deleteDoc(fs.doc(db, 'featured', docId));
}

export async function deleteLevel(docId: string): Promise<void> {
  const { db, fs } = await sdk();
  const chunks = await fs.getDocs(fs.collection(db, 'levels', docId, 'chunks'));
  for (const c of chunks.docs) await fs.deleteDoc(c.ref);
  await fs.deleteDoc(fs.doc(db, 'levels', docId));
}

// ───────────────────────── 기록·순위 ─────────────────────────

/** 순위를 매길 수 있는 레벨 키 (내장·포함·온라인 레벨). 세션마다 새로 만든 레벨은 null. */
export function rankKey(pkg: LevelPackage): string | null {
  if (pkg.id.startsWith('cloud-') || pkg.id.startsWith('bundled-') || pkg.builtin) return pkg.id.replace(/[/\s]/g, '_').slice(0, 200);
  // 기기에서 불러온 원작 맵: 누가 어디서 불러와도 같은 맵이면 같은 순위표 (제목·BPM·길 모양·박자 이벤트로 만든 지문)
  if (pkg.imported === 'adofai') return adofaiRankKey(pkg.level);
  return null;
}

/** 원작 맵 순위 열쇠: 'adofai-' + 지문. 그림·연출만 다른 판(백업 등)은 같은 순위표, 길·박자가 다르면 다른 순위표. */
export function adofaiRankKey(level: LevelPackage['level']): string {
  const timing = level.actions
    .filter((a) => ['SetSpeed', 'Twirl', 'Midspin', 'Pause', 'Hold', 'MultiPlanet', 'PlanetEase', 'AutoPlay'].includes(a.type))
    .map((a) => JSON.stringify(a));
  const src = JSON.stringify([level.meta.title, level.meta.artist, level.settings.bpm, level.path.map((v) => Math.round(v * 1000) / 1000), timing]);
  // FNV-1a 두 갈래 (64비트 상당) — 맵 내용을 서버에 보내지 않고 지문만
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ src.length;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h2 >>> 15);
  }
  return `adofai-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function submitScore(key: string, acc: number, diff?: string, cp = 0): Promise<boolean> {
  if (!me) return false;
  const { db, fs } = await sdk();
  const ref = fs.doc(db, 'scores', `${key}__${me.uid}`);
  const cur = await fs.getDoc(ref);
  const a = Math.round(acc * 100) / 100;
  const c = Math.max(0, Math.round(cp));
  // 체크포인트 적은 순 → 정확도 순으로 나을 때만 바꾼다 (firestore.rules와 같은 규칙)
  if (cur.exists() && !betterRecord({ acc: a, cp: c }, { acc: Number(cur.data().acc) || 0, cp: Number(cur.data().cp) || 0 })) return false;
  await fs.setDoc(ref, { levelKey: key, uid: me.uid, name: me.name, acc: a, cp: c, at: fs.serverTimestamp(), ...(diff ? { diff } : {}) });
  return true;
}

export async function topScores(key: string, n = 20): Promise<ScoreRow[]> {
  const { db, fs } = await sdk();
  // 복합 색인 없이: 레벨로만 걸러 받아 정렬 (레벨당 기록 수는 많지 않다)
  const snap = await fs.getDocs(fs.query(fs.collection(db, 'scores'), fs.where('levelKey', '==', key), fs.limit(500)));
  const rows: ScoreRow[] = [];
  snap.forEach((d) => {
    const x = d.data();
    rows.push({ uid: String(x.uid), name: String(x.name ?? ''), acc: Number(x.acc) || 0, cp: Number(x.cp) || 0, at: x.at?.toMillis?.() ?? 0, diff: typeof x.diff === 'string' ? x.diff : undefined });
  });
  rows.sort((a, b) => compareRecords(a, b) || a.at - b.at);
  return rows.slice(0, n);
}
