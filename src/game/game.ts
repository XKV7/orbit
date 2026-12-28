import { Container, RenderTexture, Sprite, Texture, TilingSprite, type Filter } from 'pixi.js';
import { beatMs, beatPhaseAt, compileChart, orbiterAngle, resumeTime, type Chart } from '../core/chart';
import { adofaiWindows, advances, JUDGE_COLOR, JUDGE_LABEL, judgeError, meterPos, OverloadTracker, type Judgment } from '../core/judge';
import { dirSign, TILE_LEN } from '../core/math';
import { analyzeOffsets, type OffsetHint } from '../core/offset';
import { PlayStats, type JudgeCounts } from '../core/stats';
import { cameraCenter, VisualTimeline, type FilterState } from '../core/timeline';
import { deviceOffsetMs } from '../audio/device';
import { audio } from '../audio/engine';
import { Sfx } from '../audio/sfx';
import { fileUrl, findFile, loadPackageAudio, type LevelPackage } from '../levels/package';
import { DecorationView, installInvertBlend, type ViewBox } from '../render/decorations';
import { imageSize } from '../render/imagesize';
import { FxView } from '../render/fx';
import { ScreenFx } from '../render/screenfx';
import { COLOR_A, COLOR_B, PlanetsView } from '../render/planets';
import { lowGpuRecently } from '../render/gpu';
import { stage } from '../render/stage';
import { TrackView } from '../render/track';
import { InputCollector, type InputEvent } from './input';
import { settings } from './settings';

export type GameState = 'loading' | 'playing' | 'paused' | 'failed' | 'cleared';

/** 시험용: 구간별 계산 시간 누적 (window.__orbitProf = {} 이면 timeline·deco·track·mask·fx·hud ms를 더한다) */
function prof(k: string, t0: number): void {
  const w = window as unknown as { __orbitProf?: Record<string, number> };
  if (!w.__orbitProf) return;
  w.__orbitProf[k] = (w.__orbitProf[k] ?? 0) + performance.now() - t0;
}

export interface GameResult {
  accuracy: number;
  /** 절대정확도 (원작 X-Accuracy) */
  xAccuracy: number;
  counts: ReturnType<PlayStats['counts']>;
  maxStreak: number;
  checkpointUses: number;
  allPerfect: boolean;
  flawless: boolean;
  autoplay: boolean;
  /** 무적 모드 (실패하지 않음 — 기록 안 됨) */
  noFail: boolean;
  /** 무적 모드에서 넘긴 실패 횟수 */
  overloads: number;
  ruleBreaks: number;
  holdFails: number;
  /** 플레이 속도 배율. */
  speed: number;
  /** 친 타이밍으로 본 입력 오프셋 추천 (median = 추천 입력 오프셋 ms) */
  offsetHint: OffsetHint | null;
}

/** 게임 화면이 구현하는 HUD. */
export interface GameHud {
  setProgress(p: number): void;
  setAccuracy(a: number, x?: number): void;
  setCountdown(text: string | null): void;
  showFail(reason: string | null, hint?: OffsetHint | null): void;
  setPaused(p: boolean): void;
  setResumeCountdown(n: number | null): void;
  /** 진행 정보 (약 0.1초마다) */
  setStats?(s: LiveStats): void;
  /** 판정 하나 (계기판 눈금): pos = -1 빠름 … 0 정확 … +1 느림 */
  hit?(j: Judgment, pos: number): void;
  /** 시작 전 불러오기 표시 (null = 끝) */
  setLoading?(text: string | null): void;
}

/** 플레이 중 진행 정보 (원작 오버레이처럼) */
export interface LiveStats {
  progress: number;
  accuracy: number;
  xAccuracy: number;
  combo: number;
  /** 지금 타일 번호 · 마지막 타일 번호 */
  tile: number;
  total: number;
  /** 곡 시각 · 곡 길이 (초) */
  time: number;
  length: number;
  counts: JudgeCounts;
}

export interface GameOptions {
  pkg: LevelPackage;
  hud: GameHud;
  startFloor?: number;
  autoplay?: boolean;
  /** 무적 모드: 놓침·과부하·홀드·맵 규칙으로 실패하지 않고 끝까지 (횟수만 센다) */
  noFail?: boolean;
  /** 기록 모드: 체크포인트를 쓰지 않는다 — 실패하면 처음(시작 타일)부터 (온라인 순위는 체크포인트 0회만) */
  recordMode?: boolean;
  onClear: (r: GameResult) => void;
  onQuit: () => void;
}

interface Hold {
  floor: number;
  start: number;
  release: number;
  /** 원작 0바퀴 홀드: 떼기가 곧 다음 타일 판정 */
  toNext: boolean;
}

const FAIL_LABEL = {
  miss: '놓침',
  overload: '과부하 — 너무 빠르게 연타했습니다',
  multipress: '멀티프레스 — 여러 키를 동시에 너무 자주 눌렀습니다',
  holdEarly: '홀드를 너무 일찍 뗐습니다',
  holdLate: '홀드를 너무 늦게 뗐습니다',
  rule: '이 구간은 그 판정이 나오면 실패예요 (맵 규칙)',
  keyLimit: '정해진 개수보다 많은 키를 썼어요 (맵 키 제한)',
} as const;
type FailReason = keyof typeof FAIL_LABEL;

export class Game {
  /** 무적 모드 */
  readonly noFail: boolean;
  readonly chart: Chart;
  readonly timeline: VisualTimeline;
  readonly stats = new PlayStats();
  state: GameState = 'loading';
  autoplay: boolean;
  readonly speed: number;

  private readonly eng = audio();
  private readonly sfx = new Sfx(this.eng);
  private readonly input = new InputCollector();
  private readonly overload = new OverloadTracker();
  /** 과부하 게이지를 마지막으로 회복시킨 곡 시각 */
  private overloadT = 0;
  private track!: TrackView;
  private planets!: PlanetsView;
  private fx!: FxView;
  private deco!: DecorationView;
  private screenFx!: ScreenFx;
  /** 배경 층 필터 (원작 plane: Background가 있는 레벨만) */
  private backFx: ScreenFx | null = null;
  private buffer: AudioBuffer | null = null;

  /** 현재 축 타일. */
  private cur = 0;
  private startFloor: number;
  private lastCheckpoint = -1;
  private hold: Hold | null = null;
  private held = new Set<string>();
  private schedIdx = 0;
  /** 타일별 타격음 (원작 SetHitsound): 종류 (null = 기본 소리, 'None' = 없음)·크기 */
  private hitKind: (string | null)[] = [];
  private hitVol: Float32Array = new Float32Array(0);
  /** 원작 PlaySound: 곡 시각 순 */
  private plays: { time: number; sound: string; volume: number }[] = [];
  private playIdx = 0;
  /** 일시정지한 곡 시각 (일시정지 중·재개 카운트다운 동안 화면은 이 시각에 멈춘다) */
  private pausedSong: number | null = null;
  private beginFloor = 0;
  /** 친 타이밍 오차 (ms, 입력 오프셋을 빼기 전 — 오프셋을 바꿔도 그대로 쓸 수 있게) */
  private readonly tapErr: number[] = [];
  /** 타일마다 실패가 되는 판정 (원작 대회 규칙, JudgeRule) */
  private ruleAt: (ReadonlySet<string> | null)[] = [];
  /** 원작 KeyLimiter: 타일별 적용 중인 키 제한 (null = 없음) */
  private keyLimitAt: ({ floor: number; limit: number; exceed: 'ignore' | 'fail' | 'event'; tag?: string; once?: boolean } | null)[] = [];
  /** 키 제한에 등록된 키 (처음 누른 순서대로, 터치는 모두 'touch') */
  private keySet = new Set<string>();
  private keyLimitFired = false;
  private failAt = 0;
  private clearAt = 0;
  private resumeAt = 0;
  private orbiterPos = { x: 0, y: 0 };
  /** 카메라가 따라가는 행성 위치 (화면 좌표) — 이것만 부드럽게 따라가고, 오프셋·줌·회전·타일 기준은 원작 이징 그대로. */
  private camPivot = { x: 0, y: 0 };
  private tickerFn = () => {
    const t = performance.now();
    this.frame();
    this.frameCpu = performance.now() - t;
  };
  private lastStatsAt = 0;
  /** 곡 길이 (초): 음원 길이, 없으면 마지막 타일 시각 */
  private get songLength(): number {
    const d = (this.buffer as { duration?: number } | null | undefined)?.duration;
    return d && d > 0 ? d : this.chart.tiles[this.chart.finish]?.time ?? 0;
  }
  /** 지난 프레임 계산 시간 (ms, 진단용) */
  private frameCpu = 0;
  private visHandler = () => {
    if (document.hidden && this.state === 'playing') this.pause();
  };

