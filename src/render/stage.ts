import { Application, Container, Filter, RenderTexture, Sprite, Texture, TexturePool, TilingSprite } from 'pixi.js';
import { TILE_LEN } from '../core/math';
import { AutoQuality, FramePacer, LOWEST, QUALITY } from '../core/pacer';
import { loadPerf, lowGpuRecently, markLowGpu, savePerf } from './gpu';

/** 배경 그림 최대 긴 변 (px, 넘으면 줄여 올린다 — 화면을 덮는 크기면 충분) */
const BG_MAX_SIDE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? (lowGpuRecently() ? 2048 : 2560) : 4096;

// 필터(흐림·색·왜곡·빛 번짐)는 기본이 1배 해상도라, 휴대폰(2배 화면)에서 필터가 켜지면 화면 전체가 절반 해상도로 뭉개졌다.
// 화면 해상도를 따르게 한다 (필터를 만들기 전에).
Filter.defaultOptions.resolution = 'inherit';

/** WebGL이 끊겼을 때 안내 (새로고침하면 그림을 더 작게 올려 다시 그린다). */
function showContextLost(): void {
  if (document.getElementById('orbit-ctx-lost')) return;
  const box = document.createElement('div');
  box.id = 'orbit-ctx-lost';
  box.style.cssText =
    'position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);z-index:100;max-width:86vw;padding:16px 18px;border-radius:12px;background:#1b1d2b;color:#e8e8f0;font:14px/1.5 system-ui,sans-serif;text-align:center;box-shadow:0 8px 30px #0008';
  box.textContent = '그래픽 메모리가 부족해 화면이 꺼졌어요. 새로고침하면 그림을 더 작게 올려 다시 그립니다. (에디터 레벨은 저장돼 있어요)';
  const btn = document.createElement('button');
  btn.textContent = '새로고침';
  btn.className = 'btn primary';
  btn.style.cssText = 'display:block;margin:12px auto 0';
  btn.onclick = () => location.reload();
  box.appendChild(btn);
  document.body.appendChild(box);
}

interface Mote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  a: number;
}

/** 카메라 상태 (월드 좌표, y 반전된 화면 기준). */
export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  rotation = 0; // 도
  /** 화면 흔들림 (월드 단위, 보간 없이 그대로 더함). */
  shakeX = 0;
  shakeY = 0;
  /** 목표를 지수 감쇠로 따라감. dt: 초 (시각 보간 전용). */
  follow(tx: number, ty: number, tzoom: number, trot: number, dt: number, k = 6): void {
    const f = 1 - Math.exp(-k * dt);
    this.x += (tx - this.x) * f;
    this.y += (ty - this.y) * f;
    this.zoom += (tzoom - this.zoom) * (1 - Math.exp(-10 * dt));
    this.rotation += (trot - this.rotation) * (1 - Math.exp(-10 * dt));
  }
  snap(x: number, y: number, zoom = this.zoom, rot = this.rotation): void {
    this.x = x;
    this.y = y;
    this.zoom = zoom;
    this.rotation = rot;
  }
}

