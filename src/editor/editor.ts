import { PGU_MAX, pguLabel } from '../core/pgu';
import { audio } from '../audio/engine';
import { Sfx } from '../audio/sfx';
import { compileChart, type Chart } from '../core/chart';
import { toHex } from '../core/color';
import {
  addAction,
  addToRange,
  copyRange,
  deleteRange,
  mirrorRange,
  pasteAfter,
  rotateRange,
  type TileClip,
  spinCamera,
  deleteTile,
  fillStraight,
  fitRhythm,
  insertTileAfter,
  keepTiming,
  truncateAfter,
  recordToAngles,
  removeAction,
  replaceAction,
  setOutAngle,
  type RecordMode,
} from '../core/editorOps';
import { ACTION_TYPES, cloneLevel, emptyLevel, serializeLevel, validateLevel } from '../core/level';
import { normDeg, TILE_LEN } from '../core/math';
import { VisualTimeline } from '../core/timeline';
import { tapTempo, type TempoEstimate } from '../core/tempo';
import { ALL_RECORD_EVENTS, autoChart, decorateLevel, findSongTempo, FX_TYPES, planRecording, quantizeRecord, type RecordAllow } from '../core/autochart';
import { toMono } from '../audio/mono';
import { mixBands } from '../audio/bands';
import type { Action, ActionType, LevelData } from '../core/types';
import { settings } from '../game/settings';
import { library } from '../levels/library';
import {
  download,
  exportZip,
  invalidateSynth,
  loadPackageAudio,
  decodeErrorMessage,
  songFromZip,
  SONG_OR_ZIP_ACCEPT,
  type SaveResult,
  newPackageId,
  PACKAGE_ACCEPT,
  filesFromList,
  hasLevelFile,
  addLooseFiles,
  refreshedAdofai,
  adofaiNames,
  packageFromAdofaiFile,
  packageFromFiles,
  PackageError,
  levelFileNames,
  findFile,
  type LevelPackage,
} from '../levels/package';
import { loadEditorFiles, loadEditorLevel, saveEditorFiles, saveEditorLevel } from '../levels/store';
import { stage } from '../render/stage';
import { fmtBeats, TrackView } from '../render/track';
import { alertBox, AUTO_PGU_STEPS, choiceBox, confirmBox, fileButton, fileReadError, h, isTyping, promptBox, show, statusToast, toast, warnIfHuge, type Screen } from '../ui/dom';
import { DeltaStack } from '../core/undo';
import { CLIP_FILE_EXT, clipsFromText, clipsToText, newClipId, validSaved, type SavedClip } from '../core/clips';
import { deviceOffsetMs } from '../audio/device';
import { PlayScreen } from '../ui/play';
import { openSongGenerator } from '../ui/songgen';
import { openMp3Converter } from '../ui/convert';
import { TitleScreen } from '../ui/title';
import { addPermanently, onlineAvailable } from '../ui/online';
import { chartSong, GENRES } from '../audio/chartsong';
import { encodeWav } from '../audio/songgen';
import { ACTION_LABEL, defaultAction, EASE_NAMES, SCHEMA, type Field } from './schema';
import { WaveTimeline } from './waveform';
import { BANDS, bandGains, parseBandState, type BandState } from '../core/bands';

const KEY_ANGLES: Record<string, number> = {
  KeyD: 0,
  KeyW: 90,
  KeyA: 180,
  KeyS: 270,
  KeyE: 45,
  KeyQ: 135,
  KeyZ: 225,
  KeyC: 315,
};

const AUTOSAVE = 'orbit.editor.autosave.v1';

const clampZoom = (z: number) => Math.max(0.03, Math.min(6, z));


interface Recording {
  base: LevelData;
  baseSel: number;
  presses: number[];
  mode: RecordMode;
  /** 출발 타일 (시각·BPM·방향·들어온 방향) */
  baseTile: { time: number; bpm: number; dir: 'CW' | 'CCW'; start: number };
  /** 출발 타일까지 이미 있는 타일 자리 (정리 모드: 그 위로 지나가지 않게) */
  existing: { x: number; y: number }[];
  /** 마지막 정리 결과의 겹침 수 */
  overlaps?: number;
}

/** 편집 중인 패키지 (화면 전환 사이 유지). */
let editing: LevelPackage | null = null;
/** 이번 세션에 저장소(IndexedDB)에서 되살리기를 해 봤는지 */
let restoreTried = false;
/** 되살리기가 끝나기 전에는 저장하지 않는다 (빈 초기 상태가 저장본을 덮지 않게) */
let restoreDone = false;
/** 불러온 뒤 사용자가 고쳤는지 (안 고쳤으면 되살릴 때 원작 파일로 다시 변환) */
let editedSinceLoad = false;
/** 파일 묶음을 저장한 패키지 id (같으면 파일은 다시 저장하지 않음) */
let savedFilesId: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function initialPackage(): LevelPackage {
  if (editing) return editing;
  let level = emptyLevel();
  try {
    const raw = localStorage.getItem(AUTOSAVE);
    if (raw) {
      const r = validateLevel(JSON.parse(raw));
      if (r.ok) level = r.level;
    }
  } catch {
    /* 무시 */
  }
  editing = { id: newPackageId('edit'), level, files: new Map(), builtin: false, warnings: [] };
  return editing;
}

/** 지금 에디터에 고친 레벨이 있는지 (다른 레벨을 열기 전에 묻는다) */
export function editorHasWork(): boolean {
  return !!editing && editing.level.path.length > 4;
}

/**
 * 플레이 목록의 레벨을 에디터로 연다: 복사본(새 id)을 만들어 편집 중인 레벨로 둔다 — 원본(목록·온라인·영구 목록)은 그대로.
 * 저장소 되살리기는 건너뛰고(열려는 레벨을 덮지 않게), 이 레벨이 새 자동 저장이 된다.
 */
export function openInEditor(src: LevelPackage): void {
  editing = {
    ...src,
    id: newPackageId('edit'),
    level: cloneLevel(src.level),
    files: new Map(src.files),
    builtin: false,
    warnings: [],
    featured: undefined,
    remote: undefined,
  };
  restoreTried = true;
  restoreDone = true;
  editedSinceLoad = false;
  savedFilesId = null;
  void show(new EditorScreen());
}

const SIDE_TABS = ['tile', 'range', 'music', 'tools', 'level'] as const;
type SideTab = (typeof SIDE_TABS)[number];
const TAB_LABEL: Record<SideTab, string> = { tile: '타일·이벤트', range: '범위', music: '음악', tools: '도구', level: '레벨' };

/** 자주 쓰는 이벤트 빠르게 넣기 (아이콘 · 이름) */
const QUICK_EVENTS: [ActionType, string][] = [
  ['SetSpeed', '⏩'],
  ['Twirl', '🔄'],
  ['Camera', '🎥'],
  ['Flash', '✨'],
  ['RecolorTrack', '🎨'],
  ['MoveTrack', '↗️'],
  ['Filter', '🌫️'],
  ['MoveDecorations', '🖼️'],
  ['Pause', '⏸️'],
  ['Hold', '✋'],
  ['Midspin', '↩️'],
  ['Checkpoint', '🚩'],
];

function loadFlag(key: string, def: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? def : v === '1';
  } catch {
    return def;
  }
}
function saveFlag(key: string, v: boolean | string): void {
  try {
    localStorage.setItem(key, typeof v === 'string' ? v : v ? '1' : '0');
  } catch {
    /* 무시 */
  }
}