  constructor(private readonly opts: GameOptions) {
    this.chart = compileChart(opts.pkg.level);
    this.timeline = new VisualTimeline(this.chart);
    this.autoplay = !!opts.autoplay;
    this.noFail = !!opts.noFail;
    this.speed = settings.playbackSpeed > 0 ? settings.playbackSpeed : 1;
    this.pitch = this.chart.level.settings.pitch * this.speed;
    // 자동 시험용: window.__orbitStartAt = 곡 시각(초)이면 그 시각의 타일부터 시작 (긴 곡을 처음부터 틀지 않고 원작 녹화와 비교)
    const startAt = (window as unknown as { __orbitStartAt?: number }).__orbitStartAt;
    let sf = opts.startFloor ?? 0;
    if (typeof startAt === 'number') while (sf + 1 < this.chart.finish && this.chart.times[sf + 1] <= startAt) sf++;
    this.startFloor = Math.max(0, Math.min(sf, this.chart.finish - 1));
    // 타격음 바꾸기는 타일 기준, 소리 재생은 시각 기준
    const n = this.chart.tiles.length;
    this.hitKind = new Array(n).fill(null);
    this.hitVol = new Float32Array(n).fill(1);
    const sets = this.chart.level.actions.filter((a) => a.type === 'Sound' && !a.cond && (a.hitsound !== undefined || a.hitVolume !== undefined)).sort((a, b) => a.floor - b.floor);
    let kind: string | null = null;
    let vol = 1;
    let si = 0;
    for (let i = 0; i < n; i++) {
      while (si < sets.length && sets[si].floor <= i) {
        const a = sets[si++];
        if (a.type !== 'Sound') continue;
        if (a.hitsound !== undefined) kind = a.hitsound;
        if (a.hitVolume !== undefined) vol = a.hitVolume;
      }
      this.hitKind[i] = kind;
      this.hitVol[i] = vol;
    }
    this.plays = this.chart.visual
      .filter((v) => v.action.type === 'Sound' && !!v.action.play)
      .map((v) => ({ time: v.time, sound: (v.action as { play: string }).play, volume: (v.action as { volume?: number }).volume ?? 1 }))
      .sort((a, b) => a.time - b.time);
  }

  /** 타격음을 박자에 맞춰 미리 예약하는지 (원작에서 불러온 맵은 원작처럼 항상). */
  private get scheduledHits(): boolean {
    return settings.autoHitSound || this.opts.pkg.imported === 'adofai';
  }

  /** 타일 i의 타격음 (when = ctx 시각). */
  private hitSound(i: number, when?: number, scheduled = false): void {
    const k = this.hitKind[i] ?? null;
    if (k === 'None') return;
    const v = this.hitVol[i] ?? 1;
    if (v <= 0) return;
    this.sfx.hit(when, scheduled, k, v);
  }

  /** 곡 재생 배율 = 레벨 pitch × 플레이 속도 (게임 중에는 고정). */
  private readonly pitch: number;
  /** 터치 기기면 원작 모바일 판정 (최소 시간이 더 넉넉) */
  private readonly mobile = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  async start(): Promise<void> {
    // 불러오는 동안에도 단축키를 막는다 (예전엔 다 불러온 뒤에야 켜져, 그 사이 Ctrl+P를 누르면 인쇄 창이 떴다). 눌린 키는 begin에서 버린다
    this.input.onEscape = () => this.togglePause();
    this.input.attach();
    // 판정 규칙 → 타일별
    const rules = this.chart.level.actions.filter((a) => a.type === 'JudgeRule').sort((a, b) => a.floor - b.floor) as { floor: number; fail: string[] }[];
    this.ruleAt = new Array(this.chart.tiles.length).fill(null);
    let ri = 0;
    let cur: ReadonlySet<string> | null = null;
    for (let i = 0; i < this.chart.tiles.length; i++) {
      while (ri < rules.length && rules[ri].floor <= i) cur = rules[ri++].fail.length ? new Set(rules[ri - 1].fail) : null;
      this.ruleAt[i] = cur;
    }
    // 키 제한 → 타일별
    const kls = this.chart.level.actions.filter((a) => a.type === 'KeyLimit').sort((a, b) => a.floor - b.floor) as { floor: number; limit: number; exceed: 'ignore' | 'fail' | 'event'; tag?: string; once?: boolean }[];
    this.keyLimitAt = new Array(this.chart.tiles.length).fill(null);
    let ki = 0;
    let kcur: (typeof kls)[number] | null = null;
    for (let i = 0; i < this.chart.tiles.length; i++) {
      while (ki < kls.length && kls[ki].floor <= i) kcur = kls[ki++].limit > 0 ? kls[ki - 1] : null;
      this.keyLimitAt[i] = kcur;
    }
    stage.fitWide = settings.fitWide && this.fromAdofai;
    stage.setFrameAspect(settings.lockAspect && this.fromAdofai ? 16 / 9 : null);
    const hud = this.opts.hud;
    hud.setLoading?.('음악 불러오는 중…');
    this.buffer = await loadPackageAudio(this.opts.pkg);
    await this.eng.resume();
    this.track = new TrackView(this.chart, this.timeline, { outline: settings.trackOutline });
    this.planets = new PlanetsView(settings.trackOutline);
    this.fx = new FxView();
    const pkg = this.opts.pkg;
    this.deco = new DecorationView(
      this.chart,
      this.timeline,
      (name) => fileUrl(pkg, name),
      (name) => {
        const d = findFile(pkg.files, name);
        return d ? imageSize(d) : null;
      },
    );
    this.deco.tileLayer = this.track.tileLayer;
    // 장식·배경 그림을 시작 전에 모두 올려 둔다 (원작처럼 — 처음 보일 때 불러오면 늦게 뜨거나 흐렸다)
    const bgUrls = [...new Set(this.chart.level.actions.flatMap((a) => (a.type === 'Background' && a.image ? [a.image] : [])))]
      .map((n) => fileUrl(pkg, n))
      .filter((u): u is string => !!u);
    let bgDone = 0;
    let decoDone = 0;
    let decoTotal = 0;
    const show = () => {
      const total = decoTotal + bgUrls.length;
      if (total) hud.setLoading?.(`그림 불러오는 중… ${decoDone + bgDone} / ${total}`);
    };
    show();
    await Promise.all([
      this.deco.preload(stage.app.renderer, (d, t) => {
        decoDone = d;
        decoTotal = t;
        show();
      }),
      ...bgUrls.map((u) =>
        stage.loadBackground(u).then(() => {
          bgDone++;
          show();
        }),
      ),
    ]);
    hud.setLoading?.(null);
    if (this.dead) return;
    this.screenFx = new ScreenFx();
    stage.clearWorld();
    // 배경 층에만 거는 필터가 있으면 트랙 뒤 장식을 배경 층으로 옮겨 따로 필터를 건다
    this.backFx = this.chart.level.actions.some((a) => a.type === 'Filter' && a.plane === 'back') ? new ScreenFx() : null;
    if (this.backFx) {
      stage.backWorld.addChild(this.deco.behind);
      stage.world.addChild(this.track.container, this.planets.container, this.deco.front, this.fx.container);
    } else stage.world.addChild(this.deco.behind, this.track.container, this.planets.container, this.deco.front, this.fx.container);
    stage.screenLayer.addChild(this.screenFx.weather);
    // 뒤 버퍼(화면을 한 번 더 옮겨 그림)는 섞기 모드 장식을 쓰는 레벨에서만
    stage.setBackBuffer((this.chart.level.decorations ?? []).some((d) => d.blend === 'overlay' || d.blend === 'soft-light' || d.blend === 'difference'));
    installInvertBlend(stage.app.renderer);
    this.warmShaders();
    // 카메라가 따라가는 행성 위치 (월드, y 위쪽) — '직전 위치 기준' 카메라가 지금 중심을 계산할 때 쓴다
    this.timeline.playerPos = () => ({ x: this.camPivot.x, y: -this.camPivot.y });
    document.addEventListener('visibilitychange', this.visHandler);
    // 파일을 다시 불러오면 id가 바뀌므로 제목·작곡가·타일 수로 기억한다
    const meta = this.chart.level.meta;
    stage.beginPlay(`${meta.title}|${meta.artist ?? ''}|${this.chart.tiles.length}`, settings.graphics);
    this.playing = true;
    stage.app.ticker.add(this.tickerFn);
    this.eng.setMusicVolume(settings.musicVolume);
    this.eng.setSfxVolume(settings.sfxVolume);
    this.begin(this.startFloor, false);
  }