/** Pixi 앱 + 공통 레이어 (배경 입자, 월드, 플래시). 게임·에디터·타이틀이 공유한다. */
export class Stage {
  app!: Application;
  readonly bg = new Container();
  readonly world = new Container();
  /** 트랙 뒤 장식을 따로 둘 월드 (카메라는 world와 같게) — 배경 층 필터(원작 plane: Background)용 */
  readonly backWorld = new Container();
  /** 배경 + backWorld (배경 층 필터를 여기에 건다) */
  private readonly backPlane = new Container();
  /** world를 감싸는 변환 없는 층 — 화면 좌표 필터(빛 번짐)를 여기에 건다 */
  private readonly worldWrap = new Container();
  readonly overlay = new Container();
  /** 지난 프레임 그리기 CPU 시간 (ms) */
  renderMs = 0;
  private readonly flash = new Sprite(Texture.WHITE);
  /** 배경 면 플래시 (배경 이미지 위, 트랙 아래) */
  private readonly bgFlash = new Sprite(Texture.WHITE);
  private bgSprite: Sprite | TilingSprite | null = null;
  private bgImageUrl: string | null = null;
  private bgFit: 'cover' | 'contain' | 'unscaled' | 'tile' = 'cover';
  private bgTex: Texture | null = null;
  /**
   * 배경 그림 (주소 → 텍스처). 레벨 시작 전에 미리 올리고 레벨이 끝날 때 내린다.
   * 예전엔 배경이 바뀔 때마다 새로 불러와 그동안 배경이 비었고(깜빡임), 예전 텍스처를 내리지 않아 그래픽 메모리가 쌓였다.
   */
  private readonly bgCache = new Map<string, Promise<Texture | null>>();
  private readonly bgLoaded = new Map<string, Texture>();
  private bgVideoEl: HTMLVideoElement | null = null;
  private bgVideoSprite: Sprite | null = null;
  private bgVideoUrl: string | null = null;
  /** 날씨 입자 등 화면 좌표 오버레이 (플래시 아래). */
  readonly screenLayer = new Container();
  private motes: Mote[] = [];
  /** 떠다니는 점: 동그라미 그림 한 장을 나눠 쓰는 스프라이트 (예전엔 동그라미 70개를 매 프레임 다시 만들었다) */
  private readonly moteGfx = new Container();
  readonly camera = new Camera();
  private lastFrame = performance.now();
  private dt = 0.016;
  private bgColor = 0x0e0f16;

  async init(host: HTMLElement): Promise<void> {
    this.app = new Application();
    await this.app.init({
      resizeTo: host,
      background: this.bgColor,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
      preference: 'webgl',
      // 그래픽 카드가 둘인 노트북에서 느린 쪽(내장)을 고르지 않게
      powerPreference: 'high-performance',
      // 장식의 오버레이·소프트 라이트·차이 섞기 (원작 blendMode)
      useBackBuffer: true,
    });
    host.appendChild(this.app.canvas);
    // 그리기에 든 CPU 시간 (자동 시험·진단용)
    const renderer = this.app.renderer as unknown as { render: (o: unknown) => void };
    const render = renderer.render.bind(renderer);
    renderer.render = (o: unknown) => {
      const t = performance.now();
      render(o);
      if ((o as { container?: unknown }).container === this.app.stage) this.renderMs = performance.now() - t;
    };
    this.host = host;
    window.addEventListener('resize', this.layoutHost);
    // 화면 크기가 바뀌면(가로·세로 전환) Pixi가 예전 크기의 풀 텍스처를 지우는데, 필터 스택이 지난 프레임의
    // 입력 텍스처를 붙잡고 있어 다음 프레임부터 매번 오류가 나고 화면이 까매졌다 → 지우기 전에 참조를 끊는다
    const pool = TexturePool as unknown as { _pruneScreenTextures?: () => void };
    const prune = pool._pruneScreenTextures?.bind(TexturePool);
    const filterSys = (this.app.renderer as unknown as { filter?: { _filterStack?: ({ inputTexture: unknown } | undefined)[] } }).filter;
    if (prune) {
      pool._pruneScreenTextures = () => {
        for (const fd of filterSys?._filterStack ?? []) if (fd) fd.inputTexture = null;
        prune();
      };
    }
    this.baseRes = this.app.renderer.resolution;
    // 고주사율 화면을 절반으로 그릴 때: 화면 갱신마다 그릴지 정한다
    const ticker = this.app.ticker;
    const update = ticker.update.bind(ticker);
    ticker.update = (t?: number) => {
      if (this.pacer.tick(t ?? performance.now())) update(t);
    };
    // 그래픽 메모리가 바닥나면 브라우저가 WebGL을 끊어 화면이 새까매진다 → 알리고 다음부터 가볍게
    this.app.canvas.addEventListener('webglcontextlost', () => {
      this.contextLost = true;
      markLowGpu();
      showContextLost();
    });
    this.app.canvas.addEventListener('webglcontextrestored', () => (this.contextLost = false));
    this.bg.addChild(this.moteGfx, this.bgFlash);
    this.worldWrap.addChild(this.world);
    this.backPlane.addChild(this.bg, this.backWorld);
    this.app.stage.addChild(this.backPlane, this.worldWrap, this.overlay);
    this.overlay.addChild(this.screenLayer, this.flash);
    for (let i = 0; i < 70; i++) {
      this.motes.push({
        x: Math.random(),
        y: Math.random(),
        vx: (Math.random() - 0.5) * 0.004,
        vy: (Math.random() - 0.5) * 0.004 - 0.002,
        r: 0.6 + Math.random() * 1.6,
        a: 0.05 + Math.random() * 0.18,
      });
    }
    const dot = document.createElement('canvas');
    dot.width = dot.height = 16;
    const dg = dot.getContext('2d');
    if (dg) {
      dg.fillStyle = '#fff';
      dg.beginPath();
      dg.arc(8, 8, 7, 0, Math.PI * 2);
      dg.fill();
    }
    const dotTex = Texture.from(dot);
    dotTex.source.autoGenerateMipmaps = true;
    for (const m of this.motes) {
      const s = new Sprite(dotTex);
      s.anchor.set(0.5);
      s.scale.set(m.r / 7);
      s.tint = 0xaab4ff;
      s.alpha = m.a;
      this.moteGfx.addChild(s);
    }
  }