const CLIPS_KEY = 'orbit.editor.clips.v1';
/** 보관함 (복사한 타일 묶음) — 기기에 저장, 어느 레벨에서든 불러온다 */
function loadClips(): SavedClip[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLIPS_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.map(validSaved).filter((c): c is SavedClip => !!c) : [];
  } catch {
    return [];
  }
}
function storeClips(list: SavedClip[]): boolean {
  try {
    localStorage.setItem(CLIPS_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** 이벤트 한 줄 요약 (접었을 때) */
function eventSummary(a: Action): string {
  const rec = a as unknown as Record<string, unknown>;
  const parts: string[] = [];
  for (const f of SCHEMA[a.type]) {
    const v = rec[f.k];
    if (v === undefined || v === null || v === '') continue;
    let s: string;
    if (typeof v === 'boolean') s = v ? f.label : '';
    else if (Array.isArray(v)) s = `${f.label} ${v.map((x) => (x === null ? '–' : typeof x === 'number' ? +x.toFixed(3) : String(x))).join(', ')}`;
    else if (typeof v === 'number') s = `${f.label} ${+v.toFixed(3)}`;
    else if (typeof v === 'object') continue;
    else s = `${f.label} ${String(v)}`;
    if (s) parts.push(s);
    if (parts.join(' · ').length > 70) break;
  }
  const t = parts.join(' · ');
  return t.length > 80 ? `${t.slice(0, 78)}…` : t;
}

export class EditorScreen implements Screen {
  private pkg = initialPackage();
  private level: LevelData = this.pkg.level;
  private sel = 0;
  /** 되돌리기·다시 실행 기록 (바뀐 부분만 — 큰 맵을 통째로 쌓아 탭 메모리가 찼다) */
  private undoStack = new DeltaStack();
  private redoStack = new DeltaStack();
  /** 레벨을 통째로 바꾸기 직전 상태 (불러오기·녹화) — 다음 편집·되돌리기 때 차이로 기록 */
  private pendingUndo: { level: string; sel: number } | null = null;
  private chart!: Chart;
  private timeline!: VisualTimeline;
  private track: TrackView | null = null;
  private wave = new WaveTimeline();
  private side!: HTMLElement;
  private info!: HTMLElement;
  private recBadge!: HTMLElement;
  private autoplay = false;
  /** 플레이테스트를 무적 모드로 (끝나면 판정 결과를 보여 준다) */
  private noFail = false;
  private recording: Recording | null = null;
  private previewing = false;
  private taps: number[] = [];
  private tapBpm: number | null = null;
  private estimate: TempoEstimate | null = null;
  private estimateMsg = '';
  /** 자동 생성 난이도 (PGU 1~60) */
  private autoDiff = (() => {
    try {
      const v = Number(localStorage.getItem('orbit.editor.autoPgu'));
      return AUTO_PGU_STEPS.includes(v) ? v : 15;
    } catch {
      return 15;
    }
  })();
  private autoUseCurrent = false;
  /** 자동 생성에 곡 구조 연출(카메라·번쩍임·트랙 색)도 넣기 */
  private autoFx = (() => {
    try {
      return localStorage.getItem('orbit.editor.autoFx') !== '0';
    } catch {
      return true;
    }
  })();
  private recMode: RecordMode = 'smart';
  /** 녹화 '정리' 모드에 넣을 이벤트 (localStorage에 기억) */
  private recAllow: RecordAllow = (() => {
    try {
      return { ...ALL_RECORD_EVENTS, ...(JSON.parse(localStorage.getItem('orbit.editor.recAllow') ?? '{}') as Partial<RecordAllow>) };
    } catch {
      return { ...ALL_RECORD_EVENTS };
    }
  })();
  /** 녹화 재생 속도 (느리게 재생해도 결과는 원래 속도 기준). */
  private recSpeed = 1;
  /** 선택 타일 뒤를 지우고 녹화. */
  private recOverwrite = false;
  private fillCount = 8;
  private fillBpm = 0;
  /** 박자 맞추기 (마법진): 범위 (비우면 선택 타일 ~ 끝), 한 타일 박 수, 기준 BPM (0 = 범위 직전 BPM) */
  private fitFrom: number | null = null;
  private fitTo: number | null = null;
  private fitBeats = 1;
  private fitBpm = 0;
  /** 카메라 계속 회전: n·m번 타일, 각도 */
  private spinFrom: number | null = null;
  private spinTo: number | null = null;
  private spinDeg = 360;
  /** 각도를 바꿔도 박자 유지 (속도 바꾸기 자동) — 마법진 만들기 */
  private keepRhythm = (() => {
    try {
      return localStorage.getItem('orbit.editor.keepRhythm') === '1';
    } catch {
      return false;
    }
  })();
  /** 범위 선택 기준 타일 (Shift+Enter·Shift+클릭) — 범위 = 기준 ~ 선택 타일 */
  private anchor: number | null = null;
  /** 복사한 타일 묶음 (Ctrl+C / Ctrl+V) */
  private clip: TileClip | null = null;
  /** 오른쪽 칸 탭 */
  private tab: SideTab = (() => {
    try {
      const t = localStorage.getItem('orbit.editor.tab');
      if (t && (SIDE_TABS as readonly string[]).includes(t)) return t as SideTab;
    } catch {
      /* 무시 */
    }
    return 'tile';
  })();
  /** 펼친 이벤트 (이벤트 번호) — 타일을 바꾸면 비운다 */
  private expanded = new Set<number>();
  /** 하나뿐이라 펼쳐 두는 이벤트를 직접 접은 것 */
  private collapsed = new Set<number>();
  private expandedTile = -1;
  private evFilter = '';
  /** 범위 탭 번호 칸에 적어 둔 값 (다시 그려도 남게) */
  private draftFrom: number | null = null;
  private draftTo: number | null = null;
  /** 범위 돌리기 각도 (기억) */
  private rotDeg = (() => {
    try {
      const v = Number(localStorage.getItem('orbit.editor.rotDeg'));
      return Number.isFinite(v) && v > 0 ? v : 90;
    } catch {
      return 90;
    }
  })();
  private hintOpen = loadFlag('orbit.editor.hint', false);
  private sideHidden = loadFlag('orbit.editor.sideHidden', false);
  private rootEl: HTMLElement | null = null;
  private drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  /** 타임라인 악기별(음역대) 보기·듣기 (기기에 기억) */
  private bandState: BandState = (() => {
    try {
      return parseBandState(localStorage.getItem('orbit.editor.bands'));
    } catch {
      return parseBandState(null);
    }
  })();
  private readonly bandBar = h('div', { class: 'ed-bands' });
  private bandBusy = false;
  private readonly eng = audio();
  private readonly sfx = new Sfx(this.eng);
  private tickFn = () => this.frame();
  private dirtyTrack = true;
  private camInit = false;
  private offs: (() => void)[] = [];
  private canvasEl: HTMLElement | null = null;
  private zoomLabel: HTMLElement | null = null;

  enter(root: HTMLElement): void {
    stage.clearWorld();
    stage.setBackgroundImage(null);
    stage.setBackgroundVideo(null);
    this.rebuild(false);
    this.buildDom(root);
    this.bindInput();
    stage.app.ticker.add(this.tickFn);
    if (!this.camInit) {
      stage.camera.zoom = 0.8;
      // 레이아웃이 잡힌 뒤 편집 영역 가운데로
      requestAnimationFrame(() => this.centerOn(this.sel));
      this.camInit = true;
    }
    stage.camera.rotation = 0;
    void loadPackageAudio(this.pkg).then((b) => {
      this.wave.buffer = this.pkg.synthesized ? null : b;
      this.wave.draw();
    });
    if (!restoreTried) {
      restoreTried = true;
      void this.restoreSaved();
    }
  }

  /**
   * 새로고침 뒤: 저장소에 둔 레벨과 파일(그림·음원)을 되살린다.
   * 원작에서 불러온 뒤 고치지 않은 레벨은 원작 파일로 다시 변환해 최신 변환 결과를 쓴다.
   */
  private async restoreSaved(): Promise<void> {
    try {
      await this.restoreSavedInner();
    } finally {
      restoreDone = true;
      this.scheduleSave();
    }
  }

  private async restoreSavedInner(): Promise<void> {
    const lv = await loadEditorLevel();
    if (!lv) {
      // 예전 자동 저장(레벨만)에서 되살린 경우: 그림·음원이 없으면 알린다
      this.warnMissingFiles();
      return;
    }
    const fs = await loadEditorFiles();
    const files = new Map<string, Uint8Array>(fs && fs.id === lv.id ? fs.files : []);
    let pkg: LevelPackage | null = null;
    let refreshed: LevelPackage | null = null;
    if (lv.imported === 'adofai' && !lv.edited && lv.source && files.has(lv.source)) {
      try {
        pkg = packageFromFiles(files, lv.id);
        pkg.warnings = [];
      } catch {
        pkg = null;
      }
    }
    if (!pkg) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(lv.level);
      } catch {
        return;
      }
      const r = validateLevel(parsed);
      if (!r.ok) return;
      // 예전 변환기로 바꾼 원작 레벨이면 원작 파일로 다시 변환 (장식·효과가 빠져 있었다)
      refreshed = refreshedAdofai(files, r.level, lv.id);
      pkg = refreshed ?? { id: lv.id, level: r.level, files, builtin: false, warnings: [], imported: lv.imported, source: lv.source };
    }
    if (fs && fs.id === lv.id && fs.blobs?.length) pkg.blobs = new Map(fs.blobs);
    if (editing !== this.pkg || !this.isScreenActive()) return;
    editing = pkg;
    this.pkg = pkg;
    this.level = pkg.level;
    editedSinceLoad = refreshed ? false : lv.edited;
    if (refreshed) toast('예전 버전에서 변환한 레벨이라 원작 파일로 다시 변환했어요 — 배경·장식·효과가 나옵니다.', 5000);
    savedFilesId = files.size ? pkg.id : null;
    this.rebuild();
    const b = await loadPackageAudio(pkg);
    this.wave.buffer = pkg.synthesized ? null : b;
    this.wave.draw();
    this.warnMissingFiles();
  }

  private isScreenActive(): boolean {
    return !!this.canvasEl?.isConnected || !!this.side?.isConnected;
  }

  /** 레벨이 쓰는 그림·음원 파일이 없으면 알린다 (예전 자동 저장은 파일을 담지 못했다). */
  private warnMissingFiles(): void {
    const missing = levelFileNames(this.pkg).filter((n) => !findFile(this.pkg.files, n));
    if (missing.length) toast(`그림·음원 파일 ${missing.length}개가 없어요 — 원래 zip을 다시 불러오거나, 그림 파일만 불러와 더하면 배경·장식이 나옵니다.`, 6000);
  }

  /** 레벨·파일을 저장소에 (잠시 모아서). */
  private scheduleSave(): void {
    if (!restoreDone) return;
    if (saveTimer) clearTimeout(saveTimer);
    const pkg = this.pkg;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void (async () => {
        if (savedFilesId !== pkg.id) {
          // zip에서 꺼낸 파일은 큰 버퍼의 일부일 수 있다 — 그대로 저장하면 버퍼 전체가 복사되므로 잘라서
          const files: [string, Uint8Array][] = [...pkg.files].map(([k, v]) => [k, v.byteLength === v.buffer.byteLength ? v : v.slice()]);
          if (await saveEditorFiles({ id: pkg.id, files, blobs: pkg.blobs ? [...pkg.blobs] : undefined })) savedFilesId = pkg.id;
        }
        await saveEditorLevel({ id: pkg.id, level: serializeLevel(pkg.level), imported: pkg.imported, source: pkg.source, edited: editedSinceLoad });
      })();
    }, 800);
  }

  exit(): void {
    this.stopRecording(false);
    this.stopPreview();
    stage.app.ticker.remove(this.tickFn);
    for (const f of this.offs.splice(0)) f();
    this.track?.destroy();
    this.track = null;
    this.wave.destroy();
    this.wave = new WaveTimeline();
    stage.clearWorld();
  }

  // ───────────────────────── 상태 ─────────────────────────

  private tilePos(i: number) {
    const t = this.chart.tiles[Math.max(0, Math.min(i, this.chart.tiles.length - 1))];
    return { x: t.x, y: -t.y };
  }

  private rebuild(sidePanel = true): void {
    this.pkg.level = this.level;
    invalidateSynth(this.pkg);
    this.chart = compileChart(this.level);
    this.timeline = new VisualTimeline(this.chart);
    this.sel = Math.max(0, Math.min(this.sel, this.chart.finish));
    this.dirtyTrack = true;
    try {
      localStorage.setItem(AUTOSAVE, serializeLevel(this.level));
    } catch {
      // 너무 커서 못 담으면 예전 자동 저장이 되살아나지 않게 지운다 (저장소에는 따로 저장)
      try {
        localStorage.removeItem(AUTOSAVE);
      } catch {
        /* 무시 */
      }
    }
    this.scheduleSave();
    if (sidePanel && this.side) this.renderSide();
    this.wave.chart = this.chart;
    this.wave.selected = this.sel;
    this.wave.focus(this.chart.times[this.sel]);
    this.wave.draw();
  }

  /** 지금 상태를 '통째로 바꾸기 전' 기록으로 남긴다 (다음 편집·되돌리기 때 차이로 바뀜) */
  private markUndo(): void {
    this.flushUndo();
    this.pendingUndo = { level: JSON.stringify(this.level), sel: this.sel };
    this.redoStack.clear();
  }

  /** 남겨 둔 '바꾸기 전' 상태를 지금 상태와의 차이로 되돌리기 기록에 넣는다 */
  private flushUndo(cur?: string): string {
    const now = cur ?? JSON.stringify(this.level);
    const p = this.pendingUndo;
    if (p) {
      this.pendingUndo = null;
      if (p.level !== now) this.undoStack.push(p.level, now, p.sel);
    }
    return now;
  }

  private commit(level: LevelData, sel = this.sel): void {
    editedSinceLoad = true;
    const before = this.flushUndo();
    this.undoStack.push(before, JSON.stringify(level), this.sel);
    this.redoStack.clear();
    this.level = level;
    this.sel = sel;
    this.rebuild();
  }

  private undo(): void {
    const cur = this.flushUndo();
    const r = this.undoStack.pop(cur);
    if (!r) return;
    this.redoStack.push(cur, r.level, this.sel);
    this.level = JSON.parse(r.level) as LevelData;
    this.sel = r.sel;
    this.rebuild();
  }

  private redo(): void {
    const cur = JSON.stringify(this.level);
    const r = this.redoStack.pop(cur);
    if (!r) return;
    this.undoStack.push(cur, r.level, this.sel);
    this.level = JSON.parse(r.level) as LevelData;
    this.sel = r.sel;
    this.rebuild();
  }

  private select(i: number, focus = true): void {
    this.sel = Math.max(0, Math.min(i, this.chart.finish));
    if (this.anchor !== null) this.anchor = Math.min(this.anchor, this.chart.finish);
    this.wave.selected = this.sel;
    this.wave.focus(this.chart.times[this.sel]);
    this.wave.draw();
    this.renderSide();
    if (focus) this.ensureVisible();
  }

  /** 선택 타일 뒤에 angle 방향 타일 추가 (키보드·방향 패드 공용). */
  private addTile(angle: number): void {
    const r = insertTileAfter(this.level, this.sel, angle);
    this.commit(r.level, r.sel);
    this.ensureVisible();
  }

  private removeTile(): void {
    const r = deleteTile(this.level, this.sel);
    if (r.level !== this.level) this.commit(r.level, r.sel);
    this.ensureVisible();
  }

  /** 선택 타일의 나가는 각도 ±15°. */
  private nudgeAngle(d: number): void {
    if (this.sel >= this.level.path.length) {
      toast('도착 타일은 방향이 없습니다. 앞 타일을 선택하세요.');
      return;
    }
    this.setAngle(this.level.path[this.sel] + d);
  }

  /** 선택 타일의 나가는 각도 바꾸기 — '박자 유지'가 켜져 있으면 이 타일·다음 타일 길이가 그대로이게 속도 바꾸기를 넣는다 */
  private setAngle(v: number): void {
    const next = setOutAngle(this.level, this.sel, v);
    this.commit(this.keepRhythm ? keepTiming(this.level, next, this.sel, this.sel + 1) : next);
  }

  /** 방향 패드 (터치 기기·좁은 화면은 기본으로 표시). */
  private padVisible = (() => {
    try {
      const saved = localStorage.getItem('orbit.editor.pad');
      if (saved !== null) return saved === '1';
    } catch {
      /* 무시 */
    }
    return matchMedia('(hover: none) and (pointer: coarse)').matches || window.innerWidth < 760;
  })();
  private padEl: HTMLElement | null = null;

  private togglePad(): void {
    this.padVisible = !this.padVisible;
    try {
      localStorage.setItem('orbit.editor.pad', this.padVisible ? '1' : '0');
    } catch {
      /* 무시 */
    }
    if (this.padEl) this.padEl.hidden = !this.padVisible;
    this.applyLayout();
    toast(this.padVisible ? '방향 패드를 켰어요' : '방향 패드를 껐어요 (보기 메뉴·패드 버튼으로 다시 켜기)', 2000);
  }

  private buildPad(): HTMLElement {
    const btn = (label: string, title: string, fn: () => void, cls = '') =>
      h('button', { class: `btn pad-btn ${cls}`, title, 'aria-label': title, onclick: fn }, label);
    // 3×3: 가운데는 삭제. 화살표 방향 = 새 타일이 이어지는 방향
    const dirs: [string, number, string][] = [
      ['↖', 135, '왼쪽 위 (Q)'],
      ['↑', 90, '위 (W)'],
      ['↗', 45, '오른쪽 위 (E)'],
      ['←', 180, '왼쪽 (A)'],
      ['', -1, ''],
      ['→', 0, '오른쪽 (D)'],
      ['↙', 225, '왼쪽 아래 (Z)'],
      ['↓', 270, '아래 (S)'],
      ['↘', 315, '오른쪽 아래 (C)'],
    ];
    const grid = h(
      'div',
      { class: 'pad-grid' },
      ...dirs.map(([l, a, t]) => (a < 0 ? btn('⌫', '선택 타일 삭제 (Backspace)', () => this.removeTile(), 'danger') : btn(l, `${t} 타일 추가`, () => this.addTile(a)))),
    );
    const row = h(
      'div',
      { class: 'pad-row' },
      btn('◀', '이전 타일 선택 (←)', () => this.select(this.sel - 1)),
      btn('▶', '다음 타일 선택 (→)', () => this.select(this.sel + 1)),
      btn('↺', '각도 +15° (Shift+←)', () => this.nudgeAngle(15)),
      btn('↻', '각도 −15° (Shift+→)', () => this.nudgeAngle(-15)),
      btn('🌀', '회전 반전 토글 (T)', () => this.toggleAction('Twirl')),
      btn('↶', '실행 취소 (Ctrl+Z)', () => this.undo()),
    );
    const pad = h('div', { class: 'dir-pad ui-interactive' }, grid, row);
    pad.hidden = !this.padVisible;
    this.padEl = pad;
    return pad;
  }

  /** 화면 좌표(sx, sy) 아래의 지점을 고정한 채 확대/축소. */
  private zoomAt(zoom: number, sx: number, sy: number): void {
    const cam = stage.camera;
    const before = stage.screenToWorld(sx, sy);
    cam.zoom = clampZoom(zoom);
    const s = stage.baseScale * cam.zoom;
    cam.x = before.x - (sx - stage.width / 2) / s;
    cam.y = before.y - (sy - stage.height / 2) / s;
  }

  /** 편집 캔버스 영역 (오른쪽 패널·아래 타임라인 제외). */
  private canvasRect(): { x: number; y: number; w: number; h: number } {
    const el = this.canvasEl;
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return { x: r.left, y: r.top, w: r.width, h: r.height };
    }
    return { x: 0, y: 0, w: stage.width, h: stage.height };
  }

  private zoomStep(factor: number): void {
    const r = this.canvasRect();
    this.zoomAt(stage.camera.zoom * factor, r.x + r.w / 2, r.y + r.h / 2);
  }

  /** 트랙 전체가 편집 영역에 들어오게. */
  private zoomFit(): void {
    const tiles = this.chart.tiles;
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (let i = 0; i < tiles.length; i++) {
      const p = this.tilePos(i);
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y);
      y1 = Math.max(y1, p.y);
    }
    const r = this.canvasRect();
    const pad = TILE_LEN * 1.2;
    const s = Math.min(r.w / (x1 - x0 + pad * 2), r.h / (y1 - y0 + pad * 2));
    const cam = stage.camera;
    cam.rotation = 0;
    cam.zoom = clampZoom(s / stage.baseScale);
    const sc = stage.baseScale * cam.zoom;
    // 트랙 중심이 편집 영역 중심에 오도록
    cam.x = (x0 + x1) / 2 - (r.x + r.w / 2 - stage.width / 2) / sc;
    cam.y = (y0 + y1) / 2 - (r.y + r.h / 2 - stage.height / 2) / sc;
  }

  /** 타일 i를 편집 영역(패널 제외) 가운데에 오게. zoom을 주면 배율도 바꾼다. */
  private centerOn(i: number, zoom?: number): void {
    const cam = stage.camera;
    if (zoom !== undefined) cam.zoom = clampZoom(zoom);
    cam.rotation = 0;
    const p = this.tilePos(i);
    const r = this.canvasRect();
    const s = stage.baseScale * cam.zoom;
    cam.x = p.x - (r.x + r.w / 2 - stage.width / 2) / s;
    cam.y = p.y - (r.y + r.h / 2 - stage.height / 2) / s;
  }

  /** 선택 타일이 편집 영역 가장자리 근처나 밖이면 가운데로. */
  private ensureVisible(): void {
    const p = this.tilePos(this.sel);
    const r = this.canvasRect();
    const s = stage.baseScale * stage.camera.zoom;
    // 월드 → 화면 (에디터는 회전 없음)
    const sx = (p.x - stage.camera.x) * s + stage.width / 2;
    const sy = (p.y - stage.camera.y) * s + stage.height / 2;
    const mx = Math.min(80, r.w * 0.2);
    const my = Math.min(80, r.h * 0.2);
    if (sx < r.x + mx || sx > r.x + r.w - mx || sy < r.y + my || sy > r.y + r.h - my) this.centerOn(this.sel);
  }

  // ───────────────────────── 입력 ─────────────────────────

  private bindInput(): void {
    const canvas = stage.app.canvas;
    const kd = (e: KeyboardEvent) => this.onKey(e);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      // 트랙패드 핀치는 ctrlKey + wheel로 들어온다 → 더 민감하게
      const k = e.ctrlKey ? 0.01 : 0.0015;
      this.zoomAt(stage.camera.zoom * Math.exp(-e.deltaY * k), e.clientX, e.clientY);
    };
    // 포인터 여러 개(두 손가락 핀치) 추적
    const pts = new Map<number, { x: number; y: number }>();
    let pinch: { dist: number; zoom: number; wx: number; wy: number } | null = null;
    const mid = () => {
      const a = [...pts.values()];
      return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
    };
    const pd = (e: PointerEvent) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvas.setPointerCapture(e.pointerId);
      if (pts.size === 2) {
        const m = mid();
        const w = stage.screenToWorld(m.x, m.y);
        pinch = { dist: Math.max(10, m.d), zoom: stage.camera.zoom, wx: w.x, wy: w.y };
        this.drag = null;
        return;
      }
      if (pts.size === 1) this.drag = { x: e.clientX, y: e.clientY, cx: stage.camera.x, cy: stage.camera.y, moved: false };
    };
    const pm = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size >= 2) {
        const m = mid();
        const cam = stage.camera;
        cam.zoom = clampZoom(pinch.zoom * (m.d / pinch.dist));
        // 손가락 가운데 아래의 월드 지점이 계속 손가락 가운데에 오도록 (확대 + 이동 동시에)
        const s = stage.baseScale * cam.zoom;
        cam.x = pinch.wx - (m.x - stage.width / 2) / s;
        cam.y = pinch.wy - (m.y - stage.height / 2) / s;
        return;
      }
      const d = this.drag;
      if (!d) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.hypot(dx, dy) > 5) d.moved = true;
      if (d.moved) {
        const s = stage.baseScale * stage.camera.zoom;
        stage.camera.x = d.cx - dx / s;
        stage.camera.y = d.cy - dy / s;
      }
    };
    const pu = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      if (pinch) {
        if (pts.size < 2) pinch = null;
        // 한 손가락이 남으면 튀지 않게 그 위치에서 드래그를 다시 시작 (선택은 하지 않음)
        const rest = [...pts.values()][0];
        this.drag = rest ? { x: rest.x, y: rest.y, cx: stage.camera.x, cy: stage.camera.y, moved: true } : null;
        return;
      }
      const d = this.drag;
      this.drag = null;
      if (!d || d.moved || e.type === 'pointercancel') return;
      const w = stage.screenToWorld(e.clientX, e.clientY);
      let best = -1;
      let bd = TILE_LEN * 0.45;
      // 겹친 타일은 뒤쪽(나중) 타일 우선
      for (let i = this.chart.tiles.length - 1; i >= 0; i--) {
        const p = this.tilePos(i);
        const dd = Math.hypot(p.x - w.x, p.y - w.y);
        if (dd < bd - 1e-6) {
          bd = dd;
          best = i;
        }
      }
      if (best < 0) return;
      // Shift+클릭: 지금 타일부터 누른 타일까지 범위 (범위가 있으면 그냥 클릭·방향키도 범위 끝을 옮긴다 — 풀기는 Esc)
      if (e.shiftKey && this.anchor === null) this.anchor = this.sel;
      this.select(best, false);
    };
    // iOS 사파리의 페이지 확대 제스처 막기 (캔버스 핀치는 위에서 직접 처리)
    const gesture = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', gesture);
    canvas.addEventListener('pointercancel', pu);
    this.offs.push(
      () => document.removeEventListener('gesturestart', gesture),
      () => canvas.removeEventListener('pointercancel', pu),
    );
    window.addEventListener('keydown', kd);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('pointerdown', pd);
    canvas.addEventListener('pointermove', pm);
    canvas.addEventListener('pointerup', pu);
    this.offs.push(
      () => window.removeEventListener('keydown', kd),
      () => canvas.removeEventListener('wheel', wheel),
      () => canvas.removeEventListener('pointerdown', pd),
      () => canvas.removeEventListener('pointermove', pm),
      () => canvas.removeEventListener('pointerup', pu),
    );
    this.wave.onSelect = (i) => this.select(i);
  }

  private onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (isTyping(t)) {
      if (e.key === 'Escape') t.blur();
      return;
    }
    if (t && t.tagName && t !== document.body && (e.key === ' ' || e.key === 'Enter')) t.blur();
    if (this.previewing) {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        this.stopPreview();
      }
      return;
    }
    if (this.recording) {
      e.preventDefault();
      if (e.key === 'Escape') this.stopRecording(true);
      else if (!e.repeat) this.recordPress(e.timeStamp);
      return;
    }
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (ctrl && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      this.redo();
      return;
    }
    if (ctrl && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      void this.saveJson();
      return;
    }
    if (ctrl && (e.key === 'c' || e.key === 'C' || e.key === 'x' || e.key === 'X')) {
      e.preventDefault();
      this.copySel(e.key === 'x' || e.key === 'X');
      return;
    }
    if (ctrl && (e.key === 'v' || e.key === 'V')) {
      e.preventDefault();
      this.pasteClip();
      return;
    }
    if (e.shiftKey && e.key === 'Enter') {
      e.preventDefault();
      this.toggleAnchor();
      return;
    }
    if (e.key === '?') {
      e.preventDefault();
      this.toggleHint();
      return;
    }
    if (ctrl || e.altKey) return;
    if (e.shiftKey && e.key.startsWith('Arrow')) {
      // 15° 단위 미세 각도: ←/↑ 반시계(+15°), →/↓ 시계(−15°)
      e.preventDefault();
      const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 15 : -15;
      // 범위가 있으면 범위 모양을 통째로 15°씩 돌린다
      if (this.range()) {
        this.rotateSel(d);
        return;
      }
      if (this.sel >= this.level.path.length) return;
      this.setAngle(this.level.path[this.sel] + d);
      return;
    }
    if (e.code in KEY_ANGLES) {
      e.preventDefault();
      this.addTile(KEY_ANGLES[e.code]);
      return;
    }
    switch (e.key) {
      case 'Backspace':
      case 'Delete':
        e.preventDefault();
        this.deleteSel();
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        e.preventDefault();
        this.select(this.sel - 1);
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        e.preventDefault();
        this.select(this.sel + 1);
        break;
      case 'Home':
        this.select(0);
        break;
      case 'End':
        this.select(this.chart.finish);
        break;
      case ' ':
        e.preventDefault();
        this.playtest();
        break;
      case 't':
      case 'T':
        this.toggleAction('Twirl');
        break;
      case '+':
      case '=':
        this.zoomStep(1.25);
        break;
      case '-':
      case '_':
        this.zoomStep(0.8);
        break;
      case '0':
        this.zoomFit();
        break;
      case 'f':
      case 'F':
        this.centerOn(this.sel);
        break;
      case 'Escape':
        // 범위가 있으면 먼저 범위만 푼다 (실수로 에디터를 나가지 않게)
        if (this.anchor !== null) this.clearRange();
        else void show(new TitleScreen());
        break;
    }
  }

  // ───────────────────────── 범위 선택 ─────────────────────────

  /** 지금 범위 [처음, 끝] (기준 타일이 없으면 null) */
  private range(): [number, number] | null {
    if (this.anchor === null) return null;
    const a = Math.max(0, Math.min(this.anchor, this.chart.finish));
    return [Math.min(a, this.sel), Math.max(a, this.sel)];
  }

  /** Shift+Enter: 지금 타일을 범위 시작으로 (이미 범위면 풀기) */
  private toggleAnchor(): void {
    if (this.anchor !== null) this.clearRange();
    else {
      this.anchor = this.sel;
      toast('범위 시작 — 다른 타일로 옮기면 그 사이가 범위예요 (Shift+Enter 다시 · Esc 풀기)', 3500);
      this.renderSide();
    }
  }

  private clearRange(): void {
    if (this.anchor === null) return;
    this.anchor = null;
    this.draftFrom = this.draftTo = null;
    this.renderSide();
  }

  /** n~m을 범위로 (번호 칸에서) */
  private setRange(from: number, to: number): void {
    const f = Math.max(0, Math.min(this.chart.finish, Math.round(from)));
    const t = Math.max(0, Math.min(this.chart.finish, Math.round(to)));
    this.anchor = f;
    this.select(t);
  }

  /** 범위(없으면 선택 타일 하나) */
  private rangeOrSel(): [number, number] {
    return this.range() ?? [this.sel, this.sel];
  }

  private copySel(cut = false): void {
    const [a, b] = this.rangeOrSel();
    const c = copyRange(this.level, a, b);
    if (!c) {
      toast('0번 타일은 복사할 수 없어요 — 1번 타일부터 골라 주세요', 3000);
      return;
    }
    this.clip = c;
    if (cut) {
      const r = deleteRange(this.level, a, b);
      this.anchor = null;
      this.commit(r.level, r.sel);
      toast(`타일 ${c.angles.length}개 잘라냈어요 — 붙일 타일을 고르고 Ctrl+V`, 3000);
    } else {
      toast(`타일 ${c.angles.length}개 복사 (이벤트 ${c.actions.length}개) — 붙일 타일을 고르고 Ctrl+V`, 3000);
      this.renderSide();
    }
  }

  private pasteClip(): void {
    if (!this.clip) {
      toast('복사한 타일이 없어요 — 범위를 고르고 Ctrl+C', 3000);
      return;
    }
    const r = pasteAfter(this.level, this.sel, this.clip);
    this.anchor = r.from;
    this.commit(r.level, r.to);
    this.ensureVisible();
    toast(`타일 ${r.from}~${r.to}에 붙였어요 — 되돌리기 Ctrl+Z`, 3000);
  }

  private deleteSel(): void {
    const rg = this.range();
    if (!rg) {
      this.removeTile();
      return;
    }
    const r = deleteRange(this.level, rg[0], rg[1]);
    this.anchor = null;
    this.commit(r.level, r.sel);
    this.ensureVisible();
  }

  private mirrorSel(axis: 'h' | 'v'): void {
    const [a, b] = this.rangeOrSel();
    if (Math.max(a, b) < 1) return;
    this.commit(mirrorRange(this.level, a, b, axis));
    toast(`${axis === 'h' ? '좌우' : '상하'}로 뒤집었어요 (범위 안 박자는 그대로 — 회전 반전 자동) · 되돌리기 Ctrl+Z`, 3500);
  }

  /** 범위(없으면 선택 타일) 모양을 통째로 돌리기 (+ 반시계) */
  private rotateSel(deg: number): void {
    const [a, b] = this.rangeOrSel();
    if (Math.max(a, b) < 1) {
      toast('0번 타일은 들어오는 방향이 없어 돌릴 수 없어요 — 1번 타일부터 골라 주세요', 3000);
      return;
    }
    const next = rotateRange(this.level, a, b, deg);
    if (next === this.level) return;
    this.commit(next);
    this.ensureVisible();
    toast(`타일 ${Math.max(1, Math.min(a, b))}~${Math.max(a, b)}: ${deg > 0 ? '반시계' : '시계'} ${Math.abs(deg)}° 돌렸어요 (범위 안 박자 그대로) · 되돌리기 Ctrl+Z`, 3000);
  }

  // ───────────── 보관함 (복사한 타일 묶음을 저장해 다른 레벨에서도) ─────────────

  private clips: SavedClip[] = loadClips();

  private async saveClip(): Promise<void> {
    // 복사한 게 없으면 지금 범위를 복사해서 저장
    if (!this.clip || this.range()) {
      const [a, b] = this.rangeOrSel();
      const c = copyRange(this.level, a, b);
      if (!c) {
        toast('저장할 타일이 없어요 — 1번 타일부터 범위를 골라 주세요', 3000);
        return;
      }
      this.clip = c;
    }
    const clip = this.clip;
    const name = await promptBox('보관함에 저장', `타일 ${clip.angles.length}개 · 이벤트 ${clip.actions.length}개 — 이름을 정해 주세요`, `패턴 ${this.clips.length + 1}`, '저장');
    if (!name) return;
    const next = [{ id: newClipId(), name, at: Date.now(), clip: JSON.parse(JSON.stringify(clip)) as TileClip }, ...this.clips];
    if (!storeClips(next)) {
      toast('기기 저장 공간이 모자라 저장하지 못했어요 — 안 쓰는 묶음을 지우거나 파일로 내보내 주세요', 4500);
      return;
    }
    this.clips = next;
    toast(`보관함에 '${name}' 저장 — 다른 레벨에서도 범위 탭에서 불러올 수 있어요`, 3500);
    this.renderSide();
  }

  private pasteSaved(c: SavedClip): void {
    this.clip = JSON.parse(JSON.stringify(c.clip)) as TileClip;
    this.pasteClip();
  }

  private async renameClip(c: SavedClip): Promise<void> {
    const name = await promptBox('이름 바꾸기', '', c.name, '바꾸기');
    if (!name) return;
    const next = this.clips.map((x) => (x.id === c.id ? { ...x, name } : x));
    if (storeClips(next)) this.clips = next;
    this.renderSide();
  }

  private async deleteClip(c: SavedClip): Promise<void> {
    if (!(await confirmBox('보관함에서 지우기', `'${c.name}'을(를) 지울까요?`, '지우기'))) return;
    const next = this.clips.filter((x) => x.id !== c.id);
    if (storeClips(next)) this.clips = next;
    this.renderSide();
  }

  private async exportClips(): Promise<void> {
    if (!this.clips.length) return;
    const r = await download(`orbit-library${CLIP_FILE_EXT}`, clipsToText(this.clips), 'application/json');
    this.reportSave(r);
  }

  private async importClips(files: File[]): Promise<void> {
    const f = files[0];
    if (!f) return;
    let list: SavedClip[] | null = null;
    try {
      list = clipsFromText(await f.text());
    } catch (e) {
      await alertBox('파일을 읽지 못했어요', fileReadError(e, f.name));
      return;
    }
    if (!list) {
      toast('보관함 파일이 아니에요 (.orbit-clips.json)', 3500);
      return;
    }
    // 같은 id는 새 것으로 바꿔 넣는다
    const ids = new Set(list.map((c) => c.id));
    const next = [...list, ...this.clips.filter((c) => !ids.has(c.id))];
    if (!storeClips(next)) {
      toast('기기 저장 공간이 모자라 가져오지 못했어요', 4000);
      return;
    }
    this.clips = next;
    toast(`보관함에 ${list.length}개 가져왔어요`, 3000);
    this.renderSide();
  }

  private clipLibrary(): HTMLElement {
    const btn = (label: string, title: string, fn: () => void, cls = '') => h('button', { class: `btn small ${cls}`, title, onclick: fn }, label);
    const imp = fileButton('파일에서 가져오기', { accept: '.json,application/json', cls: 'small' }, (f) => void this.importClips(f));
    const list = this.clips.map((c) =>
      h(
        'div',
        { class: 'clip-item' },
        h(
          'div',
          { class: 'grow' },
          h('div', { class: 'clip-name' }, c.name),
          h('div', { class: 'dim', style: 'font-size:11px' }, `타일 ${c.clip.angles.length}개 · 이벤트 ${c.clip.actions.length}개 · ${new Date(c.at).toLocaleDateString()}`),
        ),
        btn('붙여넣기', `선택 타일(${this.sel}) 뒤에 붙여요`, () => this.pasteSaved(c), 'primary'),
        btn('✎', '이름 바꾸기', () => void this.renameClip(c)),
        btn('✕', '보관함에서 지우기', () => void this.deleteClip(c), 'danger'),
      ),
    );
    return h(
      'div',
      { class: 'col', style: 'gap:6px' },
      h(
        'div',
        { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
        btn(this.range() ? '범위를 보관함에 저장' : this.clip ? '복사한 것을 보관함에 저장' : '선택 타일을 보관함에 저장', '저장한 묶음은 이 기기에 남아 다른 레벨에서도 붙여 넣을 수 있어요', () => void this.saveClip(), 'cool'),
      ),
      ...(list.length ? list : [h('div', { class: 'dim', style: 'font-size:12px' }, '저장한 묶음이 없어요. 범위를 고르고 위 버튼으로 저장하세요.')]),
      h(
        'div',
        { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
        this.clips.length ? btn('파일로 내보내기', '보관함 전체를 파일로 (다른 기기로 옮기기)', () => void this.exportClips()) : null,
        imp,
      ),
    );
  }

  private addToSel(type: ActionType): void {
    const [a, b] = this.rangeOrSel();
    this.commit(addToRange(this.level, a, b, (f) => defaultAction(type, f, this.chart.finish)));
    toast(`타일 ${a}~${b}마다 ${ACTION_LABEL[type]} 넣었어요 (${b - a + 1}개)`, 3000);
  }

  private toggleAction(type: ActionType): void {
    const idx = this.level.actions.findIndex((a) => a.floor === this.sel && a.type === type);
    if (idx >= 0) this.commit(removeAction(this.level, idx));
    else this.commit(addAction(this.level, defaultAction(type, this.sel, this.chart.finish)));
  }

  // ───────────────────────── 녹화 ─────────────────────────

  private async startRecording(): Promise<void> {
    if (this.recording) return;
    const buf = await loadPackageAudio(this.pkg);
    await this.eng.resume();
    const tile = this.chart.tiles[this.sel];
    const beat = 60 / tile.bpm;
    const songStart = tile.time - 4 * beat;
    this.eng.cancelScheduled();
    // 곡 시각은 재생 속도와 무관하게 계산되므로 느리게 들어도 박 간격은 원래 곡 기준
    this.eng.play(buf, songStart, this.level.settings.pitch * this.recSpeed, this.level.settings.volume, 0.1, bandGains(this.bandState));
    for (let k = 4; k >= 1; k--) this.sfx.tick(this.eng.ctxTimeForSong(tile.time - k * beat), k === 1);
    this.markUndo();
    const base = this.recOverwrite && this.sel < this.level.path.length ? truncateAfter(this.level, this.sel) : cloneLevel(this.level);
    if (base !== this.level && this.recOverwrite) {
      this.level = base;
      this.rebuild();
    }
    const bc = compileChart(base);
    const bt = bc.tiles[this.sel];
    this.recording = {
      base,
      baseSel: this.sel,
      presses: [],
      mode: this.recMode,
      baseTile: { time: bt.time, bpm: bt.bpm, dir: bt.dir, start: bt.start },
      existing: bc.tiles.slice(0, this.sel + 1).map((t) => ({ x: t.x, y: t.y })),
    };
    this.redoStack.clear();
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.renderSide();
  }

  private recordPress(ts: number): void {
    const r = this.recording!;
    const t = this.eng.songTimeAtPerf(ts) - ((settings.inputOffset + deviceOffsetMs()) / 1000) * this.eng.currentPitch;
    const base = r.baseTile;
    // 동타(두 키를 함께)도 받는다 — 예전엔 30ms 안의 두 번째 키를 버려 동타가 입력되지 않았다
    if (r.mode !== 'smart') {
      const prev = r.presses.length ? r.presses[r.presses.length - 1] : base.time;
      if (t - prev < 0.03) return;
    }
    r.presses.push(t);
    this.sfx.hit();
    this.applyRecording(true);
  }

  /** 지금까지 누른 시각으로 녹화 구간을 다시 만든다. quick = 녹화 중 (정리 모드는 한 가지만 계산). */
  private applyRecording(quick: boolean): void {
    const r = this.recording!;
    const base = r.baseTile;
    let lv = r.base;
    let s = r.baseSel;
    if (r.mode === 'smart') {
      // 정리: 박자 단위로 맞추고, 속도 변경·회전 방향으로 길을 펴고, 이미 있는 타일·지나온 길 위로 지나가지 않게
      // 60ms 안에 함께 누른 키 = 동타 (미드스핀)
      const gaps = quantizeRecord(r.presses.map((p) => ((p - base.time) * base.bpm) / 60), 0.1, (0.06 * base.bpm) / 60);
      const plan = planRecording(gaps, { bpm: base.bpm, dir: base.dir, heading: base.start - 180, existing: r.existing, quick, allow: this.recAllow });
      for (const a of plan.angles) {
        const x = insertTileAfter(lv, s, a);
        lv = x.level;
        s = x.sel;
      }
      for (const a of plan.actions) lv = addAction(lv, { ...a, floor: r.baseSel + a.floor });
      r.overlaps = plan.overlaps;
    } else {
      const intervals = r.presses.map((p, i) => p - (i === 0 ? base.time : r.presses[i - 1]));
      const res = recordToAngles(intervals, base.bpm, base.start, base.dir, r.mode);
      for (const a of res.angles) {
        const x = insertTileAfter(lv, s, a);
        lv = x.level;
        s = x.sel;
      }
      for (const k of res.twirls) lv = addAction(lv, { floor: r.baseSel + k, type: 'Twirl' });
    }
    this.level = lv;
    this.sel = s;
    this.rebuild();
    this.ensureVisible();
  }

  // ───────────────────────── 음악 맞추기 ─────────────────────────

  /** 선택 타일 2박 전부터 음악 + 각 hitTime에 타격음. */
  private async startPreview(): Promise<void> {
    if (this.previewing || this.recording) return;
    const buf = await loadPackageAudio(this.pkg);
    await this.eng.resume();
    const tile = this.chart.tiles[this.sel];
    const songStart = tile.time - (2 * 60) / tile.bpm;
    await this.sfx.ready();
    this.eng.cancelScheduled();
    this.eng.play(buf, songStart, this.level.settings.pitch, this.level.settings.volume, 0.1, bandGains(this.bandState));
    // 타격음은 몇 초 앞까지만 예약하고 프레임마다 이어서 (예전: 120초치를 한꺼번에 — 처음 듣기에서 소리가 깨졌다)
    this.previewNext = this.sel;
    this.previewUntil = songStart + 120;
    this.previewLast = NaN;
    this.previewing = true;
    this.schedulePreviewHits();
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.renderSide();
  }

  /** 악기별 보기·듣기 상태를 바꾸고 기억·반영 (재생 중이면 바로 들린다) */
  private setBands(fn: (st: BandState) => void): void {
    fn(this.bandState);
    try {
      localStorage.setItem('orbit.editor.bands', JSON.stringify(this.bandState));
    } catch {
      /* 저장 못 해도 이번엔 그대로 */
    }
    this.wave.bands = this.bandState;
    if (this.previewing || this.recording) this.eng.setBandMix(bandGains(this.bandState));
    this.renderBands();
    this.renderSide();
    this.wave.draw();
  }

  /** 타임라인 오른쪽 위: '악기별' 켜기 + 줄마다 보기·소리·이것만 듣기 */
  private renderBands(): void {
    const st = this.bandState;
    const bar = this.bandBar;
    bar.replaceChildren();
    bar.append(
      h(
        'button',
        {
          class: `btn small${st.split ? ' on' : ''}`,
          title: '음원을 음역대(대략 악기 묶음)로 나눠 줄마다 보기 — 진짜 악기 분리가 아니라 주파수 대역이라 같은 음역 악기는 섞인다',
          onclick: () => this.setBands((b) => (b.split = !b.split)),
        },
        st.split ? (this.bandBusy ? '악기별 (나누는 중…)' : '악기별 ▾') : '악기별',
      ),
    );
    if (!st.split) {
      // 접어 둬도 소리를 꺼 둔 게 있으면 알려 준다
      const g = bandGains(st);
      if (g) bar.append(h('span', { class: 'ed-bands-note' }, st.solo >= 0 ? `${BANDS[st.solo].name}만 듣는 중` : '꺼 둔 음역 있음'));
      return;
    }
    BANDS.forEach((b, i) => {
      const silent = st.solo >= 0 ? st.solo !== i : st.mute[i];
      bar.append(
        h(
          'span',
          { class: `ed-band${st.show[i] ? '' : ' hidden'}`, style: `--band:${b.color}`, title: `${b.name}: ${b.hint}` },
          h('button', { class: 'ed-band-name', title: '이 줄 보이기/숨기기', onclick: () => this.setBands((x) => (x.show[i] = !x.show[i])) }, (st.show[i] ? '● ' : '○ ') + b.name),
          h('button', { class: `ed-band-btn${silent ? ' off' : ''}`, title: '소리 켜기/끄기', onclick: () => this.setBands((x) => (x.mute[i] = !x.mute[i])) }, st.mute[i] ? '🔇' : '🔊'),
          h('button', { class: `ed-band-btn${st.solo === i ? ' on' : ''}`, title: '이것만 듣기 (다시 누르면 풀기)', onclick: () => this.setBands((x) => (x.solo = x.solo === i ? -1 : i)) }, 'S'),
        ),
      );
    });
    if (bandGains(st)) bar.append(h('button', { class: 'ed-band-btn', title: '모두 듣기', onclick: () => this.setBands((x) => { x.solo = -1; x.mute = x.mute.map(() => false); }) }, '모두'));
  }

  private previewNext = 0;
  private previewUntil = 0;
  private previewLast = NaN;
  /** 미리 듣기 타격음: 지금 곡 시각 3초 앞까지 예약 */
  /**
   * 지금 귀에 들리는 곡 시각: 출력 지연(기기 오프셋 — 블루투스면 0.2초쯤)만큼 늦고, 화면 미세값만큼 당김.
   * 게임 화면과 같은 규칙 (game.ts 렌더 시각). 예전엔 재생 위치 선이 들리는 소리보다 그만큼 앞서 갔다.
   */
  private heardTime(): number {
    return this.eng.songTime() + ((settings.visualOffset - deviceOffsetMs()) / 1000) * this.eng.currentPitch;
  }

  private schedulePreviewHits(): void {
    if (!this.previewing) return;
    const horizon = Math.min(this.previewUntil, this.eng.songTime() + 3);
    const times = this.chart.times;
    while (this.previewNext <= this.chart.finish && times[this.previewNext] < horizon) {
      const t = times[this.previewNext++];
      // 같은 시각(미드스핀 등)은 한 번만
      if (t === this.previewLast) continue;
      this.previewLast = t;
      this.sfx.hit(this.eng.ctxTimeForSong(t), true);
    }
  }

  private stopPreview(): void {
    if (!this.previewing) return;
    this.previewing = false;
    this.eng.stop();
    this.eng.cancelScheduled();
    this.wave.playhead = null;
    this.wave.draw();
    this.renderSide();
  }

  private runEstimate(): void {
    const buf = this.pkg.synthesized ? null : this.pkg.buffer;
    if (!buf) {
      this.estimateMsg = '먼저 음원을 선택하세요.';
      this.renderSide();
      return;
    }
    this.estimate = null;
    this.estimateMsg = 'BPM · 첫 박 찾는 중…';
    this.renderSide();
    // 긴 곡은 1~2초 걸린다 — 안내를 먼저 그리고 계산
    setTimeout(() => {
      if (this.pkg.buffer !== buf) return;
      const r = findSongTempo(toMono(buf), buf.sampleRate);
      this.estimate = r ? { bpm: r.bpm, offset: r.offset, confidence: r.confidence } : null;
      this.estimateMsg = r
        ? `추정: ${r.bpm} BPM · 첫 박 ${r.offset.toFixed(3)}초 (소리가 처음 나는 박). 박이 너무 빠르거나 느리면 ×2·×½, 첫 박이 이르면 '+1박'으로 옮기세요.`
        : '박을 찾지 못했습니다 (너무 짧거나 조용한 음원).';
      this.renderSide();
    }, 30);
  }

  private applyTempo(bpm: number, offset?: number): void {
    const lv = cloneLevel(this.level);
    lv.settings.bpm = bpm;
    if (offset !== undefined) {
      // 첫 박 = 0번 타일 시각 (원작 offset과 같다 — 사람 맵도 소리가 처음 나는 박에 둔다).
      // 예전엔 카운트다운 자리를 둔다고 1초 뒤로 밀었는데, 게임은 곡 앞(음수 시각)부터 재생해 카운트다운을 넣으므로 필요 없다.
      lv.settings.offset = Math.round(Math.max(0, offset) * 1000) / 1000;
    }
    this.commit(lv);
  }

  private tap(): void {
    const now = performance.now() / 1000;
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2) this.taps = [];
    this.taps.push(now);
    if (this.taps.length > 16) this.taps.shift();
    this.tapBpm = tapTempo(this.taps);
    this.renderSide();
  }

  private nudgeOffset(sec: number): void {
    const lv = cloneLevel(this.level);
    lv.settings.offset = Math.round((lv.settings.offset + sec) * 1000) / 1000;
    this.commit(lv);
  }

  /** 음원 리듬으로 타일 자동 생성 (레벨 설정의 색·제목은 유지, 길·이벤트는 교체). */
  private async generate(ask = true): Promise<void> {
    const buf = this.pkg.synthesized ? null : this.pkg.buffer;
    if (!buf) {
      void alertBox('음원이 없습니다', ['위의 "음원 선택"으로 곡을 먼저 고르세요.']);
      return;
    }
    if (ask && this.level.path.length > 4 && !(await confirmBox('타일 자동 생성', '지금 있는 타일과 이벤트를 모두 바꿉니다. (실행 취소로 되돌릴 수 있습니다)', '생성'))) return;
    const s = this.level.settings;
    const title = this.level.meta.title === '제목 없음' ? s.songFile.replace(/\.[^.]+$/, '') : this.level.meta.title;
    // 악기별에서 꺼 둔 음역(🔊 끔·S 이것만 듣기)은 빼고 만든다. 박(BPM·첫 박)은 킥이 중요해서 원래 소리 전체로 찾는다.
    const gains = bandGains(this.bandState);
    let samples = toMono(buf);
    let rate = buf.sampleRate;
    let tempo: { bpm: number; offset: number } | null = this.autoUseCurrent ? { bpm: s.bpm, offset: s.offset } : null;
    let without = '';
    if (gains) {
      const busy = statusToast('꺼 둔 음역을 빼는 중…');
      try {
        if (!tempo) {
          const t = findSongTempo(samples, rate);
          if (t) tempo = { bpm: t.bpm, offset: t.offset };
        }
        samples = await mixBands(buf, gains);
        rate = 22050;
        without = BANDS.filter((_, i) => !(gains[i] > 0)).map((b) => b.name).join('·');
      } catch (e) {
        console.warn('[ORBIT] 음역 빼기 실패 — 원래 소리로 만듦', e);
      } finally {
        busy.close();
      }
    }
    const r = autoChart(samples, rate, {
      pgu: this.autoDiff,
      title,
      songFile: s.songFile,
      ...(tempo ? tempo : {}),
      effects: this.autoFx,
    });
    if (!r) {
      void alertBox('자동 생성 실패', ['박을 찾지 못했습니다. BPM·offset을 직접 맞춘 뒤 "현재 BPM·첫 박 사용"을 켜고 다시 시도하거나, 녹화 모드를 쓰세요.']);
      return;
    }
    const lv = cloneLevel(this.level);
    lv.path = r.level.path;
    lv.actions = r.level.actions;
    lv.settings.bpm = r.level.settings.bpm;
    lv.settings.offset = r.offset;
    lv.settings.startDirection = r.level.settings.startDirection;
    // 연출을 넣으면 그 팔레트의 트랙·배경 색으로 (트랙 색 바꾸기 이벤트가 이 색에서 시작한다)
    if (this.autoFx) {
      lv.settings.trackColor = r.level.settings.trackColor;
      lv.settings.bgColor = r.level.settings.bgColor;
    }
    lv.meta = { ...lv.meta, title, difficulty: r.level.meta.difficulty, pgu: r.level.meta.pgu ?? lv.meta.pgu, previewStart: lv.meta.previewStart || r.level.meta.previewStart };
    this.estimate = { bpm: r.bpm, offset: r.offset, confidence: 1 };
    this.estimateMsg = `자동 생성: ${r.bpm} BPM · 타일 ${r.tiles}개`;
    this.commit(lv, 0);
    this.centerOn(0, 0.6);
    toast(`타일 ${r.tiles}개를 만들었습니다${without ? ` (${without} 빼고)` : ''} — Space로 플레이테스트`, 3500);
  }

  private musicSection(): HTMLElement {
    const hasSong = !this.pkg.synthesized && !!this.pkg.buffer;
    const beat = 60 / this.level.settings.bpm;
    const est = this.estimate;
    return h(
      'div',
      { class: 'col' },
      h('h3', null, '음악 맞추기'),
      h(
        'div',
        { class: 'form' },
        h('label', null, '음원'),
        h('span', { class: hasSong ? '' : 'dim', style: 'word-break:break-all' }, hasSong ? this.level.settings.songFile : '없음 — 위의 "음원 선택"'),
        h('label', null, '타일 자동 생성'),
        h(
          'div',
          { class: 'col', style: 'gap:6px' },
          h(
            'div',
            { class: 'row', style: 'flex-wrap:nowrap' },
            (() => {
              const sel = h(
                'select',
                {
                  id: 'auto-diff',
                  onchange: () => {
                    this.autoDiff = Number(sel.value);
                    try {
                      localStorage.setItem('orbit.editor.autoPgu', String(this.autoDiff));
                    } catch {
                      /* 저장 못 해도 괜찮음 */
                    }
                  },
                  title: '자동 생성 난이도 (PGU)',
                },
                ...AUTO_PGU_STEPS.map((n) => h('option', { value: String(n) }, pguLabel(n) ?? String(n))),
              );
              sel.value = String(this.autoDiff);
              return sel;
            })(),
            h('button', { class: 'btn small cool', disabled: !hasSong, onclick: () => void this.generate() }, '생성'),
          ),
          (() => {
            const g = bandGains(this.bandState);
            if (!g) return null;
            const off = BANDS.filter((_, i) => !(g[i] > 0)).map((b) => b.name).join('·');
            return h('span', { class: 'dim', style: 'font-size:12px' }, `악기별에서 꺼 둔 ${off}은(는) 빼고 만들어요 (박은 원래 소리로 찾음)`);
          })(),
          h(
            'label',
            { class: 'row dim', style: 'font-size:12px' },
            h('input', { type: 'checkbox', id: 'auto-cur', checked: this.autoUseCurrent, onchange: (e: Event) => (this.autoUseCurrent = (e.target as HTMLInputElement).checked) }),
            '현재 BPM·첫 박 사용',
          ),
          h(
            'label',
            { class: 'row dim', style: 'font-size:12px', title: '곡의 인트로·빌드업·드랍을 찾아 카메라·번쩍임·트랙 색·빛 번짐을 자동으로 넣습니다' },
            h('input', {
              type: 'checkbox',
              id: 'auto-fx',
              checked: this.autoFx,
              onchange: (e: Event) => {
                this.autoFx = (e.target as HTMLInputElement).checked;
                try {
                  localStorage.setItem('orbit.editor.autoFx', this.autoFx ? '1' : '0');
                } catch {
                  /* 저장 못 해도 이번엔 적용 */
                }
              },
            }),
            '연출도 넣기 (카메라·번쩍임·색)',
          ),
        ),
        h('label', null, '자동 추정'),
        h('button', { class: 'btn small', disabled: !hasSong, onclick: () => this.runEstimate() }, 'BPM · 첫 박 찾기'),
        this.estimateMsg ? h('label', null, '') : null,
        this.estimateMsg
          ? h(
              'div',
              { class: 'col', style: 'gap:6px' },
              h('span', { class: 'dim' }, this.estimateMsg),
              est
                ? h(
                    'div',
                    { class: 'row' },
                    h('button', { class: 'btn small cool', onclick: () => this.applyTempo(est.bpm, est.offset) }, '적용'),
                    // 같은 곡도 맵마다 BPM을 두 배·절반으로 잡는다 (사람 맵: 159 곡을 317.85로, 195 곡을 97.5로) — 첫 박은 그대로
                    h('button', { class: 'btn small', title: '박을 두 배로 (빠른 곡을 촘촘하게)', onclick: () => this.applyTempo(Math.round(est.bpm * 2000) / 1000, est.offset) }, `×2 (${Math.round(est.bpm * 2 * 100) / 100})`),
                    h('button', { class: 'btn small', title: '박을 절반으로', onclick: () => this.applyTempo(Math.round(est.bpm * 500) / 1000, est.offset) }, `×½ (${Math.round(est.bpm * 50) / 100})`),
                  )
                : null,
            )
          : null,
        h('label', null, '탭 템포'),
        h(
          'div',
          { class: 'row', style: 'flex-wrap:nowrap' },
          h('button', { class: 'btn small', onclick: () => this.tap(), title: '박에 맞춰 여러 번 클릭' }, `탭 (${this.taps.length})`),
          h('span', { class: 'dim' }, this.tapBpm ? `${this.tapBpm} BPM` : '4번 이상'),
          this.tapBpm ? h('button', { class: 'btn small', onclick: () => this.applyTempo(this.tapBpm!) }, '적용') : null,
        ),
        h('label', null, 'offset 미세'),
        h(
          'div',
          { class: 'row' },
          h('button', { class: 'btn small', onclick: () => this.nudgeOffset(-0.01) }, '−10ms'),
          h('button', { class: 'btn small', onclick: () => this.nudgeOffset(0.01) }, '+10ms'),
          h('button', { class: 'btn small', onclick: () => this.nudgeOffset(-beat) }, '−1박'),
          h('button', { class: 'btn small', onclick: () => this.nudgeOffset(beat) }, '+1박'),
        ),
        h('label', null, '박 확인'),
        this.previewing
          ? h('button', { class: 'btn small danger', onclick: () => this.stopPreview() }, '■ 정지 (Esc)')
          : h('button', { class: 'btn small', onclick: () => void this.startPreview() }, '▶ 타격음과 함께 듣기'),
      ),
    );
  }

  private stopRecording(render = true): void {
    if (!this.recording) return;
    const r = this.recording;
    // 정리 모드: 끝나면 여러 방식으로 다시 배치해 가장 덜 겹치고 덜 번잡한 길로
    if (r.mode === 'smart' && r.presses.length) {
      this.applyRecording(false);
      if (r.overlaps) toast(`녹화한 길이 다른 타일과 ${r.overlaps}군데 가까워요 — 그 부분을 다시 녹화하거나 회전 방향을 바꿔 보세요.`, 6000);
    }
    this.recording = null;
    this.eng.stop();
    this.eng.cancelScheduled();
    this.wave.playhead = null;
    if (render) {
      this.rebuild();
      this.wave.draw();
    }
  }

  // ───────────────────────── 파일 ─────────────────────────

  private fileBase(): string {
    return (this.level.meta.title || 'level').replace(/[\\/:*?"<>|\s]+/g, '_');
  }

  private async saveJson(): Promise<void> {
    this.reportSave(await download(`${this.fileBase()}.orbit.json`, serializeLevel(this.level), 'application/json'));
  }

  private async exportZipFile(): Promise<void> {
    this.reportSave(await download(`${this.fileBase()}.zip`, exportZip(this.pkg), 'application/zip'));
    const n = new Set(this.pkg.blobs?.values() ?? []).size;
    if (n) toast(`큰 파일 ${n}개(배경 동영상·큰 묶음의 그림)는 메모리 때문에 zip에 넣지 않았어요 — 원래 zip을 같이 보관해 주세요.`, 6000);
  }

  private reportSave(r: SaveResult): void {
    if (r === 'failed') void alertBox('저장할 수 없습니다', ['이 화면에서는 파일 저장이 허용되지 않았습니다. 잠시 후 다시 시도하세요.']);
  }

  /** 곡 작곡 + 레벨 생성으로 편집 중인 레벨을 교체. */
  private async generateSongLevel(): Promise<void> {
    if (this.level.path.length > 4 && !(await confirmBox('음악 자동 생성', '지금 레벨을 새 곡과 자동 생성 타일로 바꿉니다. (실행 취소로 레벨은 되돌릴 수 있지만 곡은 새 곡으로 바뀝니다)', '계속'))) return;
    const pkg = await openSongGenerator();
    if (!pkg) return;
    pkg.id = newPackageId('edit');
    editing = pkg;
    this.pkg = pkg;
    this.commit(pkg.level, 0);
    this.wave.buffer = pkg.buffer ?? null;
    this.wave.draw();
    this.centerOn(0, 0.6);
  }

  private async loadFiles(files: FileList | File[]): Promise<void> {
    // 레벨 파일 없이 그림·영상만 고르면 지금 레벨에 파일을 더한다 (빠진 장식 그림 채우기)
    const st = statusToast('파일 여는 중…');
    try {
      const picked = await filesFromList(files, (m) => st.set(m));
      st.close();
      if (!hasLevelFile(picked)) {
        this.addFiles(picked);
        return;
      }
      const pkg = packageFromFiles(picked);
      // 같은 원작 레벨인데 지금 레벨이 이벤트·장식이 더 많으면 (고른 zip의 레벨이 예전 버전) 레벨은 두고 파일만 더한다
      const size = (lv: LevelData) => lv.actions.length + (lv.decorations?.length ?? 0);
      if (this.pkg.imported === 'adofai' && pkg.level.path.length === this.level.path.length && size(pkg.level) < size(this.level)) {
        this.addFiles(picked);
        toast('고른 묶음의 레벨이 지금 레벨보다 예전 버전이라, 레벨은 그대로 두고 그림·음원만 더했어요.', 6000);
        return;
      }
      pkg.id = newPackageId('edit');
      editing = pkg;
      this.pkg = pkg;
      editedSinceLoad = false;
      this.markUndo();
      this.level = pkg.level;
      this.sel = 0;
      this.rebuild();
      const b = await loadPackageAudio(pkg);
      this.wave.buffer = pkg.synthesized ? null : b;
      this.wave.draw();
      this.centerOn(0, 0.8);
      if (pkg.warnings.length) await alertBox('불러오기 경고', pkg.warnings);
    } catch (e) {
      st.close();
      await alertBox('불러올 수 없습니다', e instanceof PackageError ? e.details : fileReadError(e));
    }
  }

  private addFiles(picked: Map<string, Uint8Array>): void {
    const before = levelFileNames(this.pkg).filter((n) => !findFile(this.pkg.files, n)).length;
    addLooseFiles(this.pkg, picked);
    const n = [...picked.keys()].filter((k) => !k.endsWith('/') && !k.includes('__MACOSX')).length;
    const after = levelFileNames(this.pkg).filter((n) => !findFile(this.pkg.files, n)).length;
    savedFilesId = null; // 파일 묶음이 바뀌었으니 다시 저장
    this.rebuild();
    toast(
      before > after
        ? `파일 ${n}개를 더했어요 — 빠진 그림 ${before}개 → ${after}개`
        : `파일 ${n}개를 더했지만 이 레벨이 쓰는 그림이 아니에요 (빠진 그림 ${after}개)`,
      5000,
    );
  }

  /** 묶음에 원작 레벨 파일이 여러 개면 고르는 칸 (레벨 설정) */
  private adofaiPicker(): HTMLElement[] {
    const names = adofaiNames(this.pkg.files);
    if (names.length < 2) return [];
    const sel = h('select', {
      onchange: () => void this.switchAdofai(sel.value),
    }) as HTMLSelectElement;
    for (const n of names) sel.append(h('option', { value: n, selected: n === this.pkg.source }, n));
    return [h('label', null, '원작 레벨 파일'), sel];
  }

  private async switchAdofai(name: string): Promise<void> {
    if (!(await confirmBox('원작 레벨 파일 바꾸기', `'${name}'로 다시 변환합니다. 지금 레벨에서 고친 내용은 사라져요 (실행 취소로 되돌릴 수 있어요).`, '바꾸기'))) {
      this.renderSide();
      return;
    }
    try {
      const pkg = packageFromAdofaiFile(this.pkg.files, name, newPackageId('edit'));
      editing = pkg;
      this.pkg = pkg;
      editedSinceLoad = false;
      savedFilesId = null;
      this.markUndo();
      this.level = pkg.level;
      this.sel = 0;
      this.rebuild();
      const b = await loadPackageAudio(pkg);
      this.wave.buffer = pkg.synthesized ? null : b;
      this.wave.draw();
      this.centerOn(0, 0.8);
      toast(`'${name}'로 바꿨어요`, 3000);
    } catch (e) {
      await alertBox('바꿀 수 없습니다', e instanceof PackageError ? e.details : [(e as Error).message]);
    }
  }

  private async loadSong(files: FileList | File[]): Promise<void> {
    let f = files[0];
    if (!f) return;
    warnIfHuge(f);
    try {
      const inner = await songFromZip(f);
      if (inner) f = inner;
      else if (f.name.toLowerCase().endsWith('.zip')) {
        await this.loadFiles([f]);
        return;
      }
    } catch (e) {
      await alertBox('파일을 열 수 없습니다', e instanceof PackageError ? e.details : fileReadError(e, f.name));
      return;
    }
    let data: Uint8Array;
    try {
      data = new Uint8Array(await f.arrayBuffer());
    } catch (e) {
      await alertBox('파일을 열 수 없습니다', fileReadError(e, f.name));
      return;
    }
    try {
      const buf = await this.eng.decode(data.buffer.slice(0) as ArrayBuffer);
      this.pkg.files.set(f.name, data);
      const lv = cloneLevel(this.level);
      lv.settings.songFile = f.name;
      this.pkg.buffer = buf;
      this.pkg.synthesized = false;
      this.commit(lv);
      this.pkg.buffer = buf;
      this.pkg.synthesized = false;
      this.wave.buffer = buf;
      this.wave.draw();
      this.estimate = null;
      // 음원을 넣어도 타일은 자동으로 만들지 않는다 — '생성'을 눌렀을 때만 (사용자: 직접 맵을 만들려는데 바로 채보가 깔렸다).
      // BPM·첫 박만 찾아 두고, 빈 레벨이면 어떻게 하는지 알려 준다.
      this.runEstimate();
      if (this.level.path.length <= 4 && this.level.actions.length === 0) toast("음원을 넣었어요. '음악' 탭에서 BPM·첫 박을 맞추고, 자동 채보가 필요하면 '생성'을 누르세요.", 5000);
    } catch {
      await alertBox('음원을 읽을 수 없습니다', [decodeErrorMessage(f.name)]);
    }
  }

  /** 채보에 맞춰 노래 만들기: 장르를 고르면 타일 치는 순간마다 멜로디가 나오는 곡을 합성해 이 레벨의 음원으로 넣는다. */
  /** 연출만 꾸미기: 타일·박자는 그대로, 음원의 곡 구조에 맞춰 연출 이벤트만 넣는다 (되돌리기 가능). */
  private async decorateFx(): Promise<void> {
    const buf = this.pkg.synthesized ? null : this.pkg.buffer;
    if (!buf) {
      void alertBox('음원이 없습니다', ['연출은 곡의 흐름(인트로·빌드업·드랍)을 듣고 넣어요.', '"음원·그림" 메뉴에서 곡을 먼저 넣어 주세요.']);
      return;
    }
    if (this.level.path.length < 8) {
      void alertBox('타일이 너무 적어요', ['타일을 먼저 만든 뒤 꾸며 주세요.']);
      return;
    }
    const amount = await choiceBox('연출만 꾸미기', '타일·박자는 그대로 두고 곡에 맞춰 카메라·번쩍임·트랙 색·빛 번짐을 넣어요. 얼마나 넣을까요?', [
      { value: '1', label: '보통', hint: '드랍은 강세마다 카메라 펄스, 구간마다 번쩍임' },
      { value: '0', label: '약하게', hint: '드랍의 마디 첫 박만, 번쩍임 약하게' },
      { value: '2', label: '강하게', hint: '드랍은 박마다, 벌스도 반 마디마다' },
    ]);
    if (!amount) return;
    const existing = this.level.actions.filter((a) => FX_TYPES.has(a.type)).length;
    let replace = false;
    if (existing > 0) {
      const r = await choiceBox('지금 있는 연출', `카메라·번쩍임·색·필터 같은 연출 이벤트가 ${existing}개 있어요.`, [
        { value: 'replace', label: '지우고 새로 꾸미기', hint: '장식·타일 이동·속도 변경 등은 그대로' },
        { value: 'add', label: '그대로 두고 더하기' },
      ]);
      if (!r) return;
      replace = r === 'replace';
    }
    const colors = await choiceBox('색', '트랙·배경 색은 어떻게 할까요?', [
      { value: 'keep', label: '지금 색 그대로', hint: '지금 트랙 색을 바탕으로 드랍은 밝게, 쉬는 부분은 어둡게' },
      { value: 'new', label: '어울리는 색으로 바꾸기', hint: '자동 팔레트 (트랙·배경 색이 바뀌어요)' },
    ]);
    if (!colors) return;
    toast('곡을 듣고 구간을 나누는 중…', 2000);
    await new Promise((r) => setTimeout(r, 30));
    const r = decorateLevel(this.level, toMono(buf), buf.sampleRate, { amount: Number(amount) as 0 | 1 | 2, replace, keepColors: colors === 'keep' });
    const lv = cloneLevel(this.level);
    lv.actions = r.level.actions;
    lv.settings = { ...lv.settings, trackColor: r.level.settings.trackColor, bgColor: r.level.settings.bgColor };
    this.commit(lv);
    toast(`연출 ${r.added}개를 넣었어요 (구간 ${r.sections}개${r.removed ? ` · 예전 연출 ${r.removed}개 지움` : ''}) — Ctrl+Z로 되돌릴 수 있어요`, 4500);
  }

  private async songFromChart(): Promise<void> {
    if (this.chart.finish < 4) {
      toast('타일을 몇 개 더 놓은 뒤 만들어 주세요', 3000);
      return;
    }
    const cur = this.level.settings.songFile;
    const ours = !!cur && /^orbit-(chiptune|speedcore|rhythmcore|artcore)-\d+\.wav$/.test(cur);
    if (cur && !ours && !this.pkg.synthesized && !(await confirmBox('음원 바꾸기', `지금 음원('${cur}')을 새로 만든 곡으로 바꿀까요? (실행 취소로 되돌릴 수 있어요)`, '바꾸기'))) return;
    const g = await choiceBox('채보로 노래 만들기', '만든 맵에 맞춰 곡을 만들어요. 타일을 치는 순간마다 멜로디가 나오고, 드럼·베이스·화음은 맵의 박에 맞춰요. 다시 만들면 다른 곡이 나와요.', GENRES);
    if (!g) return;
    toast('곡을 만드는 중…', 2000);
    await new Promise((r) => setTimeout(r, 30));
    const seed = Math.floor(Math.random() * 90000) + 10000;
    const sr = this.eng.ctx.sampleRate;
    const pcm = chartSong(this.chart, g, seed, sr);
    const name = `orbit-${g}-${seed}.wav`;
    // 만든 곡 파일은 바로 앞 것까지만 남긴다 (실행 취소로 한 번 돌아갈 수 있게, 용량은 아끼게)
    for (const f of [...this.pkg.files.keys()]) if (/^orbit-(chiptune|speedcore|rhythmcore|artcore)-\d+\.wav$/.test(f) && f !== cur) this.pkg.files.delete(f);
    this.pkg.files.set(name, encodeWav(pcm, sr));
    const buf = this.eng.bufferFromSamples(pcm, sr);
    const lv = cloneLevel(this.level);
    lv.settings.songFile = name;
    if (!lv.meta.artist || lv.meta.artist === '알 수 없음') lv.meta.artist = 'ORBIT 작곡';
    this.pkg.buffer = buf;
    this.pkg.synthesized = false;
    this.commit(lv);
    this.pkg.buffer = buf;
    this.pkg.synthesized = false;
    this.wave.buffer = buf;
    this.wave.draw();
    const label = GENRES.find((x) => x.value === g)!.label;
    toast(`${label} 곡을 만들어 음원으로 넣었어요 (${Math.round(pcm.length / sr)}초) — 플레이테스트로 들어 보세요. 다시 누르면 다른 곡`, 5000);
  }

  private async addImage(files: FileList | File[]): Promise<void> {
    const f = files[0];
    if (!f) return;
    try {
      this.pkg.files.set(f.name, new Uint8Array(await f.arrayBuffer()));
    } catch (e) {
      await alertBox('그림을 열 수 없습니다', fileReadError(e, f.name));
      return;
    }
    this.commit(addAction(this.level, { floor: this.sel, type: 'Background', image: f.name }));
  }

  private async newLevel(): Promise<void> {
    if (!(await confirmBox('새 레벨', '새 레벨을 만들까요? 지금 내용은 실행 취소로 되돌릴 수 있습니다.', '새로 만들기'))) return;
    editing = { id: newPackageId('edit'), level: emptyLevel(), files: new Map(), builtin: false, warnings: [] };
    this.pkg = editing;
    this.wave.buffer = null;
    this.commit(this.pkg.level, 0);
    this.centerOn(0, 0.8);
  }

  private playtest(): void {
    const r = validateLevel(this.level);
    if (!r.ok) {
      void alertBox('레벨 오류', r.errors);
      return;
    }
    this.stopRecording(false);
    const back = () => this;
    void show(new PlayScreen(this.pkg, { startFloor: Math.min(this.sel, this.chart.finish - 1), autoplay: this.autoplay, noFail: this.noFail, editorTest: true, back }));
  }

  private addToLibrary(): void {
    const r = validateLevel(this.level);
    if (!r.ok) {
      void alertBox('레벨 오류', r.errors);
      return;
    }
    library.add({ ...this.pkg, id: this.pkg.id.replace(/^edit/, 'user'), level: cloneLevel(this.level), buffer: this.pkg.synthesized ? undefined : this.pkg.buffer });
    void alertBox('추가됨', ['레벨 선택 화면에 추가했습니다 (이번 세션 동안 유지).']);
  }

  /** 모든 사람의 레벨 목록에 영구 추가 (로그인·'-MAFD' 계정 확인·온라인 올리기). */
  private async addPermanent(): Promise<void> {
    const r = validateLevel(this.level);
    if (!r.ok) {
      void alertBox('레벨 오류', r.errors);
      return;
    }
    const pkg: LevelPackage = { ...this.pkg, id: this.pkg.id.replace(/^edit/, 'user'), level: cloneLevel(this.level), buffer: this.pkg.synthesized ? undefined : this.pkg.buffer };
    const done = await addPermanently(pkg);
    if (done) library.replace(pkg.id, done);
  }

  // ───────────────────────── DOM ─────────────────────────

  /** 위쪽 메뉴 하나 (누르면 아래로 펼침, 항목을 누르거나 바깥을 누르면 닫힘) */
  private menu(label: string, items: (HTMLElement | null)[]): HTMLElement {
    const pop = h('div', { class: 'menu-pop' });
    for (const it of items) if (it) pop.append(it);
    pop.hidden = true;
    const btn = h('button', { class: 'btn small menu-btn', 'aria-haspopup': 'true' }, `${label} ▾`);
    const wrap = h('div', { class: 'ed-menu' }, btn, pop);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = pop.hidden;
      for (const p of document.querySelectorAll<HTMLElement>('.editor .menu-pop')) p.hidden = true;
      pop.hidden = !open;
    });
    // 항목을 누르면 닫는다 (파일 고르기 창은 열린 뒤에)
    pop.addEventListener('click', () => setTimeout(() => (pop.hidden = true), 0));
    return wrap;
  }

  private item(label: string, fn: () => void, title = '', cls = ''): HTMLElement {
    return h('button', { class: `menu-item ${cls}`, title, onclick: fn }, label);
  }

  private buildDom(root: HTMLElement): void {
    const pickLevel = fileButton('불러오기 (zip·.adofai·폴더 파일)', { accept: PACKAGE_ACCEPT, multiple: true, cls: 'menu-item' }, (f) => this.loadFiles(f));
    const pickSong = fileButton('음원 선택 (음악·동영상)', { accept: SONG_OR_ZIP_ACCEPT, cls: 'menu-item' }, (f) => this.loadSong(f));
    const pickImg = fileButton('배경 이미지', { accept: 'image/*', cls: 'menu-item' }, (f) => this.addImage(f));
    this.info = h('div', { class: 'info' });
    this.recBadge = h('span', { class: 'rec-badge' });
    this.side = h('div', { class: 'ed-side' });
    // 타임라인 높이: 위 가장자리를 끌어서 (기기에 기억)
    const grip = h('div', { class: 'ed-grip', title: '끌어서 타임라인 높이 조절' });
    const bottom = h('div', { class: 'ed-bottom' }, grip, this.wave.canvas, this.bandBar);
    this.wave.bands = this.bandState;
    this.wave.onBandStatus = (busy) => {
      this.bandBusy = busy;
      this.renderBands();
    };
    this.renderBands();
    const closeMenus = (e: Event) => {
      if (!(e.target as HTMLElement).closest?.('.ed-menu')) for (const p of document.querySelectorAll<HTMLElement>('.editor .menu-pop')) p.hidden = true;
    };
    document.addEventListener('pointerdown', closeMenus);
    this.offs.push(() => document.removeEventListener('pointerdown', closeMenus));
    const ed = h(
      'div',
      { class: 'editor' },
      h(
        'div',
        { class: 'ed-top' },
        h('button', { class: 'btn small', onclick: () => show(new TitleScreen()) }, '← 타이틀'),
        h('span', { class: 'title' }, '레벨 에디터'),
        this.menu('파일', [
          this.item('새로 만들기', () => void this.newLevel()),
          pickLevel,
          this.item('.orbit.json 저장 (Ctrl+S)', () => void this.saveJson()),
          this.item('zip 내보내기', () => void this.exportZipFile()),
        ]),
        this.menu('음원·그림', [
          pickSong,
          this.item('동영상 → mp3', async () => {
            const f = await openMp3Converter();
            if (f) void this.loadSong([f]);
          }),
          pickImg,
        ]),
        this.menu('자동', [
          this.item('음악 자동 생성', () => void this.generateSongLevel(), '음원에서 타일을 자동으로 만들어요'),
          this.item('채보로 노래 만들기', () => void this.songFromChart(), '만든 맵의 타일 치는 순간에 맞춰 곡을 만들어 음원으로 넣어요 (장르 선택)'),
          this.item('연출만 꾸미기', () => void this.decorateFx(), '타일은 그대로 두고, 곡의 인트로·빌드업·드랍에 맞춰 카메라·번쩍임·트랙 색·빛 번짐을 자동으로 넣어요'),
        ]),
        this.menu('공유', [
          this.item('목록에 추가', () => this.addToLibrary(), '이 기기 레벨 목록에 넣어요'),
          onlineAvailable()
            ? this.item('영구 추가', () => void this.addPermanent(), "비밀번호 + 이름이 '-MAFD'로 끝나는 계정만 — 사이트에 들어오는 모든 사람의 레벨 목록에 계속 보여요")
            : null,
        ]),
        this.menu('보기', [
          this.item('방향 패드 켜기/끄기', () => this.togglePad()),
          this.item('단축키 안내 (?)', () => this.toggleHint()),
          this.item('오른쪽 칸 숨기기/보이기', () => this.toggleSide()),
          this.item('타임라인 높이 기본으로', () => this.setBottomH(null)),
        ]),
        h('span', { class: 'grow' }),
        this.recBadge,
        h('button', { class: 'btn small', onclick: () => this.undo(), title: '실행 취소 (Ctrl+Z)' }, '↶'),
        h('button', { class: 'btn small', onclick: () => this.redo(), title: '다시 실행 (Ctrl+Y)' }, '↷'),
        h('button', { class: 'btn small', title: '오른쪽 칸 숨기기/보이기', onclick: () => this.toggleSide() }, '▤'),
        this.playtestBox(),
      ),
      (this.canvasEl = h(
        'div',
        { class: 'ed-canvas' },
        this.info,
        h(
          'div',
          { class: 'zoom-ctl ui-interactive' },
          h('button', { class: 'btn small', title: '확대 (+)', 'aria-label': '확대', onclick: () => this.zoomStep(1.25) }, '+'),
          (this.zoomLabel = h('span', { class: 'zoom-val' }, '')),
          h('button', { class: 'btn small', title: '축소 (−)', 'aria-label': '축소', onclick: () => this.zoomStep(0.8) }, '−'),
          h('button', { class: 'btn small', title: '트랙 전체 보기 (0)', onclick: () => this.zoomFit() }, '전체'),
          (this.padBtn = h('button', { class: 'btn small', title: '방향 패드 켜기/끄기', onclick: () => this.togglePad() }, '패드')),
        ),
        this.buildPad(),
        (this.hintEl = h('div', { class: 'hint ui-interactive' })),
      )),
      this.side,
      bottom,
    );
    this.rootEl = ed;
    root.append(ed);
    this.bindGrip(grip);
    this.applyLayout();
    this.renderHint();
    this.renderSide();
    requestAnimationFrame(() => this.wave.draw());
  }

  private padBtn: HTMLElement | null = null;
  private lastRangeKey = '';
  private hintEl: HTMLElement | null = null;

  /** 단축키 안내: 접으면 작은 버튼만 (편집 화면을 가리지 않게) */
  private renderHint(): void {
    const el = this.hintEl;
    if (!el) return;
    el.innerHTML = '';
    el.classList.toggle('open', this.hintOpen);
    if (!this.hintOpen) {
      el.append(h('button', { class: 'btn small', title: '단축키 안내 보기 (?)', onclick: () => this.toggleHint() }, '단축키 (?)'));
      return;
    }
    el.append(
      h('button', { class: 'btn small hint-close', title: '닫기 (?)', onclick: () => this.toggleHint() }, '✕'),
      h('div', null, 'D/W/A/S = 0°/90°/180°/270° · E/Q/Z/C = 45°/135°/225°/315° 타일 추가'),
      h('div', null, 'Shift+방향키 = 15° 미세 조정 · ←/→ 선택 이동 · Backspace 삭제 · T 회전 반전'),
      h('div', null, 'Shift+Enter 범위 시작/풀기 · Shift+클릭 범위 · Esc 범위 풀기 · 범위에서 Shift+←/→ = 범위 15° 돌리기'),
      h('div', null, 'Ctrl+C/X/V 복사·잘라내기·붙여넣기 (선택 타일 뒤에) · 범위에서 Backspace = 범위 지우기'),
      h('div', null, 'Ctrl+Z/Y 실행 취소/다시 실행 · Space 플레이테스트 · F 선택 타일로 · ? 이 안내'),
      h('div', null, '줌: 마우스 휠 · 두 손가락 핀치 · +/− 키 · 0 전체 보기 · 드래그로 이동'),
    );
  }

  private toggleHint(): void {
    this.hintOpen = !this.hintOpen;
    saveFlag('orbit.editor.hint', this.hintOpen);
    this.renderHint();
  }

  private toggleSide(): void {
    this.sideHidden = !this.sideHidden;
    saveFlag('orbit.editor.sideHidden', this.sideHidden);
    this.applyLayout();
  }

  /** 오른쪽 칸 숨김·타임라인 높이·패드 버튼 표시를 화면에 반영 */
  private applyLayout(): void {
    const ed = this.rootEl;
    if (!ed) return;
    ed.classList.toggle('side-hidden', this.sideHidden);
    let hpx: number | null = null;
    try {
      const v = Number(localStorage.getItem('orbit.editor.bottomH'));
      if (v > 0) hpx = v;
    } catch {
      /* 무시 */
    }
    if (hpx) ed.style.setProperty('--ed-bottom-h', `${Math.round(hpx)}px`);
    else ed.style.removeProperty('--ed-bottom-h');
    this.padBtn?.classList.toggle('on', this.padVisible);
    if (this.padBtn) this.padBtn.textContent = this.padVisible ? '패드 끄기' : '패드 켜기';
    requestAnimationFrame(() => this.wave.draw());
  }

  private setBottomH(px: number | null): void {
    saveFlag('orbit.editor.bottomH', px === null ? '' : String(Math.round(px)));
    this.applyLayout();
  }

  /** 타임라인 위 가장자리를 끌어 높이 조절 (마우스·터치) */
  private bindGrip(grip: HTMLElement): void {
    let start: { y: number; h: number } | null = null;
    grip.addEventListener('pointerdown', (e) => {
      const b = grip.parentElement!.getBoundingClientRect();
      start = { y: e.clientY, h: b.height };
      grip.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    grip.addEventListener('pointermove', (e) => {
      if (!start) return;
      const hpx = Math.max(60, Math.min(window.innerHeight * 0.6, start.h - (e.clientY - start.y)));
      this.rootEl?.style.setProperty('--ed-bottom-h', `${Math.round(hpx)}px`);
      this.wave.draw();
    });
    const end = () => {
      if (!start) return;
      start = null;
      const b = grip.parentElement!.getBoundingClientRect();
      this.setBottomH(b.height);
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }

  private renderSide(): void {
    const side = this.side;
    if (!side) return;
    const scroll = side.scrollTop;
    side.innerHTML = '';
    // 타일을 바꾸면 펼친 이벤트는 비운다 (이벤트 번호가 타일마다 달라서)
    if (this.expandedTile !== this.sel) {
      this.expanded.clear();
      this.collapsed.clear();
      this.expandedTile = this.sel;
      this.evFilter = '';
    }
    const rg = this.range();
    const tabs = h(
      'div',
      { class: 'ed-tabs' },
      ...SIDE_TABS.map((t) =>
        h(
          'button',
          {
            class: `ed-tab${t === this.tab ? ' on' : ''}`,
            onclick: () => {
              this.tab = t;
              saveFlag('orbit.editor.tab', t);
              this.side.scrollTop = 0;
              this.renderSide();
            },
          },
          t === 'range' && rg ? `범위 ${rg[0]}~${rg[1]}` : TAB_LABEL[t],
        ),
      ),
    );
    const body =
      this.tab === 'tile'
        ? this.tileSection()
        : this.tab === 'range'
          ? this.rangeSection()
          : this.tab === 'music'
            ? this.musicSection()
            : this.tab === 'tools'
              ? this.toolsSection()
              : this.levelSection();
    side.append(tabs, body);
    side.scrollTop = scroll;
  }

  private tileSection(): HTMLElement {
    const tile = this.chart.tiles[this.sel];
    const isFinish = this.sel >= this.level.path.length;
    const angle = h('input', {
      type: 'number',
      step: 15,
      value: isFinish ? '' : String(this.level.path[this.sel]),
      disabled: isFinish,
      onchange: () => {
        const v = Number(angle.value);
        if (Number.isFinite(v)) this.setAngle(v);
      },
    });
    const all = this.level.actions.map((a, i) => ({ a, i })).filter(({ a }) => a.floor === this.sel);
    const q = this.evFilter.trim().toLowerCase();
    const shown = q ? all.filter(({ a }) => ACTION_LABEL[a.type].toLowerCase().includes(q) || a.type.toLowerCase().includes(q)) : all;
    // 이벤트가 하나뿐이면 펼쳐서, 여럿이면 한 줄씩 접어서 (누르면 펼침)
    const events = shown.map(({ a, i }) => this.eventEditor(a, i, this.expanded.has(i) || (all.length <= 1 && !this.collapsed.has(i))));
    const typeSel = h('select', null, ...ACTION_TYPES.map((t) => h('option', { value: t }, `${ACTION_LABEL[t]} (${t})`)));
    const quick = h(
      'div',
      { class: 'quick-ev' },
      ...QUICK_EVENTS.map(([t, icon]) =>
        h(
          'button',
          { class: 'btn small', title: `${ACTION_LABEL[t]} 넣기${t === 'Twirl' ? ' (있으면 빼기, T)' : ''}`, onclick: () => this.quickAdd(t) },
          h('span', { class: 'qi' }, icon),
          h('span', { class: 'ql' }, ACTION_LABEL[t].replace(' 변경', '').replace('화면 ', '')),
        ),
      ),
    );
    const filterRow =
      all.length > 3
        ? h(
            'div',
            { class: 'row', style: 'gap:6px;flex-wrap:nowrap' },
            (() => {
              const f = h('input', {
                type: 'search',
                placeholder: `이벤트 ${all.length}개 중 찾기`,
                value: this.evFilter,
                oninput: () => {
                  this.evFilter = f.value;
                  const pos = f.selectionStart;
                  this.renderSide();
                  const nf = this.side.querySelector<HTMLInputElement>('.ev-filter');
                  nf?.focus();
                  if (nf && pos !== null) nf.setSelectionRange(pos, pos);
                },
              }) as HTMLInputElement;
              f.classList.add('ev-filter', 'grow');
              return f;
            })(),
            h(
              'button',
              {
                class: 'btn small',
                onclick: () => {
                  const open = all.every(({ i }) => this.expanded.has(i));
                  this.expanded.clear();
                  this.collapsed.clear();
                  if (!open) for (const { i } of all) this.expanded.add(i);
                  this.renderSide();
                },
              },
              all.every(({ i }) => this.expanded.has(i)) ? '모두 접기' : '모두 펼치기',
            ),
          )
        : null;
    return h(
      'div',
      { class: 'col' },
      h('h3', null, `타일 ${this.sel}${this.sel === 0 ? ' (시작)' : isFinish ? ' (도착)' : ''}`),
      h(
        'div',
        { class: 'form' },
        h('label', null, '나가는 각도'),
        angle,
        h('label', null, '박 수'),
        h('span', null, `${fmtBeats(tile.beats)}박 (θ ${Math.round(tile.theta)}°, ${tile.dir === 'CW' ? '시계' : '반시계'})`),
        h('label', null, 'BPM / 시각'),
        h('span', null, `${+tile.bpm.toFixed(3)} · ${tile.time.toFixed(3)}s`),
      ),
      quick,
      filterRow,
      ...events,
      q && !shown.length ? h('div', { class: 'dim', style: 'font-size:12px' }, '찾는 이벤트가 없어요') : null,
      h(
        'div',
        { class: 'row' },
        h('div', { class: 'grow' }, typeSel),
        h(
          'button',
          {
            class: 'btn small',
            onclick: () => this.quickAdd(typeSel.value as ActionType, false),
          },
          '이벤트 추가',
        ),
      ),
    );
  }

  /** 이벤트 넣기 (빠른 버튼·목록 공용) — 넣은 이벤트는 펼쳐서 바로 고칠 수 있게. 회전 반전은 있으면 뺀다 */
  private quickAdd(type: ActionType, toggleTwirl = true): void {
    if (type === 'Twirl' && toggleTwirl) {
      this.toggleAction('Twirl');
      return;
    }
    this.commit(addAction(this.level, defaultAction(type, this.sel, this.chart.finish)));
    this.expanded.add(this.level.actions.length - 1);
    this.renderSide();
  }

  /** 범위 탭: n~m 정하기(태블릿은 번호 칸·'선택 타일로'로) + 복사·붙여넣기·지우기·뒤집기·이벤트 넣기 */
  private rangeSection(): HTMLElement {
    const rg = this.range();
    const num = (v: number | '', ph: string) => h('input', { type: 'number', min: 0, max: this.chart.finish, value: v, placeholder: ph, style: 'width:6.5em' }) as HTMLInputElement;
    const int = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));
    const from = num(rg ? rg[0] : (this.draftFrom ?? ''), '시작');
    const to = num(rg ? rg[1] : (this.draftTo ?? ''), '끝');
    // 적은 값은 바로 기억 (끝 타일을 고르러 타일을 누르면 칸이 다시 그려져 지워졌다)
    from.addEventListener('input', () => (this.draftFrom = int(from.value)));
    to.addEventListener('input', () => (this.draftTo = int(to.value)));
    const pick = (which: 'from' | 'to') =>
      h(
        'button',
        {
          class: 'btn small',
          title: which === 'from' ? '지금 타일부터 범위 시작 — 다음에 고르는 타일까지가 범위예요' : '지금 타일까지 범위',
          onclick: () => {
            if (which === 'from') {
              // 시작 = 지금 타일: 바로 범위를 시작해 다음에 누르는 타일까지 범위가 된다
              this.draftFrom = this.sel;
              this.anchor = this.sel;
              toast('범위 시작 — 끝 타일을 누르거나 방향키로 옮기세요', 2500);
              this.renderSide();
            } else {
              this.draftTo = this.sel;
              const f = this.anchor ?? this.draftFrom;
              if (f !== null) this.setRange(f, this.sel);
              else this.renderSide();
            }
          },
        },
        '선택 타일로',
      );
    const apply = () => {
      const f = Number(from.value);
      const t = Number(to.value);
      if (from.value.trim() === '' || to.value.trim() === '' || !Number.isFinite(f) || !Number.isFinite(t)) {
        toast('시작·끝 타일 번호를 넣어 주세요', 2500);
        return;
      }
      this.setRange(f, t);
      this.ensureVisible();
    };
    const typeSel = h('select', null, ...ACTION_TYPES.map((t) => h('option', { value: t }, `${ACTION_LABEL[t]} (${t})`))) as HTMLSelectElement;
    const [a, b] = this.rangeOrSel();
    const what = rg ? `타일 ${a}~${b} (${b - a + 1}개)` : `선택 타일 ${a} 하나 (범위 없음)`;
    const btn = (label: string, title: string, fn: () => void, cls = '') => h('button', { class: `btn small ${cls}`, title, onclick: fn }, label);
    return h(
      'div',
      { class: 'col' },
      h('h3', null, '선택 범위'),
      h('div', { class: rg ? '' : 'dim', style: 'font-size:13px' }, what),
      h(
        'div',
        { class: 'dim', style: 'font-size:12px;line-height:1.6' },
        'Shift+Enter로 범위 시작 → 방향키·클릭으로 끝 타일로 이동 (Shift+클릭도 돼요). 풀기는 Esc. 아래 칸에 번호를 넣어도 돼요.',
      ),
      h(
        'div',
        { class: 'form' },
        h('label', null, '시작 타일'),
        h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, from, pick('from')),
        h('label', null, '끝 타일'),
        h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, to, pick('to')),
        h('label', null, ''),
        h(
          'div',
          { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
          btn('범위 정하기', '시작~끝 타일을 범위로', apply, 'primary'),
          rg ? btn('범위 풀기 (Esc)', '', () => this.clearRange()) : btn('지금 타일부터 (Shift+Enter)', '지금 타일을 범위 시작으로', () => this.toggleAnchor()),
        ),
      ),
      h('h3', null, '편집'),
      h(
        'div',
        { class: 'range-ops' },
        btn('복사 (Ctrl+C)', '범위 타일의 모양·이벤트를 복사', () => this.copySel()),
        btn('잘라내기 (Ctrl+X)', '복사하고 지우기', () => this.copySel(true)),
        btn(this.clip ? `붙여넣기 (Ctrl+V) · ${this.clip.angles.length}개` : '붙여넣기 (Ctrl+V)', '선택 타일 뒤에 복사한 타일을 끼워요', () => this.pasteClip()),
        btn('지우기 (Backspace)', '범위 타일과 그 이벤트를 지워요', () => this.deleteSel(), 'danger'),
        btn('좌우 뒤집기', '모양을 좌우로 뒤집어요 (박자 그대로 — 회전 반전 자동)', () => this.mirrorSel('h')),
        btn('상하 뒤집기', '모양을 위아래로 뒤집어요 (박자 그대로 — 회전 반전 자동)', () => this.mirrorSel('v')),
      ),
      h('h3', null, '보관함 (다른 레벨에서도)'),
      this.clipLibrary(),
      h('h3', null, '돌리기'),
      (() => {
        const deg = h('input', {
          type: 'number',
          min: 1,
          max: 359,
          step: 15,
          value: this.rotDeg,
          style: 'width:5.5em',
          title: '돌릴 각도 (도)',
          onchange: () => {
            const v = Math.abs(Number(deg.value));
            if (Number.isFinite(v) && v > 0) {
              this.rotDeg = v;
              saveFlag('orbit.editor.rotDeg', String(v));
            }
          },
        }) as HTMLInputElement;
        const cur = () => {
          const v = Math.abs(Number(deg.value));
          return Number.isFinite(v) && v > 0 ? v : this.rotDeg;
        };
        const quick = (v: number) => h('button', { class: 'btn small', onclick: () => ((deg.value = String(v)), (this.rotDeg = v), saveFlag('orbit.editor.rotDeg', String(v))) }, `${v}°`);
        return h(
          'div',
          { class: 'col', style: 'gap:6px' },
          h(
            'div',
            { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
            btn('↺ 반시계', '범위 모양을 통째로 반시계 방향으로 (Shift+←는 15°씩)', () => this.rotateSel(cur())),
            deg,
            h('span', { class: 'dim' }, '°'),
            btn('↻ 시계', '범위 모양을 통째로 시계 방향으로 (Shift+→는 15°씩)', () => this.rotateSel(-cur())),
          ),
          h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' }, quick(15), quick(30), quick(45), quick(60), quick(90), quick(120), quick(180)),
          h('div', { class: 'dim', style: 'font-size:12px' }, '범위 안 타일끼리 꺾이는 각은 그대로라 박자도 그대로예요. 범위가 있으면 Shift+←/→로 15°씩 돌려요.'),
        );
      })(),
      h('h3', null, '범위 타일마다 이벤트 넣기'),
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' }, h('div', { class: 'grow' }, typeSel), btn('넣기', '범위 안 타일마다 하나씩', () => this.addToSel(typeSel.value as ActionType))),
      h('div', { class: 'dim', style: 'font-size:12px' }, "범위로 하는 도구: '도구' 탭의 마법진 정박·카메라 계속 회전은 칸을 비우면 이 범위를 써요."),
    );
  }

  private eventEditor(a: Action, index: number, open = true): HTMLElement {
    const fields = SCHEMA[a.type];
    const update = (k: string, v: unknown) => {
      const next = { ...a } as Record<string, unknown>;
      if (v === undefined) delete next[k];
      else next[k] = v;
      this.commit(replaceAction(this.level, index, next as unknown as Action));
    };
    const rec = a as unknown as Record<string, unknown>;
    const canOpen = fields.length > 0;
    const inputs = open && canOpen ? fields.map((f) => [h('label', null, f.label), this.fieldInput(f, rec[f.k], (v) => update(f.k, v))]).flat() : [];
    const toggle = () => {
      if (!canOpen) return;
      if (open) {
        this.expanded.delete(index);
        this.collapsed.add(index);
      } else {
        this.expanded.add(index);
        this.collapsed.delete(index);
      }
      this.renderSide();
    };
    const sum = open ? '' : eventSummary(a);
    return h(
      'div',
      { class: `ev${open ? ' open' : ''}` },
      h(
        'div',
        { class: 'head', onclick: toggle, title: canOpen ? (open ? '접기' : '펼쳐서 고치기') : '' },
        canOpen ? h('span', { class: 'caret' }, open ? '▾' : '▸') : null,
        h(
          'span',
          { class: 'grow' },
          `${ACTION_LABEL[a.type]}`,
          h('span', { class: 'dim', style: 'font-weight:400' }, ` ${a.type}`),
          sum ? h('div', { class: 'ev-sum' }, sum) : null,
        ),
        h(
          'button',
          {
            class: 'btn small danger',
            onclick: (e: Event) => {
              e.stopPropagation();
              this.expanded.clear();
              this.collapsed.clear();
              this.commit(removeAction(this.level, index));
            },
          },
          '삭제',
        ),
      ),
      inputs.length ? h('div', { class: 'form' }, ...inputs) : null,
    );
  }

  private fieldInput(f: Field, value: unknown, set: (v: unknown) => void): HTMLElement {
    const opt = (s: string) => (f.optional && s.trim() === '' ? undefined : s);
    switch (f.kind) {
      case 'num':
      case 'int': {
        const inp = h('input', {
          type: 'number',
          step: f.step ?? (f.kind === 'int' ? 1 : 0.1),
          value: value === undefined ? '' : String(value),
          placeholder: f.optional ? '(유지)' : '',
          onchange: () => {
            const s = opt(inp.value);
            if (s === undefined) return set(undefined);
            const n = Number(s);
            if (Number.isFinite(n)) set(f.kind === 'int' ? Math.round(n) : n);
          },
        });
        return inp;
      }
      case 'color': {
        const on = h('input', {
          type: 'checkbox',
          checked: value !== undefined || !f.optional,
          disabled: !f.optional,
          onchange: () => set(on.checked ? col.value : undefined),
        });
        const col = h('input', {
          type: 'color',
          value: typeof value === 'string' ? toHex(parseInt(value.replace('#', '').padEnd(6, '0'), 16)) : '#ffffff',
          onchange: () => set(col.value),
        });
        return h('div', { class: 'row' }, f.optional ? on : null, col);
      }
      case 'vec': {
        const v = Array.isArray(value) ? (value as number[]) : null;
        const mk = (i: number) =>
          h('input', {
            type: 'number',
            step: 10,
            value: v ? String(v[i]) : '',
            placeholder: i === 0 ? 'x' : 'y',
            onchange: () => {
              if (x.value === '' && y.value === '' && f.optional) return set(undefined);
              set([Number(x.value) || 0, Number(y.value) || 0]);
            },
          });
        const x = mk(0);
        const y = mk(1);
        return h('div', { class: 'row', style: 'flex-wrap:nowrap' }, x, y);
      }
      case 'ease': {
        const s = h(
          'select',
          { onchange: () => set(s.value || undefined) },
          h('option', { value: '' }, '(linear)'),
          ...EASE_NAMES.map((e) => h('option', { value: e }, e)),
        );
        s.value = typeof value === 'string' ? value : '';
        return s;
      }
      case 'bool': {
        if (f.optional) {
          const sel = h(
            'select',
            { onchange: () => set(sel.value === '' ? undefined : sel.value === 'true') },
            h('option', { value: '' }, '(유지)'),
            h('option', { value: 'true' }, '예'),
            h('option', { value: 'false' }, '아니오'),
          );
          sel.value = value === undefined ? '' : String(!!value);
          return sel;
        }
        const cb = h('input', { type: 'checkbox', checked: !!value, onchange: () => set(cb.checked) });
        return cb;
      }
      case 'choice': {
        const sel = h(
          'select',
          { onchange: () => set(sel.value === '' ? undefined : sel.value) },
          f.optional ? h('option', { value: '' }, '(유지)') : null,
          ...(f.options ?? []).map((o) => h('option', { value: o }, o)),
        );
        sel.value = typeof value === 'string' ? value : '';
        return sel;
      }
      case 'text': {
        const inp = h('input', {
          type: 'text',
          value: typeof value === 'string' ? value : '',
          onchange: () => set(opt(inp.value) ?? (f.optional ? undefined : '')),
        });
        return inp;
      }
    }
  }

  /** 녹화 '정리' 모드가 넣을 이벤트 고르기 (체크를 끄면 그 이벤트 없이 길을 만든다) */
  private recAllowBox(): HTMLElement {
    const items: [keyof RecordAllow, string, string][] = [
      ['speed', '속도 변경', '촘촘하거나 긴 박을 속도 변경으로 펴기 (끄면 뾰족한 각·긴 쉼)'],
      ['twirl', '회전 방향 바꾸기', '겹치지 않게 공전 방향을 바꾸기 (끄면 한 방향으로만 돎 — 겹칠 수 있음)'],
      ['pause', '일시 공전', '2박 넘는 쉼을 제자리 공전으로 (끄면 그 구간 속도를 늦춤)'],
      ['midspin', '동타', '함께 누른 키를 동타로 — 원작 맵처럼 2~4동타는 짧은 가시 타일(15°~30°), 5동타 이상은 미드스핀 (끄면 한 번으로)'],
    ];
    const box = h('div', { class: 'col', style: 'gap:2px;font-size:12px' });
    for (const [k, name, tip] of items) {
      const cb = h('input', {
        type: 'checkbox',
        checked: this.recAllow[k],
        onchange: () => {
          this.recAllow = { ...this.recAllow, [k]: cb.checked };
          try {
            localStorage.setItem('orbit.editor.recAllow', JSON.stringify(this.recAllow));
          } catch {
            /* 저장 못 해도 이번엔 적용 */
          }
          // 녹화 중이면 바로 다시 만든다
          if (this.recording) this.applyRecording(true);
        },
      }) as HTMLInputElement;
      box.append(h('label', { class: 'row', title: tip, style: 'gap:6px' }, cb, name));
    }
    box.append(
      h(
        'div',
        { class: 'dim', style: 'font-size:11px' },
        "'정리' 모드에서만 써요. 속도 변경·일시 공전을 둘 다 끄면 2박 넘는 쉼은 일시 공전으로 남아요.",
      ),
    );
    return box;
  }

  private toolsSection(): HTMLElement {
    const modeSel = h(
      'select',
      { onchange: () => (this.recMode = modeSel.value as RecordMode) },
      h('option', { value: 'smart' }, '정리 (추천) — 속도 변경·회전으로, 겹치지 않게'),
      h('option', { value: 'oneway' }, '한 방향 회전'),
      h('option', { value: 'zigzag' }, '지그재그'),
      h('option', { value: 'straight' }, '직진 우선'),
    );
    modeSel.value = this.recMode;
    const cnt = h('input', { type: 'number', min: 1, max: 1000, value: this.fillCount, onchange: () => (this.fillCount = Math.max(1, Math.round(Number(cnt.value) || 1))) });
    const bpm = h('input', {
      type: 'number',
      min: 0,
      value: this.fillBpm || '',
      placeholder: '현재 BPM 유지',
      onchange: () => (this.fillBpm = Math.max(0, Number(bpm.value) || 0)),
    });
    return h(
      'div',
      { class: 'col' },
      h('h3', null, '도구'),
      h(
        'div',
        { class: 'form' },
        h('label', null, '녹화 방향'),
        modeSel,
        h('label', null, '넣을 이벤트'),
        this.recAllowBox(),
        h('label', { for: 'rec-speed' }, '녹화 속도'),
        (() => {
          const sp = h(
            'select',
            { id: 'rec-speed', onchange: () => (this.recSpeed = Number(sp.value) || 1) },
            h('option', { value: '1' }, '×1 (원래 속도)'),
            h('option', { value: '0.75' }, '×0.75'),
            h('option', { value: '0.5' }, '×0.5 (절반 — 빠른 구간 연습)'),
          );
          sp.value = String(this.recSpeed);
          return sp;
        })(),
        h('label', null, ''),
        h(
          'label',
          { class: 'row dim', style: 'font-size:12px' },
          h('input', { type: 'checkbox', id: 'rec-over', checked: this.recOverwrite, onchange: (e: Event) => (this.recOverwrite = (e.target as HTMLInputElement).checked) }),
          '선택 타일 뒤를 지우고 녹화 (덮어쓰기)',
        ),
        h('label', null, '녹화'),
        this.recording
          ? h('button', { class: 'btn small danger', onclick: () => this.stopRecording(true) }, '■ 녹화 중지 (Esc)')
          : h('button', { class: 'btn small', onclick: () => void this.startRecording() }, '● 선택 타일부터 녹화'),
        h('label', null, '직진 채우기'),
        h('div', { class: 'row', style: 'flex-wrap:nowrap' }, cnt, bpm),
        h('label', null, ''),
        h(
          'button',
          {
            class: 'btn small',
            onclick: () => {
              const r = fillStraight(this.level, this.sel, this.fillCount, this.fillBpm || undefined);
              this.commit(r.level, r.sel);
            },
          },
          '1박 직진 타일 채우기',
        ),
        ...this.fitRhythmRows(),
        ...this.spinRows(),
      ),
    );
  }

  /**
   * 박자 맞추기 (마법진): 모양을 만들려고 각도를 바꿔도 들리는 박자가 그대로이게 타일마다 BPM을 정한다.
   * 범위는 '선택 타일로' 버튼으로 시작·끝을 찍는다 (비우면 선택 타일부터 끝까지).
   */
  /** 플레이테스트 버튼 + 바로 아래 자동 플레이·무적 모드 (오른쪽 도구 칸 맨 아래에 있으면 장식 많은 맵에서 내려가기 힘들었다) */
  private playtestBox(): HTMLElement {
    const auto = h('input', { type: 'checkbox', checked: this.autoplay, onchange: () => (this.autoplay = auto.checked) });
    const noFail = h('input', { type: 'checkbox', checked: this.noFail, onchange: () => (this.noFail = noFail.checked) });
    return h(
      'div',
      { class: 'playtest-box' },
      h('button', { class: 'btn small primary', onclick: () => this.playtest(), title: 'Space' }, '▶ 플레이테스트'),
      h(
        'div',
        { class: 'row' },
        h('label', { class: 'row', title: '게임이 대신 쳐요' }, auto, '자동 플레이'),
        h('label', { class: 'row', title: '실패하지 않고 끝까지 — 끝나면 판정별 횟수와 절대정확도가 나와요' }, noFail, '무적 모드'),
      ),
    );
  }

  /** 카메라 계속 회전 (원작처럼): n번 타일부터 m번 타일까지 p도를 일정한 속도로 */
  private spinRows(): HTMLElement[] {
    const intOrNull = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));
    const from = h('input', { type: 'number', min: 0, value: this.spinFrom ?? '', placeholder: this.range() ? `범위 ${this.range()![0]}` : '선택', style: 'width:6.5em', onchange: () => (this.spinFrom = intOrNull(from.value)) });
    const to = h('input', { type: 'number', min: 0, value: this.spinTo ?? '', placeholder: this.range() ? `범위 ${this.range()![1]}` : '끝까지', style: 'width:6.5em', onchange: () => (this.spinTo = intOrNull(to.value)) });
    const pick = (el: HTMLInputElement, set: (v: number) => void) =>
      h('button', { class: 'btn small', title: '지금 선택한 타일 번호를 넣어요', onclick: () => (set(this.sel), (el.value = String(this.sel))) }, '선택 타일로');
    const deg = h('input', {
      type: 'number',
      step: 15,
      value: this.spinDeg,
      style: 'width:6.5em',
      title: '+ / − 로 방향이 바뀌어요. 360 = 한 바퀴, 720 = 두 바퀴',
      onchange: () => (this.spinDeg = Number(deg.value) || 0),
    });
    const run = h(
      'button',
      {
        class: 'btn small primary',
        title: 'n번 타일에 카메라 이벤트(회전·길이·linear)를 넣어요 (Ctrl+Z로 되돌리기)',
        onclick: () => {
          const rg = this.range();
          const a = this.spinFrom ?? rg?.[0] ?? this.sel;
          const b = this.spinTo ?? rg?.[1] ?? this.chart.finish;
          const r = spinCamera(this.level, a, b, this.spinDeg);
          if (!r) {
            toast('돌릴 수 없어요 — n·m 타일 번호(n < m)와 각도를 확인해 주세요', 3500);
            return;
          }
          this.commit(r.level);
          toast(`타일 ${Math.min(a, b)}~${Math.max(a, b)}: 카메라 ${+r.from.toFixed(2)}° → ${+r.to.toFixed(2)}° (${+r.beats.toFixed(3)}박 동안 일정하게) — 되돌리기 Ctrl+Z`, 5000);
        },
      },
      '카메라 회전 넣기',
    );
    return [
      h('label', { title: '원작처럼 카메라가 계속 돌게 — n번 타일부터 m번 타일까지 p도를 일정한 속도로' }, '카메라 계속 회전'),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, h('span', { class: 'dim' }, 'n번 타일부터'), from, pick(from as HTMLInputElement, (v) => (this.spinFrom = v))),
      h('label', null, ''),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, h('span', { class: 'dim' }, 'm번 타일까지'), to, pick(to as HTMLInputElement, (v) => (this.spinTo = v))),
      h('label', null, ''),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, h('span', { class: 'dim' }, 'p도만큼'), deg),
      h('label', null, ''),
      run,
    ];
  }

  private fitRhythmRows(): HTMLElement[] {
    const intOrNull = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));
    const from = h('input', { type: 'number', min: 0, value: this.fitFrom ?? '', placeholder: this.range() ? `범위 ${this.range()![0]}` : '선택', style: 'width:6.5em', onchange: () => (this.fitFrom = intOrNull(from.value)) });
    const to = h('input', { type: 'number', min: 0, value: this.fitTo ?? '', placeholder: this.range() ? `범위 ${this.range()![1]}` : '끝까지', style: 'width:6.5em', onchange: () => (this.fitTo = intOrNull(to.value)) });
    const pick = (which: 'from' | 'to') =>
      h(
        'button',
        {
          class: 'btn small',
          title: '지금 선택한 타일 번호를 넣어요',
          onclick: () => {
            if (which === 'from') {
              this.fitFrom = this.sel;
              from.value = String(this.sel);
            } else {
              this.fitTo = this.sel;
              to.value = String(this.sel);
            }
          },
        },
        '선택 타일로',
      );
    const beats = h('select', { onchange: () => (this.fitBeats = Number(beats.value) || 1) });
    for (const [v, label] of [
      [1, '정박 (1박)'],
      [2, '2박'],
      [1 / 2, '1/2박'],
      [1 / 3, '1/3박'],
      [1 / 4, '1/4박'],
      [1 / 6, '1/6박'],
      [1 / 8, '1/8박'],
    ] as const)
      beats.append(h('option', { value: String(v) }, `타일 간격 ${label}`));
    beats.value = String(this.fitBeats);
    const bpm = h('input', {
      type: 'number',
      min: 0,
      value: this.fitBpm || '',
      placeholder: '자동 BPM',
      title: '비우면 n번 타일의 원래 BPM (이 범위 속도 변경을 뺀 값)',
      style: 'width:7.5em',
      onchange: () => (this.fitBpm = Math.max(0, Number(bpm.value) || 0)),
    });
    const run = h(
      'button',
      {
        class: 'btn small primary',
        title: 'n번부터 m번 타일까지 타일마다 속도 변경(BPM)을 넣어, 각도가 제각각이어도 곧은 길을 정박으로 치듯 쳐지게 해요 (Ctrl+Z로 되돌리기)',
        onclick: () => {
          const rg = this.range();
          const a = this.fitFrom ?? rg?.[0] ?? this.sel;
          const b = this.fitTo ?? rg?.[1] ?? this.chart.finish;
          const r = fitRhythm(this.level, a, b, this.fitBeats, this.fitBpm || undefined);
          if (r.changed === 0) {
            toast('맞출 타일이 없어요 — n·m 타일 번호를 확인해 주세요', 3500);
            return;
          }
          this.commit(r.level);
          const label = beats.selectedOptions[0]?.textContent ?? '';
          toast(
            `타일 ${Math.min(a, b)}~${Math.max(a, b)} 정박: ${r.changed}개 타일에 속도 변경을 넣었어요 (기준 ${+r.baseBpm.toFixed(3)} BPM, ${label}${r.skipped ? ` · 미드스핀 ${r.skipped}개 건너뜀` : ''}) — 되돌리기 Ctrl+Z`,
            5000,
          );
        },
      },
      '정박 맞추기',
    );
    const keep = h('input', {
      type: 'checkbox',
      checked: this.keepRhythm,
      onchange: () => {
        this.keepRhythm = keep.checked;
        try {
          localStorage.setItem('orbit.editor.keepRhythm', keep.checked ? '1' : '0');
        } catch {
          /* 무시 */
        }
      },
    });
    return [
      h('label', null, '박자 유지'),
      h(
        'label',
        { class: 'row', title: '각도 칸·방향 패드·Shift+방향키로 각도를 바꿀 때, 그 타일과 다음 타일에 속도 변경을 넣어 들리는 박자가 그대로예요' },
        keep,
        h('span', { class: 'dim' }, '각도를 바꿔도 박자 그대로 (속도 변경 자동)'),
      ),
      h('label', { title: '마법진: n번 타일부터 m번 타일까지 치는 순간이 모두 정박에 오게 — 타일마다 속도 변경(BPM)을 자동으로 넣어요' }, '마법진 정박'),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, h('span', { class: 'dim' }, 'n번 타일부터'), from, pick('from')),
      h('label', null, ''),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, h('span', { class: 'dim' }, 'm번 타일까지'), to, pick('to')),
      h('label', null, ''),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, beats, bpm),
      h('label', null, ''),
      run,
    ];
  }

  private levelSection(): HTMLElement {
    const lv = this.level;
    const setMeta = (k: keyof LevelData['meta'], v: string | number | undefined) => {
      const n = cloneLevel(this.level);
      (n.meta as unknown as Record<string, unknown>)[k] = v;
      this.commit(n);
    };
    const pguSelect = (cur: number | undefined, on: (v: number) => void) => {
      const sel = h(
        'select',
        { onchange: () => on(Number(sel.value)) },
        h('option', { value: '0' }, '미정'),
        ...Array.from({ length: PGU_MAX }, (_, i) => h('option', { value: String(i + 1) }, pguLabel(i + 1)!)),
      ) as HTMLSelectElement;
      sel.value = String(cur ?? 0);
      return sel;
    };
    const setSet = (k: keyof LevelData['settings'], v: string | number) => {
      const n = cloneLevel(this.level);
      (n.settings as unknown as Record<string, unknown>)[k] = v;
      this.commit(n);
    };
    const txt = (v: string, on: (s: string) => void) => {
      const i = h('input', { type: 'text', value: v, onchange: () => on(i.value) });
      return i;
    };
    const num = (v: number, step: number, on: (n: number) => void) => {
      const i = h('input', {
        type: 'number',
        step,
        value: String(v),
        onchange: () => {
          const n = Number(i.value);
          if (Number.isFinite(n)) on(n);
        },
      });
      return i;
    };
    const color = (v: string, on: (s: string) => void) => {
      const i = h('input', { type: 'color', value: v.length === 7 ? v : '#000000', onchange: () => on(i.value) });
      return i;
    };
    const dir = h(
      'select',
      { onchange: () => setSet('startDirection', dir.value) },
      h('option', { value: 'CW' }, '시계 (CW)'),
      h('option', { value: 'CCW' }, '반시계 (CCW)'),
    );
    dir.value = lv.settings.startDirection;
    const s = lv.settings;
    return h(
      'div',
      { class: 'col' },
      h('h3', null, '레벨 설정'),
      h(
        'div',
        { class: 'form' },
        h('label', null, '제목'),
        txt(lv.meta.title, (v) => setMeta('title', v)),
        h('label', null, '아티스트'),
        txt(lv.meta.artist, (v) => setMeta('artist', v)),
        h('label', null, '제작자'),
        txt(lv.meta.author, (v) => setMeta('author', v)),
        h('label', null, '난이도 (PGU)'),
        pguSelect(lv.meta.pgu, (v) => setMeta('pgu', v || undefined)),
        h('label', null, '미리듣기(초)'),
        num(lv.meta.previewStart, 0.5, (v) => setMeta('previewStart', Math.max(0, v))),
        h('label', null, '음원'),
        h('span', { class: 'dim', style: 'word-break:break-all' }, s.songFile || '(없음 — 합성 비트)'),
        h('label', null, 'BPM'),
        num(s.bpm, 1, (v) => v > 0 && setSet('bpm', v)),
        h('label', null, 'offset(초)'),
        num(s.offset, 0.01, (v) => setSet('offset', v)),
        h('label', null, 'pitch'),
        num(s.pitch, 0.05, (v) => setSet('pitch', Math.max(0.25, Math.min(4, v)))),
        h('label', null, '볼륨'),
        num(s.volume, 0.05, (v) => setSet('volume', Math.max(0, Math.min(1, v)))),
        h('label', null, '카운트다운'),
        num(s.countdownTicks, 1, (v) => setSet('countdownTicks', Math.max(0, Math.min(16, Math.round(v))))),
        h('label', null, '트랙 색'),
        color(s.trackColor, (v) => setSet('trackColor', v)),
        h('label', null, '배경 색'),
        color(s.bgColor, (v) => setSet('bgColor', v)),
        ...this.adofaiPicker(),
        h('label', null, '빛 번짐(배)'),
        num(s.glow ?? 1, 0.1, (v) => setSet('glow', Math.round(Math.max(0, Math.min(2, v)) * 100) / 100)),
        h('label', null, '시작 방향'),
        dir,
      ),
    );
  }

  // ───────────────────────── 프레임 ─────────────────────────

  private frame(): void {
    if (this.dirtyTrack) {
      this.track?.destroy();
      this.track = new TrackView(this.chart, this.timeline, { editor: true });
      stage.clearWorld();
      stage.world.addChild(this.track.container);
      this.dirtyTrack = false;
    }
    const tile = this.chart.tiles[this.sel];
    this.timeline.update(tile.time);
    stage.setBackground(this.timeline.bgColor);
    stage.tick();
    this.track!.update({
      passed: 0,
      pulse: 0,
      now: performance.now(),
      view: stage.viewRect(),
      selected: this.sel,
      range: this.range(),
      showBeats: stage.camera.zoom > 0.35,
    });
    stage.frame(0, 0);
    if (this.previewing) {
      this.schedulePreviewHits();
      this.wave.playhead = this.heardTime();
      this.wave.focus(this.wave.playhead);
      this.wave.draw();
      // 재생 위치의 타일을 따라 선택 표시
      const t = this.wave.playhead;
      let i = this.sel;
      while (i < this.chart.finish && this.chart.times[i + 1] <= t) i++;
      if (i !== this.sel) {
        this.sel = i;
        this.wave.selected = i;
        this.ensureVisible();
      }
      this.recBadge.textContent = '▶ 박 확인 중 — Esc 또는 Space로 정지';
    } else if (this.recording) {
      this.wave.playhead = this.heardTime();
      this.wave.focus(this.wave.playhead);
      this.wave.draw();
      this.recBadge.textContent = `● 녹화 중 — 박에 맞춰 아무 키 · Esc 중지 (${this.recording.presses.length})`;
    } else if (this.recBadge.textContent) this.recBadge.textContent = '';
    if (this.zoomLabel) {
      const z = `${Math.round(stage.camera.zoom * 100)}%`;
      if (this.zoomLabel.textContent !== z) this.zoomLabel.textContent = z;
    }
    const out = this.sel < this.level.path.length ? `${+normDeg(this.level.path[this.sel]).toFixed(2)}°` : '—';
    const rg = this.range();
    const txt = `타일 ${this.sel} / ${this.chart.finish} · 방향 ${out} · ${fmtBeats(tile.beats)}박 · ${+tile.bpm.toFixed(2)} BPM · ${tile.time.toFixed(3)}s${rg ? ` · 범위 ${rg[0]}~${rg[1]} (${rg[1] - rg[0] + 1}개)` : ''}`;
    if (this.info.textContent !== txt) this.info.textContent = txt;
    // 범위 탭 제목도 범위를 따라간다 (방향키로 끝을 옮길 때)
    if (this.tab === 'range' || rg) {
      const key = rg ? `${rg[0]}-${rg[1]}` : '';
      if (key !== this.lastRangeKey) {
        this.lastRangeKey = key;
        this.renderSide();
      }
    }
  }
}