  /**
   * 화면 효과 셰이더를 시작 전에 모두 컴파일해 둔다.
   * 셰이더는 처음 쓰는 순간 컴파일되는데, 태블릿·폰에서는 한 번에 수십~수백 ms가 걸려 곡 도중 효과가 켜질 때마다
   * 화면이 멈칫했다 (QuomodocunquizE: 처음 40초 동안 15번). 연출 시간표를 처음부터 끝까지 훑어 이 레벨이 쓰는 효과
   * 조합을 모두 찾아, 작은 그림에 한 번씩 그려 컴파일한다. 장식 섞기 모드·가림막·반복 그림도 같이.
   */
  private warmShaders(): void {
    const r = stage.app.renderer;
    const t0 = performance.now();
    const rt = RenderTexture.create({ width: 16, height: 16 });
    const box = new Container();
    const spr = new Sprite(Texture.WHITE);
    spr.setSize(16, 16);
    box.addChild(spr);
    const seen = new Set<unknown>();
    let compiled = 0;
    const draw = (fs: Filter[]) => {
      let fresh = false;
      for (const f of fs) {
        const prog = (f as unknown as { glProgram?: unknown }).glProgram ?? f;
        if (!seen.has(prog)) {
          seen.add(prog);
          fresh = true;
        }
      }
      if (!fresh) return;
      box.filters = fs;
      try {
        r.render({ container: box, target: rt, clear: true });
        compiled++;
      } catch {
        /* 못 그리면 처음 쓸 때 컴파일된다 */
      }
      box.filters = [];
    };
    try {
      // 자동 화질이 도중에 효과를 끌 수 있으니 켠 것·끈 것 둘 다 (그 순간 컴파일하느라 멈칫하지 않게)
      const lites = settings.reduceEffects || settings.graphics === 'low' ? [true] : settings.graphics === 'auto' ? [false, true] : [false];
      const tl = new VisualTimeline(this.chart);
      const glow = this.chart.level.settings.glow ?? 1;
      // 훑을 시각: 연출 이벤트마다(시작 직후·중간) + 0.25초 간격
      const end = (Number.isFinite(this.chart.lastTime) ? this.chart.lastTime : 0) + 2;
      const times: number[] = [];
      for (const ev of this.chart.visual) if (Number.isFinite(ev.time)) times.push(ev.time + 0.01, ev.time + 0.3);
      for (let t = -5; t < end; t += 0.25) times.push(t);
      times.sort((a, b) => a - b);
      let last = -Infinity;
      for (const t of times) {
        if (t - last < 0.005) continue;
        last = t;
        tl.update(t);
        const scroll: [number, number] = [tl.screenScroll[0] * t, tl.screenScroll[1] * t];
        for (const lite of lites) {
          draw(this.screenFx.worldFilters(tl.bloom, lite, glow));
          draw(this.screenFx.filters(tl.filters, tl.bloom, t, lite, { x: 0, y: 0 }, { tile: tl.screenTile, scroll }));
          if (this.backFx) {
            const bm = new Map<string, FilterState>();
            for (const [k, v] of tl.filters) if (k.startsWith('bg:')) bm.set(k.slice(3), v);
            if (bm.size) draw(this.backFx.filters(bm, { intensity: 0, threshold: 1, color: 0xffffff }, t, lite));
          }
        }
        if (performance.now() - t0 > 4000) break; // 아주 긴 레벨: 나머지는 처음 쓸 때
      }
      // 모션 블러·흐림 (카메라 속도에 따라 켜짐)
      if (tl.filters.size || this.chart.visual.some((e) => e.action.type === 'Filter')) {
        draw(this.screenFx.filters(new Map([['Blur', { intensity: 1 }]]), { intensity: 0, threshold: 1, color: 0xffffff }, 0, lites[0]));
      }
      // 장식: 섞기 모드·가림막·반복 그림
      const decos = this.chart.level.decorations ?? [];
      const extra: Container[] = [];
      for (const b of new Set(decos.flatMap((d) => (d.blend ? [d.blend] : [])))) {
        const s = new Sprite(Texture.WHITE);
        s.setSize(8, 8);
        s.blendMode = b;
        extra.push(s);
      }
      if (decos.some((d) => d.mask === 'inside' || d.mask === 'outside')) {
        const m = new Sprite(Texture.WHITE);
        m.setSize(8, 8);
        const s = new Sprite(Texture.WHITE);
        s.setSize(8, 8);
        s.setMask({ mask: m, channel: 'alpha' });
        const c = new Container();
        c.addChild(m, s);
        extra.push(c);
      }
      if (decos.some((d) => d.tile)) extra.push(new TilingSprite({ texture: Texture.WHITE, width: 8, height: 8 }));
      for (const c of extra) {
        box.addChild(c);
        try {
          r.render({ container: box, target: rt, clear: true });
          compiled++;
        } catch {
          /* 처음 쓸 때 */
        }
        box.removeChild(c);
        c.destroy({ children: true });
      }
    } catch (e) {
      console.warn('[ORBIT] 셰이더 미리 준비 실패', e);
    }
    box.destroy({ children: true });
    rt.destroy(true);
    console.info(`[ORBIT] 화면 효과 ${compiled}개 미리 준비 (${Math.round(performance.now() - t0)}ms)`);
  }

  /** 지금 화면이 덮는 월드 영역 */
  private viewBox(): ViewBox {
    const k = stage.baseScale * stage.camera.zoom;
    return { hw: stage.width / 2 / k, hh: stage.height / 2 / k, pad: 4 / k + Math.hypot(stage.camera.shakeX, stage.camera.shakeY) };
  }

  /** 설정 '보이는 범위' → 카메라 줌 배율 (125% = 0.8배) */
  private get viewZoom(): number {
    const r = settings.viewRange;
    return Number.isFinite(r) && r >= 50 && r <= 400 ? 100 / r : 1;
  }

  /** 불러오는 중에 나가면 시작하지 않는다 */
  private dead = false;
  /** stage.beginPlay를 불렀는지 */
  private playing = false;

  destroy(): void {
    this.dead = true;
    stage.app.ticker.remove(this.tickerFn);
    stage.setBackBuffer(true); // 에디터·타이틀 화면은 그대로
    if (this.playing) stage.endPlay();
    stage.bg.renderable = true;

    document.removeEventListener('visibilitychange', this.visHandler);
    this.input.detach();
    this.eng.stop();
    this.eng.cancelScheduled();
    if (this.eng.ctx.state === 'suspended') void this.eng.ctx.resume();
    stage.clearWorld();
    this.track?.destroy();
    this.planets?.container.destroy({ children: true });
    this.fx?.container.destroy({ children: true });
    this.deco?.destroy();
    if (this.screenFx) {
      stage.screenLayer.removeChild(this.screenFx.weather);
      this.screenFx.weather.destroy({ children: true });
    }
    stage.setScreenFilters([]);
    stage.setWorldFilters([]);
    stage.setBackFilters([]);
    stage.setMirrors(false);
    stage.fitWide = false;
    stage.setFrameAspect(null);
    stage.camera.shakeX = 0;
    stage.camera.shakeY = 0;
    stage.clearBackgrounds();
    stage.setBackgroundVideo(null);
  }