  get width(): number {
    return this.app.screen.width;
  }
  get height(): number {
    return this.app.screen.height;
  }

  /** 원작 맵: 원작의 16:9 화면(세로 7타일 × 가로 약 12.4타일)이 다 들어오게 */
  fitWide = false;

  private host: HTMLElement | null = null;
  private frameAspect: number | null = null;
  /**
   * 게임 화면을 가운데 고정 비율 상자로 (원작 모니터 화면 그대로, 나머지는 검은 띠). null이면 화면 전체.
   */
  setFrameAspect(aspect: number | null): void {
    this.frameAspect = aspect;
    this.layoutHost();
  }
  private layoutHost = (): void => {
    const el = this.host;
    if (!el) return;
    const a = this.frameAspect;
    if (!a) {
      el.style.cssText = '';
    } else {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = Math.min(vw, vh * a);
      const h = w / a;
      el.style.cssText = `inset:auto;left:${(vw - w) / 2}px;top:${(vh - h) / 2}px;width:${w}px;height:${h}px;box-shadow:0 0 0 100vmax #000`;
    }
    // 크기 바뀐 것을 바로 반영 (Pixi는 창 크기 이벤트 때만 다시 잰다)
    this.app?.resize();
  };

  /** 기본 배율: 화면 짧은 변에 약 7타일 (fitWide면 16:9 화면 전체가 들어오게). */
  get baseScale(): number {
    if (this.fitWide) return Math.min(this.width / ((TILE_LEN * 7 * 16) / 9), this.height / (TILE_LEN * 7));
    return Math.min(this.width, this.height) / (TILE_LEN * 7);
  }

  setBackground(color: number): void {
    if (color === this.bgColor) return;
    this.bgColor = color;
    this.app.renderer.background.color = color;
  }

  /**
   * 배경 이미지. fit: cover(화면 채움) · contain(전체 보이게) · unscaled(원래 크기, 가운데) · tile(바둑판).
   * tint: 색조, opacity: 불투명도 (기본 0.55 — 트랙이 잘 보이게).
   */
  setBackgroundImage(url: string | null, opts: { fit?: 'cover' | 'contain' | 'unscaled' | 'tile'; tint?: number; opacity?: number } = {}): void {
    const fit = opts.fit ?? 'cover';
    if (url !== this.bgImageUrl || fit !== this.bgFit) {
      this.bgImageUrl = url;
      this.bgFit = fit;
      const show = (tex: Texture | null) => {
        if (this.bgImageUrl !== url || this.bgFit !== fit) return;
        // 텍스처는 캐시가 들고 있으니 스프라이트만 내린다
        if (this.bgSprite) {
          this.bgSprite.destroy();
          this.bgSprite = null;
        }
        this.bgTex = null;
        if (!tex) return;
        const s = fit === 'tile' ? new TilingSprite({ texture: tex, width: this.width, height: this.height }) : new Sprite(tex);
        this.bgTex = tex;
        this.bgSprite = s;
        this.bg.addChildAt(s, 0);
        this.layoutBg();
        s.alpha = this.bgAlpha;
        s.tint = this.bgTint;
      };
      const ready = url ? this.bgLoaded.get(url) : null;
      // 미리 올려 둔 그림이면 바로, 아니면 불러오는 동안 예전 배경을 그대로 둔다 (비어 보이지 않게)
      if (!url || ready) show(ready ?? null);
      else void this.loadBackground(url).then(show);
    }
    this.bgAlpha = opts.opacity ?? 0.55;
    this.bgTint = opts.tint ?? 0xffffff;
    if (this.bgSprite) {
      this.bgSprite.alpha = opts.opacity ?? 0.55;
      this.bgSprite.tint = opts.tint ?? 0xffffff;
    }
  }