  /** floor에서 시작 (체크포인트 재개면 2박 전부터). */
  private begin(floor: number, resume: boolean): void {
    const ch = this.chart;
    if (this.eng.ctx.state === 'suspended') void this.eng.ctx.resume();
    this.resumeAt = 0;
    this.pausedSong = null;
    this.cur = floor;
    this.keySet.clear();
    this.keyLimitFired = false;
    this.beginFloor = floor;
    this.hold = null;
    this.held.clear();
    this.input.clear();
    this.overload.reset();
    this.fx.clear();
    this.opts.hud.showFail(null);
    this.planets.setVisible(true);
    this.planets.setAlpha(1, 1);

    const tile = ch.tiles[floor];
    const prevBpm = ch.tiles[Math.max(0, floor - 1)].bpm;
    let songStart: number;
    const ticks: number[] = [];
    if (floor === 0 && !resume) {
      // 원작처럼 마지막 째깍 한 박 뒤가 첫 타격 (타일 1)
      const n = ch.level.settings.countdownTicks;
      const beat = 60 / tile.bpm;
      const firstHit = ch.tiles.length > 1 ? ch.tiles[1].time : tile.time;
      for (let k = n; k >= 1; k--) ticks.push(firstHit - k * beat);
      songStart = Math.min(0, firstHit - (n + 0.5) * beat);
    } else {
      // 이 타일에 서서 시작 → 다음 타일이 첫 타격, 째깍 두 번 뒤 한 박에 친다
      const beat = 60 / prevBpm;
      const nextHit = floor + 1 < ch.tiles.length ? ch.tiles[floor + 1].time : tile.time;
      const nb = 60 / tile.bpm;
      songStart = Math.min(resumeTime(ch, floor, 2) - 0.5 * beat, nextHit - 2.5 * nb);
      ticks.push(nextHit - 2 * nb, nextHit - nb);
    }
    this.eng.cancelScheduled();
    this.eng.play(this.buffer, songStart, this.pitch, ch.level.settings.volume, 0.15);
    for (const tt of ticks) this.sfx.tick(this.eng.ctxTimeForSong(tt), tt === ticks[ticks.length - 1]);
    this.schedIdx = floor + 1;
    this.playIdx = 0;
    while (this.playIdx < this.plays.length && this.plays[this.playIdx].time < songStart) this.playIdx++;
    this.timeline.reset();
    this.timeline.update(songStart);
    const p = this.track.pos(floor);
    this.camPivot = { x: p.x, y: p.y };
    const c0 = cameraCenter(this.timeline.camera, { x: p.x, y: -p.y });
    stage.camera.snap(c0.x, -c0.y, (Math.abs(this.timeline.camera.zoom) || 1) * this.viewZoom, this.timeline.camera.rotation + (this.timeline.camera.zoom < 0 ? 180 : 0));
    this.state = 'playing';
  }

  private togglePause(): void {
    if (this.state === 'playing') this.pause();
    else if (this.state === 'paused') this.resume();
    else if (this.state === 'failed' || this.state === 'cleared') this.opts.onQuit();
  }

  /** 진단 정보 (주소에 ?debug를 붙이면 화면에 표시). */
  /** 원작(얼음과 불의 춤)에서 온 레벨인지 — 변환 표시가 없어도 묶음에 .adofai가 있으면 */
  private get fromAdofai(): boolean {
    const p = this.opts.pkg;
    if (p.imported === 'adofai' || p.level.meta.origin === 'adofai' || p.source?.toLowerCase().endsWith('.adofai')) return true;
    if ([...p.files.keys()].some((n) => n.toLowerCase().endsWith('.adofai'))) return true;
    // 표시가 없는 예전 저장본: 원작처럼 장식으로 화면을 꾸민 레벨이면 원작 화면 기준으로 본다
    return (p.level.decorations?.length ?? 0) > 0;
  }

  /** 프레임 표시용 한 줄 */
  perfLine(): string {
    const q = stage.qualityLevel;
    return `${Math.round(stage.fps)} fps${stage.capped60 ? ' (절반 고정)' : ''} · 최대 ${stage.worstMs.toFixed(0)}ms · 계산 ${this.frameCpu.toFixed(1)}ms · 그리기 ${stage.renderMs.toFixed(1)}ms · 타일 ${this.track.visibleCount}${q ? ` · 화질 −${q}` : ''}`;
  }

  diag(): string[] {
    const lv = this.chart.level;
    const decos = lv.decorations ?? [];
    const st = this.deco?.stats;
    const tl = this.timeline;
    const shown = tl.decos.filter((d) => d.visible && d.opacity * d.calpha > 0.01).length;
    const out = [
      `버전 ${__BUILD__} · 파일 ${this.opts.pkg.files.size}개 · 원작 변환 ${this.opts.pkg.imported ? '예' : '아니오'}`,
      `타일 ${this.chart.tiles.length} · 이벤트 ${lv.actions.length} · 장식 ${decos.length} (지금 보이는 것 ${shown})`,
      `음원 ${this.opts.pkg.synthesized ? '없음(합성 비트)' : '있음'} · 곡 시각 ${this.eng.songTime(performance.now()).toFixed(2)}초`,
    ];
    const adofais = [...this.opts.pkg.files.keys()].filter((n) => n.toLowerCase().endsWith('.adofai'));
    if (adofais.length) out.push(`원작 파일: ${this.opts.pkg.source ?? '?'} (묶음 안 .adofai ${adofais.length}개: ${adofais.slice(0, 4).join(', ')})`);
    if (st) {
      out.push(`그림: 올림 ${st.loaded} · 줄임 ${st.shrunk} · 크게 다시 ${st.upgraded} · 내림 ${st.unloaded} · 실패 ${st.failed} · 파일 없음 ${st.missing}`);
      out.push(
        `그림 메모리 ${this.deco.textureMB.toFixed(0)} / ${this.deco.budgetMB.toFixed(0)}MB · 기다리는 그림 ${this.deco.waiting} · 미리 올림 ${st.cap ? `긴 변 ${st.cap}px까지 (${(st.preloadMs / 1000).toFixed(1)}초)` : '안 함'}`,
      );
      if (st.missingNames.length) out.push(`없는 파일: ${st.missingNames.slice(0, 6).join(', ')}`);
      if (st.failedNames.length) out.push(`실패한 파일: ${st.failedNames.slice(0, 6).join(', ')}`);
    }
    if (stage.contextLost) out.push('⚠ 그래픽 메모리 부족으로 화면이 꺼졌습니다 (새로고침 필요)');
    if (lowGpuRecently()) out.push('최근 3일 안에 그래픽 메모리 부족 기록 있음 → 그림을 작게 올리는 중');
    const nav = navigator as unknown as { deviceMemory?: number; hardwareConcurrency?: number };
    out.push(
      `기기 ${matchMedia('(pointer: coarse)').matches ? '터치' : 'PC'} · 메모리 ${nav.deviceMemory ?? '?'}GB · 코어 ${nav.hardwareConcurrency ?? '?'} · 화면 배율 ${window.devicePixelRatio} · ${screen.width}×${screen.height}`,
    );
    out.push(navigator.userAgent.replace(/Mozilla\/5\.0 |\(KHTML, like Gecko\) /g, '').slice(0, 140));
    out.push(this.perfLine());
    out.push(`원작 비율 고정 ${settings.lockAspect && this.fromAdofai ? '켜짐 (16:9)' : '꺼짐'}`);
    out.push(`원작 화면 맞춤 ${stage.fitWide ? '켜짐' : settings.fitWide ? '꺼짐 (원작 맵이 아님)' : '꺼짐 (설정)'} · 화면 ${Math.round(stage.width)}×${Math.round(stage.height)}`);
    out.push(`화질 단계 ${stage.qualityLevel} (0 = 최고 ~ 5, 느리면 자동으로 낮춤) · 화면 해상도 ${stage.app.renderer.resolution}배`);
    out.push(`필터 ${[...tl.filters.keys()].join(', ') || '없음'} · 빛 번짐 ${tl.bloom.intensity.toFixed(2)}`);
    return out;
  }

  /**
   * 일시정지: 오디오 장치를 멈추지(suspend) 않고 노래만 그 지점에서 멈춘다.
   * (휴대폰은 장치를 다시 켤 때 소리 지연이 달라져 재개 후 노래와 타일이 어긋났다)
   */
  pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.resumeAt = 0;
    this.pausedSong = this.eng.songTime();
    this.eng.stop();
    this.eng.cancelScheduled();
    this.opts.hud.setPaused(true);
  }

  /** 일시정지 해제: 카운트다운(1.5초)이 끝나는 순간 멈춘 지점부터 다시 들리게 재생을 예약한다. */
  resume(): void {
    if (this.state !== 'paused' || this.resumeAt) return;
    this.opts.hud.setPaused(false);
    const lead = 1.5;
    if (this.eng.ctx.state === 'suspended') void this.eng.ctx.resume();
    this.eng.play(this.buffer, this.pausedSong ?? this.eng.songTime(), this.pitch, this.chart.level.settings.volume, lead);
    this.resumeAt = performance.now() + lead * 1000;
  }

  quit(): void {
    this.opts.onQuit();
  }

  /** 실패 후 재시작 (가장 최근 체크포인트). */
  restart(fromStart = false): void {
    this.eng.stop();
    if (!fromStart && !this.opts.recordMode && this.lastCheckpoint > this.startFloor) {
      this.stats.truncateAfter(this.lastCheckpoint);
      this.stats.checkpointUses++;
      this.begin(this.lastCheckpoint, true);
    } else {
      this.stats.reset();
      this.lastCheckpoint = -1;
      this.begin(this.startFloor, this.startFloor > 0);
    }
  }

  // ───────────────────────── 판정 ─────────────────────────

  private windowsFor(floor: number) {
    // 원작과 같은 각도 기준 창 (완벽 30° · 약간 45° · 빠름/느림 60°, 빠른 곡은 최소 시간 보장)
    return adofaiWindows(beatMs(this.chart.tiles[floor], this.pitch), settings.difficulty, this.mobile, this.speed);
  }

  /** 입력의 판정용 곡 시각. */
  private judgeTime(perf: number): number {
    // 기기 오프셋(소리가 늦게 들리는 만큼) + 개인 입력 오프셋
    return this.eng.songTimeAtPerf(perf) - ((settings.inputOffset + this.devOffset) / 1000) * this.pitch;
  }
  /** 이번 프레임의 기기 오프셋 (ms) */
  private devOffset = 0;

  /** extra: 같은 프레임의 둘째 이후 누르기 (원작 멀티프레스 후보) */
  private handleInput(ev: InputEvent, extra = false): void {
    if (ev.kind === 'up') {
      this.held.delete(ev.id);
      if (this.state === 'playing' && this.hold && this.held.size === 0 && !this.autoAt(this.hold.floor)) {
        this.judgeRelease(this.judgeTime(ev.ts));
      }
      return;
    }
    this.held.add(ev.id);
    if (this.state === 'failed') {
      if (performance.now() - this.failAt > 800) this.restart();
      return;
    }
    if (this.state !== 'playing' || this.autoplay || this.hold) return;
    if (this.cur >= this.chart.finish) return;
    // 자동 진행 구간 (원작 AutoPlayTiles): 누르기는 무시
    if (this.chart.tiles[this.cur].auto) return;
    const ti = this.judgeTime(ev.ts);
    const target = this.chart.times[this.cur + 1];
    const e = ((ti - target) / this.pitch) * 1000;
    const w = this.windowsFor(this.cur);
    // 원작: 판정 창보다 이른 입력은 얼마나 이르든 모두 '너무 빠름' (scrMisc.GetHitMargin은 TooEarly에서 시작)
    const j = judgeError(e, w, Infinity);
    if (j === null) return;
    // 시작 카운트다운(3·2·1) 동안은 입력을 받지 않는다: (재)시작 뒤 첫 타격의 판정 창이 열리기 전 누르기는
    // 너무 빠름·과부하·멀티프레스·키 제한 어디에도 넣지 않는다 (카운트다운 중 연타로 시작도 전에 실패하던 문제)
    if (j === 'tooEarly' && this.cur === this.beginFloor) return;
    if (!this.keyAllowed(ev)) return;
    // 맵 규칙: 이 구간에서 금지된 판정이면 실패
    if (this.ruleAt[this.cur + 1]?.has(j)) {
      if (!this.noFail) {
        this.showJudge(this.cur + 1, j);
        this.fail('rule');
        return;
      }
      // 무적 모드: 위반만 세고 판정은 그대로 이어 간다
      this.stats.ruleBreaks++;
    }
    if (j === 'tooEarly' && extra) {
      // 원작 멀티프레스: 같은 프레임의 남는 키는 너무 빠름으로 치지 않는다 (연속으로 너무 자주면 멀티프레스 게이지)
      this.stats.multipresses++;
      if (this.overload.pushMulti()) this.fail('multipress');
      return;
    }
    if (j === 'tooEarly') {
      this.fireCond(this.cur, j, ti);
      this.stats.recordTooEarly(this.cur + 1);
      this.showJudge(this.cur + 1, j);
      this.opts.hud.hit?.(j, meterPos(e, w));
      if (this.overload.push()) this.fail('overload');
      return;
    }
    if (j === 'miss') {
      this.opts.hud.hit?.(j, meterPos(e, w));
      this.fail('miss');
      return;
    }
    this.opts.hud.hit?.(j, meterPos(e, w));
    this.tapErr.push(e + settings.inputOffset + this.devOffset);
    if (this.tapErr.length > 600) this.tapErr.splice(0, this.tapErr.length - 600);
    this.advance(j);
  }

  /**
   * 원작 KeyLimiter: 처음 누른 limit개의 키만 인정한다 (터치·마우스는 모두 한 키).
   * 그 밖의 키 — ignore면 무시, fail이면 실패, event면 태그 연출을 실행하고 무시. false = 이 입력은 판정하지 않는다.
   */
  private keyAllowed(ev: InputEvent): boolean {
    const kl = this.keyLimitAt[this.cur];
    if (!kl) return true;
    const key = ev.id.startsWith('p') ? 'touch' : ev.id;
    if (this.keySet.has(key)) return true;
    if (this.keySet.size < kl.limit) {
      this.keySet.add(key);
      return true;
    }
    if (kl.exceed === 'fail') {
      if (!this.noFail) this.fail('keyLimit');
      return false;
    }
    if (kl.exceed === 'event' && kl.tag && !(kl.once && this.keyLimitFired)) {
      this.keyLimitFired = true;
      this.timeline.trigger(kl.floor, kl.tag, this.judgeTime(ev.ts));
    }
    return false;
  }

  /** 원작 SetConditionalEvents: 타일 from에서 나간 판정이 조건에 맞으면 그 태그의 연출을 시작 */
  private fireCond(from: number, j: Judgment | 'loss', t0: number): void {
    const f = Math.max(0, Math.min(this.chart.finish, from));
    const c = this.chart.tiles[f]?.conds;
    if (!c) return;
    const tags = new Set<string>();
    if (j === 'loss') {
      if (c.loss) tags.add(c.loss);
    } else {
      const slot = c[j];
      if (slot) tags.add(slot);
      if (advances(j) && c.hit) tags.add(c.hit);
    }
    for (const tag of tags) this.timeline.trigger(f, tag, t0);
  }

  private advance(j: Judgment): void {
    this.fireCond(this.cur, j, this.chart.times[this.cur + 1]);
    this.cur++;
    this.stats.recordHit(this.cur, j);
    this.showJudge(this.cur, j);
    if (!this.scheduledHits) this.hitSound(this.cur);
    this.onArrive();
  }

  /** 타일 도착 처리 (체크포인트, 홀드, midspin, 클리어). */
  private onArrive(): void {
    const ch = this.chart;
    const now = performance.now();
    this.track.pulseTile(this.cur, now);
    const tile = ch.tiles[this.cur];
    if (tile.checkpoint) this.lastCheckpoint = this.cur;
    if (this.cur >= ch.finish) {
      this.clear();
      return;
    }
    if (tile.holdBeats > 0 || tile.holdToNext) {
      const toNext = tile.holdToNext;
      this.hold = { floor: this.cur, start: tile.time, release: toNext ? ch.times[this.cur + 1] : tile.time + (tile.holdBeats * 60) / tile.bpm, toNext };
      if (!this.autoAt(this.cur) && this.held.size === 0) this.judgeRelease(this.hold.start);
      return;
    }
    if (tile.midspin) {
      // 같은 입력으로 즉시 통과
      this.cur++;
      this.track.pulseTile(this.cur, now);
      this.onArrive();
    }
  }

  private judgeRelease(ti: number): void {
    const h = this.hold;
    if (!h) return;
    const e = ((ti - h.release) / this.pitch) * 1000;
    const w = this.windowsFor(h.floor);
    const j = judgeError(e, w, Infinity);
    if (j === null || j === 'tooEarly') {
      this.fail('holdEarly');
      return;
    }
    if (j === 'miss') {
      this.fail('holdLate');
      return;
    }
    this.hold = null;
    if (!this.autoAt(h.floor)) this.opts.hud.hit?.(j, meterPos(e, w));
    if (h.toNext) {
      // 떼기가 다음 타일 도착 판정
      if (this.chart.tiles[h.floor].auto && !this.autoplay) this.advanceAuto();
      else this.advance(j);
      return;
    }
    this.stats.recordRelease(h.floor, j);
    this.showJudge(h.floor, j);
  }

  /** 이 타일에서 나가는 입력을 게임이 대신 하는지 (자동 플레이 또는 원작 AutoPlayTiles 구간) */
  private autoAt(floor: number): boolean {
    return this.autoplay || (this.chart.tiles[floor]?.auto ?? false);
  }

  /** 자동 진행 구간의 타일 통과 — 판정·정확도에는 넣지 않는다 */
  private advanceAuto(): void {
    this.cur++;
    if (!this.scheduledHits) this.hitSound(this.cur);
    this.onArrive();
  }

  private showJudge(floor: number, j: Judgment): void {
    const now = performance.now();
    const p = this.track.pos(floor);
    if (advances(j) && !settings.reduceEffects) this.fx.ring(p.x, p.y, JUDGE_COLOR[j], now);
    // 원작 Hide(판정 글자): 출발 타일 기준
    if (settings.showJudgeText && !this.chart.tiles[Math.max(0, floor - 1)].hideJudge) this.fx.text(JUDGE_LABEL[j], JUDGE_COLOR[j], p.x, p.y, now);
  }

  private fail(reason: FailReason): void {
    if (this.state !== 'playing') return;
    if (this.noFail) {
      this.survive(reason);
      return;
    }
    this.fireCond(this.cur, reason === 'miss' ? 'miss' : 'loss', this.eng.songTime(performance.now()));
    if (reason === 'miss') this.fireCond(this.cur, 'loss', this.eng.songTime(performance.now()));
    this.state = 'failed';
    this.failAt = performance.now();
    this.stats.fails++;
    this.hold = null;
    this.eng.cancelScheduled();
    this.eng.stop(true);
    this.sfx.fail();
    const aIsPivot = this.cur % 2 === 0;
    this.fx.explode(this.orbiterPos.x, this.orbiterPos.y, aIsPivot ? COLOR_B : COLOR_A, this.failAt);
    this.planets.setAlpha(aIsPivot ? 1 : 0, aIsPivot ? 0 : 1);
    this.planets.clearTail();
    this.opts.hud.showFail(FAIL_LABEL[reason], this.offsetHint);
  }

  /** 무적 모드: 실패 대신 기록하고 계속 (놓친 타일은 '놓침'으로 넘어간다). */
  private survive(reason: FailReason): void {
    switch (reason) {
      case 'miss': {
        this.fireCond(this.cur, 'miss', this.chart.times[this.cur + 1]);
        this.cur++;
        this.stats.recordHit(this.cur, 'miss');
        this.showJudge(this.cur, 'miss');
        this.onArrive();
        break;
      }
      case 'overload':
      case 'multipress':
        this.stats.overloads++;
        this.overload.reset();
        this.showJudgeText(this.cur + 1, reason === 'overload' ? '과부하' : '멀티프레스', JUDGE_COLOR.tooEarly);
        break;
      case 'holdEarly':
      case 'holdLate': {
        const h = this.hold;
        this.stats.holdFails++;
        this.hold = null;
        if (h?.toNext) {
          // 떼기가 다음 타일 판정이므로 그 타일을 놓친 것으로 넘어간다
          this.cur++;
          this.stats.recordHit(this.cur, 'miss');
          this.showJudge(this.cur, 'miss');
          this.onArrive();
        } else if (h) {
          this.stats.recordRelease(h.floor, 'miss');
          this.showJudge(h.floor, 'miss');
        }
        break;
      }
      case 'rule':
        this.stats.ruleBreaks++;
        break;
    }
  }

  private showJudgeText(floor: number, label: string, color: number): void {
    if (!settings.showJudgeText) return;
    const p = this.track.pos(floor);
    this.fx.text(label, color, p.x, p.y, performance.now());
  }

  private clear(): void {
    this.state = 'cleared';
    this.clearAt = performance.now();
    this.hold = null;
    this.sfx.clear();
    const p = this.track.pos(this.chart.finish);
    if (!settings.reduceEffects) this.fx.explode(p.x, p.y, 0xffffff, this.clearAt, 48);
  }

  private result(): GameResult {
    return {
      accuracy: this.stats.accuracy(),
      xAccuracy: this.stats.xAccuracy(),
      counts: this.stats.counts(),
      maxStreak: this.stats.maxStreak,
      checkpointUses: this.stats.checkpointUses,
      allPerfect: this.stats.isAllPerfect() && this.speed >= 1,
      flawless: this.stats.isFlawless() && this.startFloor === 0 && this.speed >= 1,
      autoplay: this.autoplay,
      noFail: this.noFail,
      overloads: this.stats.overloads,
      ruleBreaks: this.stats.ruleBreaks,
      holdFails: this.stats.holdFails,
      speed: this.speed,
      offsetHint: this.offsetHint,
    };
  }

  /** 지금까지 친 타이밍으로 본 오프셋 추천 (median = 개인 입력 오프셋을 뺀 뒤의 추천 기기 오프셋 기준값). 자동 플레이·데이터 부족이면 null. */
  get offsetHint(): OffsetHint | null {
    return this.autoplay ? null : analyzeOffsets(this.tapErr);
  }

  // ───────────────────────── 프레임 ─────────────────────────

  private frame(): void {
    const now = performance.now();
    const ch = this.chart;
    const hud = this.opts.hud;

    if (this.state === 'paused' && this.resumeAt) {
      const left = this.resumeAt - now;
      hud.setResumeCountdown(left > 0 ? Math.ceil(left / 500) : null);
      if (left <= 0) {
        this.resumeAt = 0;
        this.input.clear();
        this.state = 'playing';
        // 타격음·효과음은 재개 지점부터 다시 예약
        const from = this.pausedSong ?? 0;
        this.pausedSong = null;
        this.schedIdx = this.cur + 1;
        this.playIdx = 0;
        while (this.playIdx < this.plays.length && this.plays[this.playIdx].time < from) this.playIdx++;
      }
    }

    // 입력 먼저 처리 (재시작 시 클럭이 바뀌므로 곡 시각은 그 뒤에 읽는다)
    // 원작처럼 한 프레임에 들어온 누르기를 한 묶음으로: 둘째부터는 남는 키(멀티프레스 후보)
    const evs = this.input.drain();
    const downs = evs.reduce((n, e) => n + (e.kind === 'down' ? 1 : 0), 0);
    if (downs === 1) this.overload.single();
    let nth = 0;
    for (const ev of evs) this.handleInput(ev, ev.kind === 'down' && nth++ > 0);

    // 일시정지·재개 카운트다운 중에는 멈춘 시각 그대로 (카운트다운 동안 노래 시각은 뒤에서 다가온다)
    const t = this.state === 'paused' && this.pausedSong !== null ? this.pausedSong : this.eng.songTime(now);
    // 기기 오프셋: 소리가 D만큼 늦게 들리면 판정과 화면을 함께 D만큼 늦춘다 (원작 '기기 오프셋')
    this.devOffset = deviceOffsetMs();
    const tj = t - ((settings.inputOffset + this.devOffset) / 1000) * this.pitch;
    let tr = t + ((settings.visualOffset - this.devOffset) / 1000) * this.pitch;
    // 자동 시험용 (화면 비교): 이 시각에서 화면만 멈춘다
    const freeze = (window as unknown as { __orbitFreezeAt?: number }).__orbitFreezeAt;
    let vcur = this.cur; // 화면에 그릴 현재 타일 (멈춤 시험 중에는 그 시각의 타일)
    if (typeof freeze === 'number' && tr > freeze) {
      tr = freeze;
      while (vcur > 0 && ch.tiles[vcur].time > tr) vcur--;
    }

    if (this.state === 'playing') {
      // 자동 플레이
      // (원작 AutoPlayTiles 구간도 같은 방식, 단 판정에는 넣지 않는다)
      for (let guard = 0; this.state === 'playing' && guard < 100000; guard++) {
        const h = this.hold as Hold | null;
        if (h) {
          if (this.autoAt(h.floor) && tj >= h.release) this.judgeRelease(h.release);
          else break;
        } else if (this.cur < ch.finish && this.autoAt(this.cur) && tj >= ch.times[this.cur + 1]) {
          if (this.autoplay) {
            this.opts.hud.hit?.('perfect', 0);
            this.advance('perfect');
          } else this.advanceAuto();
        } else break;
      }
      // 홀드 떼기 시간 초과
      if (this.state === 'playing' && this.hold && !this.autoAt(this.hold.floor)) {
        const w = this.windowsFor(this.hold.floor);
        if (tj > this.hold.release + ((w.grace ?? w.far) / 1000) * this.pitch) this.fail('holdLate');
      }
      // 놓침
      // (무적 모드는 한 프레임에 여러 타일을 놓칠 수 있어 따라잡을 때까지)
      for (let guard = 0; this.state === 'playing' && !this.hold && this.cur < ch.finish && guard < 10000; guard++) {
        const w = this.windowsFor(this.cur);
        if (tj > ch.times[this.cur + 1] + ((w.grace ?? w.far) / 1000) * this.pitch) {
          this.opts.hud.hit?.('miss', 1);
          this.fail('miss');
        } else break;
        if (!this.noFail) break;
      }
      // 자동 타격음 예약
      if (this.scheduledHits && this.state === 'playing') {
        while (this.schedIdx <= ch.finish && ch.times[this.schedIdx] < t + 0.35) {
          const i = this.schedIdx++;
          if (i > 0 && ch.times[i] === ch.times[i - 1] && i - 1 > this.beginFloor) continue;
          if (ch.times[i] > t - 0.01) this.hitSound(i, this.eng.ctxTimeForSong(ch.times[i]), true);
        }
      }
      // 원작 PlaySound
      while (this.state === 'playing' && this.playIdx < this.plays.length && this.plays[this.playIdx].time < t + 0.35) {
        const pl = this.plays[this.playIdx++];
        if (pl.time > t - 0.05) this.sfx.hit(this.eng.ctxTimeForSong(pl.time), true, pl.sound, pl.volume);
      }
    }

    // ── 렌더 ──
    // 화면 끊김 (원작 SetFrameRate): 그리는 시각을 초당 fps 단계로 끊는다
    const fpsQ = this.timeline.fps;
    if (fpsQ > 0 && !settings.reduceEffects) tr = Math.floor(tr * fpsQ) / fpsQ;
    (window as unknown as { __orbitSongTime?: number }).__orbitSongTime = tr; // 자동 시험용 (화면 비교)
{ const _t = performance.now(); this.timeline.update(tr); prof('timeline', _t); }
    // 과부하 게이지 회복: 지나간 박 수만큼 (원작: 그 타일 BPM 기준)
    if (this.state === 'playing' && tr > this.overloadT) this.overload.recover(((tr - this.overloadT) * ch.tiles[Math.min(this.cur, ch.finish)].bpm) / 60);
    this.overloadT = tr;
    const tl = this.timeline;
    const reduce = settings.reduceEffects;
    // 그래픽 품질 '낮음': 빛 번짐·잡음·색 번짐·글리치처럼 화면 전체를 여러 번 그리는 효과를 끈다 (레벨 모습을 만드는 흐림·색은 남김)
    stage.graphics = settings.graphics;
    const lite = reduce || stage.lite;
    // 잔상(원작 HallOfMirrors)은 화면을 지우지 않는 것 — 배경 그림·영상이 있으면 원작도 매 프레임 그것이 화면을 다시 덮어
    // 잔상이 남지 않는다. 우리처럼 트랙 층만 계속 겹치면 반투명 구름·노이즈가 쌓여 불투명한 회색이 됐다 (Plum - Timeline)
    stage.setMirrors(tl.mirrors && !reduce && !tl.bgImage && !tl.bgVideo);
    this.planets.setSize(tl.planetSize);
    stage.setBackground(tl.bgColor);
    stage.setBackgroundImage(tl.bgImage ? fileUrl(this.opts.pkg, tl.bgImage) : null, { fit: tl.bgFit, tint: tl.bgTint, opacity: tl.bgOpacity });
    stage.setBackgroundVideo(
      tl.bgVideo ? fileUrl(this.opts.pkg, tl.bgVideo) : null,
      this.state === 'playing' || this.state === 'cleared' ? tr - tl.bgVideoOffset : null,
      this.pitch,
      { loop: tl.bgVideoLoop, opacity: Math.max(tl.bgOpacity, tl.bgImage ? 0 : 1) },
    );

    const tile = ch.tiles[vcur];
    const pivot = this.track.pos(vcur);
    // 원작 홀드 타일: 누르는 동안 축 행성이 긴 홀드 타일을 따라 다음 타일 쪽으로 미끄러진다
    if (tile.holdEnd && tile.duration > 0) {
      const k = Math.max(0, Math.min(1, (tr - tile.time) / tile.duration));
      pivot.x += tile.holdEnd.x * k;
      pivot.y -= tile.holdEnd.y * k;
    }
    const angle = orbiterAngle(tile, tr);
    const tail: number[] = [];
    for (let k = 1; k <= 8; k++) {
      const tt = tr - (k * 0.15) / 8;
      if (tt < tile.time - 0.01) break;
      tail.push(orbiterAngle(tile, tt));
    }
    const holdProgress = this.hold ? (tr - this.hold.start) / (this.hold.release - this.hold.start) : null;
    const aIsPivot = vcur % 2 === 0;
    if (this.state !== 'failed') {
      // 행성 3개: 셋째 행성은 공전 행성의 60° 뒤를 따라 돈다
      const third = tile.planets === 3 && this.state !== 'cleared' ? angle - dirSign(tile.dir) * 60 : null;
      this.orbiterPos = this.planets.update(pivot, angle, TILE_LEN * tl.planetRadius, this.state === 'cleared' ? [] : tail, aIsPivot, holdProgress, third);
    }

    const cam = tl.camera;
    // 카메라 중심: 기준점(행성·타일·월드·직전 위치) + 오프셋 — 월드는 y 위쪽, 화면은 y 아래쪽
    const dt = stage.tick();
    const fk = 1 - Math.exp(-8 * dt);
    this.camPivot.x += (pivot.x - this.camPivot.x) * fk;
    this.camPivot.y += (pivot.y - this.camPivot.y) * fk;
    const cc = cameraCenter(cam, { x: this.camPivot.x, y: -this.camPivot.y });
    const px0 = stage.camera.x;
    const py0 = stage.camera.y;
    // 음수 줌(원작 화면 뒤집기) = 절댓값 배율 + 180° 회전
    const flip = cam.zoom < 0;
    stage.camera.snap(cc.x, -cc.y, (Math.abs(cam.zoom) || 1) * this.viewZoom, (reduce ? 0 : cam.rotation) + (flip ? 180 : 0));
    const sc = stage.baseScale * stage.camera.zoom;
    const motion = dt > 0 ? { x: ((stage.camera.x - px0) * sc) / dt, y: ((stage.camera.y - py0) * sc) / dt } : { x: 0, y: 0 };
    stage.camera.shakeX = reduce ? 0 : tl.shakeX;
    stage.camera.shakeY = reduce ? 0 : -tl.shakeY;
    // 지진 (원작 확장 필터 EarthQuake): 켜져 있는 동안 계속 흔들림
    const quake = tl.filters.get('Quake')?.intensity ?? 0;
    if (quake > 0 && !reduce) {
      stage.camera.shakeX += (Math.random() - 0.5) * 24 * quake;
      stage.camera.shakeY += (Math.random() - 0.5) * 24 * quake;
    }
    // 행성 기준 장식 (원작 RedPlanet·BluePlanet): A = 빨강(첫째), B = 파랑(둘째)
    this.deco.planetPos[0] = { x: this.planets.a.x, y: this.planets.a.y };
    this.deco.planetPos[1] = { x: this.planets.b.x, y: this.planets.b.y };
{ const _t = performance.now(); this.deco.update(stage.camera.x, stage.camera.y, stage.camera.rotation, tr, stage.camera.zoom, stage.baseScale * stage.camera.zoom * stage.app.renderer.resolution, this.viewBox()); prof('deco', _t); }
    // 불투명한 그림이 화면을 다 덮었으면 그 뒤는 그리지 않는다 (화면은 똑같다)
    stage.bg.renderable = this.deco.cover === 0;
    this.track.container.renderable = this.planets.container.renderable = this.deco.cover < 2;
    this.screenFx.screenH = stage.height;
    // 흐림·빛 번짐 계산 해상도 (자동 화질) — 바탕은 늘 화면 해상도
    this.screenFx.soft = stage.softScale;
    if (this.backFx) this.backFx.soft = stage.softScale;
    const _tf = performance.now();
    const glowFs = this.screenFx.worldFilters(tl.bloom, lite, this.chart.level.settings.glow ?? 1);
    const wideGlow = this.screenFx.bloomWide(tl.bloom);
    const worldFs = wideGlow ? [] : glowFs;
    stage.setWorldFilters(worldFs);
    const scroll: [number, number] = [tl.screenScroll[0] * tr, tl.screenScroll[1] * tr];
    const screenFs = this.screenFx.filters(tl.filters, tl.bloom, tr, lite, motion, { tile: tl.screenTile, scroll });
    if (wideGlow) screenFs.push(...glowFs);
    stage.setScreenFilters(screenFs);
    prof('fx', _tf);
    let backN = 0;
    if (this.backFx) {
      const bm = new Map<string, FilterState>();
      for (const [k, v] of tl.filters) if (k.startsWith('bg:')) bm.set(k.slice(3), v);
      const backFs = bm.size ? this.backFx.filters(bm, { intensity: 0, threshold: 1, color: 0xffffff }, tr, lite) : [];
      stage.setBackFilters(backFs);
      backN = backFs.length;
    }
    // 자동 시험용: 이번 프레임에 걸린 필터·보이는 장식 수 (성능 비교)
    const vis = (c: { children: { visible: boolean }[] }) => c.children.reduce((n, ch) => n + (ch.visible ? 1 : 0), 0);
    (window as unknown as { __orbitStage?: unknown }).__orbitStage = stage;
    (window as unknown as { __orbitTl?: unknown }).__orbitTl = this.timeline;
    (window as unknown as { __orbitCur?: unknown }).__orbitCur = this.cur;
    (window as unknown as { __orbitDeco?: unknown }).__orbitDeco = this.deco;
    (window as unknown as { __orbitStats?: unknown }).__orbitStats = {
      screen: screenFs.map((f) => f.constructor.name),
      world: worldFs.length,
      back: backN,
      planetSize: tl.planetSize,
      cur: this.cur,
      mirror: tl.mirrors,
      quality: stage.qualityLevel,
      decos: vis(this.deco.behind) + vis(this.deco.front),
      cover: this.deco.cover,
      tiles: this.track.visibleCount,
      tileIds: (window as unknown as { __orbitTileIds?: boolean }).__orbitTileIds ? [...this.track.visibleSet] : undefined,
      texMB: Math.round(this.deco.textureMB),
      img: { ...this.deco.stats, failedNames: undefined, missingNames: undefined, waiting: this.deco.waiting },
      frameMs: +this.frameCpu.toFixed(2),
      renderMs: +stage.renderMs.toFixed(2),
    };
    // 느린 기기면 필터 해상도부터 자동으로 낮춘다 (진행 중일 때만 잰다)
    if (this.state === 'playing') {
      stage.adaptQuality(stage.app.ticker.deltaMS, worldFs.length + screenFs.length + backN > 0);
      stage.adaptRate(stage.app.ticker.deltaMS, this.frameCpu + stage.renderMs, now);
    }
    this.screenFx.drawWeather(tl.filters, stage.width, stage.height, dt, reduce);
    const phase = beatPhaseAt(ch, tr);
    const frac = phase - Math.floor(phase);
    const pulse = settings.beatPulse && !reduce && this.state === 'playing' ? Math.exp(-frac * 6) : 0;
{ const _t = performance.now(); this.track.update({ passed: vcur, pulse, now, view: stage.viewRect(), time: tr }); prof('track', _t); }
    this.track.uprightTexts((stage.camera.rotation * Math.PI) / 180);
    this.fx.rotation = (stage.camera.rotation * Math.PI) / 180;
    this.fx.update(now);
    // 배경 면 플래시는 밝기를 낮추는 용도가 많아 효과 줄이기에서도 유지
    stage.frame(tl.flashColor, reduce ? 0 : tl.flashAlpha, tl.bgFlashColor, tl.bgFlashAlpha);
    // 가림막 장식 → 가림막 그림 (카메라 변환이 정해진 뒤)
    stage.world.updateLocalTransform();
{ const _t = performance.now(); this.deco.renderMask(stage.app.renderer, stage.world.localTransform, stage.width, stage.height); prof('mask', _t); }

    // HUD
    const _th = performance.now();
    hud.setProgress(ch.finish > 0 ? this.cur / ch.finish : 1);
    hud.setAccuracy(this.stats.accuracy(), this.stats.xAccuracy());
    // 진행 정보 오버레이 (0.1초마다면 충분)
    if (hud.setStats && now - this.lastStatsAt > 100) {
      this.lastStatsAt = now;
      hud.setStats({
        progress: ch.finish > 0 ? (this.cur / ch.finish) * 100 : 100,
        accuracy: this.stats.accuracy(),
        xAccuracy: this.stats.xAccuracy(),
        combo: this.stats.combo,
        tile: this.cur,
        total: ch.finish,
        time: Math.max(0, tr),
        length: this.songLength,
        counts: this.stats.counts(),
      });
    }
    const target = ch.tiles[this.beginFloor];
    const beat = 60 / ch.tiles[Math.max(0, this.beginFloor - 1)].bpm;
    const left = (target.time - tr) / beat;
    hud.setCountdown(this.state === 'playing' && left > 0 && left <= 3 ? String(Math.ceil(left)) : null);
    prof('hud', _th);

    if (this.state === 'cleared' && now - this.clearAt > 1500) {
      this.state = 'loading';
      this.eng.stop();
      this.opts.onClear(this.result());
    }
  }
}