  private bgAlpha = 0.55;
  private bgTint = 0xffffff;

  /** 배경 그림을 불러와 GPU에 올린다 (같은 주소는 한 번만). 너무 크면 줄인다. */
  loadBackground(url: string): Promise<Texture | null> {
    let p = this.bgCache.get(url);
    if (p) return p;
    const gen = this.bgGen;
    p = (async () => {
      const img = new Image();
      img.src = url;
      try {
        await img.decode();
      } catch {
        if (!img.complete || !img.naturalWidth) return null;
      }
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const k = Math.min(1, BG_MAX_SIDE / Math.max(w, h, 1));
      let tex: Texture;
      if (k < 1) {
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w * k));
        cv.height = Math.max(1, Math.round(h * k));
        const g = cv.getContext('2d');
        if (g) {
          g.imageSmoothingQuality = 'high';
          g.drawImage(img, 0, 0, cv.width, cv.height);
        }
        tex = Texture.from(cv, true);
        // 배치 계산은 원래 크기로 (unscaled = 원래 크기)
        this.bgScale.set(tex, 1 / k);
      } else tex = Texture.from(img, true);
      // 그사이 레벨이 끝났으면 버린다
      if (gen !== this.bgGen) {
        tex.destroy(true);
        return null;
      }
      // 배경 그림을 화면보다 작게 보일 때 계단처럼 깨지지 않게 밉맵 (올리기 전에 켜야 만들어진다)
      tex.source.autoGenerateMipmaps = true;
      try {
        (this.app.renderer as unknown as { texture: { initSource(s: unknown): void } }).texture.initSource(tex.source);
        // 줄여 그린 캔버스는 올린 뒤 비운다 (메모리에 두 번 남지 않게)
        const res = tex.source.resource as unknown;
        if (res instanceof HTMLCanvasElement) {
          res.width = 0;
          res.height = 0;
        }
      } catch {
        /* 처음 그릴 때 올라간다 */
      }
      this.bgLoaded.set(url, tex);
      return tex;
    })();
    this.bgCache.set(url, p);
    return p;
  }

  /** 줄여서 올린 배경 그림: 원래 크기 / 올린 크기 */
  private readonly bgScale = new Map<Texture, number>();

  /** 레벨마다 하나씩 늘어남 (그사이 끝난 레벨의 불러오기는 버린다) */
  private bgGen = 0;

  /** 레벨이 끝날 때: 배경 그림을 모두 내린다 */
  clearBackgrounds(): void {
    this.bgGen++;
    this.setBackgroundImage(null);
    for (const t of this.bgLoaded.values()) t.destroy(true);
    this.bgLoaded.clear();
    this.bgCache.clear();
    this.bgScale.clear();
  }

  /**
   * 배경 동영상 (소리 없음). time: 동영상에서 보여줄 시각(초), null이면 멈춤. rate: 재생 속도.
   * 조금씩 어긋나면 그대로 두고, 0.25초 넘게 어긋나면 맞춘다.
   */
  setBackgroundVideo(url: string | null, time: number | null = null, rate = 1, opts: { loop?: boolean; tint?: number; opacity?: number } = {}): void {
    if (url !== this.bgVideoUrl) {
      this.bgVideoUrl = url;
      if (this.bgVideoSprite) {
        this.bgVideoSprite.destroy({ texture: true, textureSource: true });
        this.bgVideoSprite = null;
      }
      if (this.bgVideoEl) {
        this.bgVideoEl.pause();
        this.bgVideoEl.removeAttribute('src');
        this.bgVideoEl.load();
        this.bgVideoEl = null;
      }
      if (url) {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.preload = 'auto';
        v.crossOrigin = 'anonymous';
        v.src = url;
        this.bgVideoEl = v;
        v.addEventListener(
          'loadeddata',
          () => {
            if (this.bgVideoEl !== v) return;
            const s = new Sprite(Texture.from(v));
            this.bgVideoSprite = s;
            this.bg.addChildAt(s, this.bgSprite ? 1 : 0);
            this.layoutVideo();
          },
          { once: true },
        );
      }
    }
    const v = this.bgVideoEl;
    if (!v) return;
    v.loop = !!opts.loop;
    const dur = Number.isFinite(v.duration) ? v.duration : Infinity;
    let want = time;
    if (want !== null && opts.loop && dur < Infinity && dur > 0) want = ((want % dur) + dur) % dur;
    const visible = want !== null && want >= 0 && want < dur;
    if (this.bgVideoSprite) {
      this.bgVideoSprite.visible = want === null ? v.currentTime > 0 : visible;
      this.bgVideoSprite.alpha = opts.opacity ?? 1;
      this.bgVideoSprite.tint = opts.tint ?? 0xffffff;
      this.layoutVideo();
    }
    if (want === null || !visible) {
      if (!v.paused) v.pause();
      if (want !== null && want < 0 && v.currentTime !== 0 && v.readyState >= 1) v.currentTime = 0;
      return;
    }
    if (Math.abs(v.playbackRate - rate) > 0.001) v.playbackRate = rate;
    if (v.readyState >= 1 && Math.abs(v.currentTime - want) > 0.25) v.currentTime = want;
    if (v.paused) void v.play().catch(() => {});
  }

  private layoutVideo(): void {
    const s = this.bgVideoSprite;
    const v = this.bgVideoEl;
    if (!s || !v || !v.videoWidth) return;
    const k = Math.max(this.width / v.videoWidth, this.height / v.videoHeight);
    s.scale.set((k * v.videoWidth) / s.texture.width, (k * v.videoHeight) / s.texture.height);
    s.position.set((this.width - v.videoWidth * k) / 2, (this.height - v.videoHeight * k) / 2);
  }

  private layoutBg(): void {
    const s = this.bgSprite;
    const tex = this.bgTex;
    if (!s || !tex) return;
    if (s instanceof TilingSprite) {
      s.width = this.width;
      s.height = this.height;
      s.tileScale.set(this.bgScale.get(tex) ?? 1);
      return;
    }
    const k =
      this.bgFit === 'unscaled' ? (this.bgScale.get(tex) ?? 1) : this.bgFit === 'contain' ? Math.min(this.width / tex.width, this.height / tex.height) : Math.max(this.width / tex.width, this.height / tex.height);
    s.scale.set(k);
    s.position.set((this.width - tex.width * k) / 2, (this.height - tex.height * k) / 2);
  }

  /** 잔상용: 트랙 층을 지우지 않고 계속 겹쳐 그리는 텍스처 (켜져 있을 때만). */
  private mirrorRT: RenderTexture | null = null;
  private mirrorSprite: Sprite | null = null;

  /**
   * 잔상 (원작 HallOfMirrors): 화면을 지우지 않고 매 프레임 배경 층(트랙 뒤 장식) → 트랙 층을 원래 순서대로 겹쳐 그린다.
   * WebGL 화면은 매 프레임 지워지므로, 따로 쌓아 두는 텍스처에 그리고 그것을 보여 준다.
   * 예전엔 트랙 층만 쌓아 배경 층 위에 얹었다 → 트랙 뒤 불투명 장식이 지나간 타일을 덮지 못해 타일이 도장 찍듯 화면에 쌓였다
   * (Hello (BPM) 2021). 원작은 장식도 매 프레임 다시 그려 뒤 장식이 불투명하면 그 자리의 잔상을 덮는다.
   */
  setMirrors(on: boolean): void {
    if (on === !!this.mirrorRT) {
      if (on && this.mirrorRT && (this.mirrorRT.width !== this.width || this.mirrorRT.height !== this.height)) this.mirrorRT.resize(this.width, this.height);
      return;
    }
    const stage = this.app.stage;
    if (on) {
      const rt = RenderTexture.create({ width: this.width, height: this.height, resolution: this.app.renderer.resolution });
      const sp = new Sprite(rt);
      const idx = stage.getChildIndex(this.backPlane);
      stage.removeChild(this.backPlane);
      stage.removeChild(this.worldWrap);
      stage.addChildAt(sp, idx);
      // 떠다니는 점(ORBIT 배경 장식)은 잔상으로 쌓이면 줄이 생겨 끈다
      this.moteGfx.visible = false;
      this.mirrorRT = rt;
      this.mirrorSprite = sp;
    } else {
      const sp = this.mirrorSprite!;
      const idx = stage.getChildIndex(sp);
      stage.removeChild(sp);
      stage.addChildAt(this.backPlane, idx);
      stage.addChildAt(this.worldWrap, idx + 1);
      this.moteGfx.visible = true;
      sp.destroy();
      this.mirrorRT!.destroy(true);
      this.mirrorRT = null;
      this.mirrorSprite = null;
    }
  }

  // ── 자동 화질: 프레임이 느리면 한 단계씩 낮추고, 오래 빠르면 되돌린다 (판단은 core/pacer.ts AutoQuality) ──
  // 0: 그대로, 1: 흐림·빛 번짐 계산을 1/4 해상도로 (바탕은 그대로라 선명), 2: 화면 해상도 1.5배까지,
  // 3: 빛 번짐·잡음·색 번짐도 끔, 4: 해상도 1.25배, 5: 1배 — 4·5는 그래도 60fps가 안 될 때만.
  // (예전 자동은 2에서 멈춰, 그보다 느린 태블릿은 설정에서 '낮음'을 고르지 않는 한 끝까지 끊겼다)
  private quality = 0;
  private baseRes = 1;
  private readonly auto = new AutoQuality();
  /** 그래픽 품질 설정 (auto 말고는 단계 고정: high 0 · medium 2 · low 5) */
  graphics: 'auto' | 'high' | 'medium' | 'low' = 'auto';
  /** 그래픽 메모리 부족으로 WebGL이 끊겼는지 */
  contextLost = false;
  /** 흐림·빛 번짐 계산 해상도 배율 (ScreenFx.soft) */
  get softScale(): number {
    return QUALITY[this.quality].soft;
  }
  /** 화면 전체를 여러 번 그리는 효과(빛 번짐·잡음·색 번짐·글리치)를 끌지 */
  get lite(): boolean {
    return QUALITY[this.quality].lite;
  }
  /** 단계가 고정돼 있으면 그 단계 (자동 시험 window.__orbitQuality, 설정 '그래픽 품질') */
  private get fixedQuality(): number | undefined {
    return (window as unknown as { __orbitQuality?: number }).__orbitQuality ?? (this.graphics === 'auto' ? undefined : { high: 0, medium: 2, low: LOWEST }[this.graphics]);
  }

  /** 지금 치는 레벨 (기기에 화질을 기억할 이름) */
  private perfId: string | null = null;

  /** 플레이 시작: 이 기기에서 이 레벨이 끊기지 않던 단계로 시작한다 */
  beginPlay(id: string, graphics: Stage['graphics']): void {
    this.graphics = graphics;
    this.perfId = id;
    const mem = loadPerf(id);
    this.overMs = 0;
    this.frameAvg = 0;
    this.workEma = 0;
    this.pacer.half = mem?.half ?? false;
    const q = this.fixedQuality ?? mem?.q ?? (lowGpuRecently() ? 1 : 0);
    this.auto.reset(q, performance.now());
    this.setQuality(q);
  }
  /** 플레이 끝: 기억하고 다른 화면은 원래 화질로 */
  endPlay(): void {
    if (this.perfId !== null && this.fixedQuality === undefined) savePerf(this.perfId, this.quality, this.pacer.half);
    this.perfId = null;
    this.pacer.half = false;
    this.setQuality(0);
  }

  /** 매 프레임 (게임 중에만): 걸린 시간(ms)과 필터가 켜져 있는지. */
  adaptQuality(frameMs: number, filtersOn: boolean): void {
    const fixed = this.fixedQuality;
    if (fixed !== undefined) {
      if (fixed !== this.quality) this.setQuality(fixed);
      return;
    }
    if (this.auto.level !== this.quality) this.auto.level = this.quality; // 고정했다가 자동으로 돌아온 경우
    if (!this.auto.frame(frameMs, filtersOn, this.baseRes, performance.now())) return;
    console.info(`[ORBIT] 자동 화질: 단계 ${this.quality} → ${this.auto.level}`);
    this.setQuality(this.auto.level);
  }
  private setQuality(q: number): void {
    this.quality = Math.max(0, Math.min(LOWEST, Math.round(q) || 0));
    const r = Math.min(this.baseRes, QUALITY[this.quality].res);
    if (this.app.renderer.resolution !== r) this.app.renderer.resize(this.width, this.height, r);
  }
  /**
   * 장식 섞기(오버레이·소프트 라이트·차이)를 쓰는 레벨에서만 뒤 버퍼를 켠다.
   * 켜 두면 매 프레임 화면 밖에 그린 뒤 화면으로 한 번 더 옮겨 그려(전체 화면 한 번 더) 태블릿에서 무겁다.
   */
  setBackBuffer(on: boolean): void {
    const bb = (this.app.renderer as unknown as { backBuffer?: { useBackBuffer: boolean } }).backBuffer;
    if (bb) bb.useBackBuffer = on;
  }
  // ── 고주사율(120Hz 등) 화면: 한 프레임 일이 화면 주기를 못 따라가면 두 번에 한 번만 그린다 (120 → 고른 60) ──
  // (판정은 입력 시각 기준이라 영향 없음. 들쭉날쭉한 8ms/16ms 섞임보다 고른 60fps가 덜 끊겨 보인다)
  private readonly pacer = new FramePacer();
  private workEma = 0;
  private frameAvg = 0;
  private overMs = 0;
  /** 절반으로 그리는 중인지 (표시용) */
  get capped60(): boolean {
    return this.pacer.half && this.pacer.fast;
  }
  /** 최근 초당 프레임 (표시용) */
  fps = 0;
  /** 최근 0.5초에서 가장 긴 프레임 간격 (ms, 표시용 — 평균 fps로는 안 보이는 끊김) */
  worstMs = 0;
  private worstNow = 0;
  private fpsN = 0;
  private fpsT = 0;
  /** 매 프레임: 화면 갱신 간격(ms)과 이번 프레임 일(계산+그리기, ms). */
  adaptRate(deltaMs: number, workMs: number, now: number): void {
    this.fpsN++;
    this.worstNow = Math.max(this.worstNow, deltaMs);
    if (now - this.fpsT >= 500) {
      if (this.fpsT > 0) this.fps = (this.fpsN * 1000) / (now - this.fpsT);
      this.fpsT = now;
      this.fpsN = 0;
      this.worstMs = this.worstNow;
      this.worstNow = 0;
    }
    if (deltaMs <= 0 || deltaMs > 250) return;
    this.workEma += (workMs - this.workEma) * 0.05;
    this.frameAvg += (deltaMs - (this.frameAvg || deltaMs)) * 0.05 + (this.frameAvg ? 0 : deltaMs);
    const pc = this.pacer;
    if (pc.half || !pc.fast) return;
    // 계산이 주기에 빠듯하거나, 그래픽이 밀려 실제 간격이 주기보다 길어졌으면 (예전엔 계산만 봤다)
    if (this.workEma > pc.period * 0.75 || this.frameAvg > pc.period * 1.25) this.overMs += deltaMs;
    else this.overMs = Math.max(0, this.overMs - deltaMs);
    if (this.overMs > 1000) {
      pc.half = true;
      console.info(`[ORBIT] 고주사율 화면(${Math.round(1000 / pc.period)}Hz)을 따라가지 못해 절반으로 고르게 그립니다`);
    }
  }
  get qualityLevel(): number {
    return this.quality;
  }
  /** 필터가 걸린 층은 늘 화면 해상도로 (낮추면 그 층의 타일·장식까지 흐려진다) */
  private applyRes(fs: Filter[]): void {
    for (const f of fs) if (f.resolution !== 'inherit') f.resolution = 'inherit';
  }

  setWorldFilters(fs: Filter[]): void {
    this.applyRes(fs);
    const w = this.worldWrap;
    if (fs.length === 0) {
      if (w.filters && (w.filters as Filter[]).length) w.filters = [];
      return;
    }
    w.filterArea = this.app.screen;
    w.filters = fs;
  }

  /** 배경 층 필터 (배경·트랙 뒤 장식만). */
  setBackFilters(fs: Filter[]): void {
    this.applyRes(fs);
    const b = this.backPlane;
    if (fs.length === 0) {
      if (b.filters && (b.filters as Filter[]).length) b.filters = [];
      return;
    }
    b.filterArea = this.app.screen;
    b.filters = fs;
  }

  /** 화면 전체 필터 (없으면 빈 배열). */
  setScreenFilters(fs: Filter[]): void {
    this.applyRes(fs);
    const st = this.app.stage;
    if (fs.length === 0) {
      if (st.filters && (st.filters as Filter[]).length) st.filters = [];
      return;
    }
    st.filterArea = this.app.screen;
    st.filters = fs;
  }

  /** 프레임 간격 (초). 카메라·입자 보간 전용 — 게임 시간에는 쓰지 않는다. */
  tick(): number {
    const now = performance.now();
    this.dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    return this.dt;
  }

  /** 화면 전체를 덮는 단색 (번쩍임) */
  private cover(s: Sprite, color: number, alpha: number, w: number, h: number): void {
    s.visible = alpha > 0.001;
    if (!s.visible) return;
    s.setSize(w, h);
    s.tint = color;
    s.alpha = Math.min(1, alpha);
  }

  /** 매 프레임: 카메라 적용, 배경 입자, 플래시. tick() 뒤에 호출. */
  frame(flashColor: number, flashAlpha: number, bgFlashColor = 0, bgFlashAlpha = 0): void {
    const dt = this.dt;
    const w = this.width;
    const h = this.height;
    const c = this.camera;
    this.world.position.set(w / 2, h / 2);
    this.world.pivot.set(c.x + c.shakeX, c.y + c.shakeY);
    this.world.scale.set(this.baseScale * c.zoom);
    this.world.rotation = (c.rotation * Math.PI) / 180;
    if (this.backWorld.children.length) {
      this.backWorld.position.copyFrom(this.world.position);
      this.backWorld.pivot.copyFrom(this.world.pivot);
      this.backWorld.scale.copyFrom(this.world.scale);
      this.backWorld.rotation = this.world.rotation;
    }

    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i];
      m.x = (m.x + m.vx * dt + 1) % 1;
      m.y = (m.y + m.vy * dt + 1) % 1;
      this.moteGfx.children[i].position.set(m.x * w, m.y * h);
    }
    this.layoutBg();
    this.cover(this.flash, flashColor, flashAlpha, w, h);
    this.cover(this.bgFlash, bgFlashColor, bgFlashAlpha, w, h);
    // 잔상: 지우지 않고 배경 층 → 트랙 층 순서로 겹쳐 그림
    if (this.mirrorRT) {
      this.app.renderer.render({ container: this.backPlane, target: this.mirrorRT, clear: false });
      this.app.renderer.render({ container: this.worldWrap, target: this.mirrorRT, clear: false });
    }
  }

  /** 월드에서 보이는 영역 (컬링용, 회전 고려해 원으로 근사). */
  viewRect(): { cx: number; cy: number; radius: number } {
    const s = this.baseScale * this.camera.zoom;
    return { cx: this.camera.x, cy: this.camera.y, radius: Math.hypot(this.width, this.height) / 2 / s };
  }

  /** 화면 좌표 → 월드 좌표. */
  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const p = this.world.toLocal({ x: sx, y: sy });
    return { x: p.x, y: p.y };
  }

  clearWorld(): void {
    for (const ch of [...this.world.children]) {
      this.world.removeChild(ch);
    }
    for (const ch of [...this.backWorld.children]) this.backWorld.removeChild(ch);
  }
}

export const stage = new Stage();

let ambientFn: (() => void) | null = null;
/** 메뉴 화면용: 월드를 비우고 배경 입자만 움직인다. */
export function ambient(on: boolean): void {
  if (ambientFn) {
    stage.app.ticker.remove(ambientFn);
    ambientFn = null;
  }
  if (!on) return;
  stage.clearWorld();
  stage.setBackground(0x0e0f16);
  stage.setBackgroundImage(null);
  stage.setScreenFilters([]);
  stage.camera.shakeX = 0;
  stage.camera.shakeY = 0;
  ambientFn = () => {
    stage.tick();
    stage.frame(0, 0);
  };
  stage.app.ticker.add(ambientFn);
}
