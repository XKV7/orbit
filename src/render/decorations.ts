import {
  Container,
  GlProgram,
  Graphics,
  Mesh,
  MeshGeometry,
  Rectangle,
  RenderTexture,
  Shader,
  Sprite,
  Text,
  Texture,
  TilingSprite,
  UniformGroup,
  type BLEND_MODES,
  type Matrix,
  type Renderer,
} from 'pixi.js';
import 'pixi.js/advanced-blend-modes';
import type { Chart } from '../core/chart';
import { lerpColor, parseColor, scaleColor } from '../core/color';
import { degToRad, TILE_LEN } from '../core/math';
import type { DecoState, VisualTimeline } from '../core/timeline';
import type { ParticleDef } from '../core/types';
import { lowGpuRecently } from './gpu';
import { jpegOrientation } from './imagesize';
import { blockContexts, iconContext, PLANET_R, type IconKind } from './shapes';

/** 원작 장식 이미지 1px의 월드 크기 (원작: 100px = 1 유닛, 타일 간격 = 1.5 유닛). */
export const DECO_PX = TILE_LEN / 150;

/** 한 장식의 입자들 (방출 장소 기준 좌표). */
interface Particle {
  s: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  spin: number;
  size: number;
  age: number;
  life: number;
  /** 처음 크기 (수명 동안 크기 배율을 곱한다) */
  bx: number;
  by: number;
}

interface PSys {
  def: ParticleDef;
  layer: Container;
  live: Particle[];
  pool: Sprite[];
  /** 아직 내보내지 못한 방출량 (소수 누적) */
  debt: number;
  rate: number;
  clearSerial: number;
  c0: number;
  c1: number;
  /** 지난 프레임 방출 장소 위치 (world 모드에서 입자를 제자리에 두려고) */
  lx: number | null;
  ly: number | null;
}

interface Obj {
  node: Sprite | TilingSprite | Text | Graphics | Container;
  image: string | null;
  /** 타일 도형 오브젝트 (몸통·아이콘, 지금 모양 키) */
  tile?: { body: Container; outer: Graphics; inner: Graphics; icon: Graphics; key: string };
  ps?: PSys;
  /** 지금 걸린 가리기 (inside/outside) */
  masked: 'inside' | 'outside' | null;
  /** 지금 걸린 가림막 묶음 (가림막 장식 번호 목록) */
  maskKey?: string;
  /** 가려진 그림을 가림막을 읽으며 한 번에 그리는 사각형 (있으면 node 대신 그린다) */
  mq?: MaskedQuad;
}

/** 가림막 묶음: 그 묶음의 가림막만 그린 화면 크기 그림과, 그걸 까는 스프라이트 */
interface MaskSet {
  members: Set<number>;
  sprite: Sprite;
  rt: RenderTexture | null;
  used: boolean;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * 가려진(가림막 안·밖) 그림을 '가림막 그림'을 셰이더에서 바로 읽어 한 번에 그린다.
 * Pixi 기본 가리기(AlphaMask)는 장식마다 따로 화면 크기 그림에 그린 뒤 합치는 필터라, 그때마다 그리던 화면을 통째로
 * 다시 읽어 와야 한다 — 태블릿 GPU(타일 방식)에서 한 장마다 화면 전체 읽기·쓰기 (QuomodocunquizE: 한 프레임 화면 다시 읽기 10번 중 7번).
 * 가림막 그림은 화면(무대) 좌표라 꼭짓점의 무대 좌표 / 화면 크기로 읽는다.
 */
let maskedProgram: GlProgram | null = null;
function maskedQuadProgram(): GlProgram {
  return (maskedProgram ??= GlProgram.from({
    name: 'orbit-masked-quad',
    vertex: `in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
out vec2 vMask;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
uniform vec2 uMaskSize;
void main(void) {
  vec3 p = uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0);
  gl_Position = vec4((uProjectionMatrix * p).xy, 0.0, 1.0);
  vUV = aUV;
  vMask = p.xy / uMaskSize;
}`,
    fragment: `in vec2 vUV;
in vec2 vMask;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uMask;
uniform vec4 uColor;
uniform vec4 uWorldColorAlpha;
uniform float uInverse;
void main(void) {
  float a = texture(uMask, vMask).a;
  if (vMask.x < 0.0 || vMask.y < 0.0 || vMask.x > 1.0 || vMask.y > 1.0) a = 0.0;
  a = mix(a, 1.0 - a, uInverse);
  finalColor = texture(uTexture, vUV) * uColor * uWorldColorAlpha * a;
}`,
  }));
}

class MaskedQuad extends Mesh<MeshGeometry, Shader> {
  readonly maskUniforms = new UniformGroup({
    uMaskSize: { value: new Float32Array([1, 1]), type: 'vec2<f32>' },
    uInverse: { value: 0, type: 'f32' },
  });
  private key = '';
  constructor() {
    const geometry = new MeshGeometry({
      positions: new Float32Array(8),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    super({ geometry, texture: Texture.EMPTY });
    this.shader = new Shader({
      glProgram: maskedQuadProgram(),
      resources: { uTexture: Texture.EMPTY.source, uMask: Texture.EMPTY.source, maskUniforms: this.maskUniforms },
    });
  }
  /** 스프라이트와 같은 자리·모양·색으로 */
  copy(s: Sprite): void {
    this.position.copyFrom(s.position);
    this.scale.copyFrom(s.scale);
    this.skew.copyFrom(s.skew);
    this.pivot.copyFrom(s.pivot);
    this.rotation = s.rotation;
    this.alpha = s.alpha;
    this.tint = s.tint;
    this.blendMode = s.blendMode;
    this.zIndex = s.zIndex;
    this.visible = s.visible;
    const t = s.texture;
    const w = t.frame.width;
    const h = t.frame.height;
    const ax = s.anchor.x;
    const ay = s.anchor.y;
    const u = t.uvs;
    const key = `${t.uid}|${w}|${h}|${ax}|${ay}`;
    if (key !== this.key) {
      this.key = key;
      const x0 = -ax * w;
      const y0 = -ay * h;
      this.geometry.positions = new Float32Array([x0, y0, x0 + w, y0, x0 + w, y0 + h, x0, y0 + h]);
      this.geometry.uvs = new Float32Array([u.x0, u.y0, u.x1, u.y1, u.x2, u.y2, u.x3, u.y3]);
      this.shader!.resources.uTexture = t.source;
    }
  }
  useMask(rt: RenderTexture, inverse: boolean): void {
    this.shader!.resources.uMask = rt.source;
    const v = this.maskUniforms.uniforms;
    v.uMaskSize[0] = rt.width;
    v.uMaskSize[1] = rt.height;
    v.uInverse = inverse ? 1 : 0;
    this.maskUniforms.update();
  }
}

/**
 * 줄여 올린 그림의 원본(해독한 큰 그림)을 바로 놓는다. 놓지 않으면 가비지 컬렉션 전까지 원본 크기 그대로 메모리에 남아
 * (JS 힙으로 안 잡혀 GC가 서두르지도 않음) 폰 사진 같은 큰 그림이 많은 맵에서 '플레이 준비' 중 탭이 꺼졌다 (Skyscape).
 */
async function scaledBitmap(url: string, w: number, h: number, k: number): Promise<{ bmp: ImageBitmap; w: number; h: number } | null> {
  if (typeof createImageBitmap !== 'function' || typeof fetch !== 'function') return null;
  try {
    const blob = await (await fetch(url)).blob();
    // 폰 사진은 EXIF로 90° 돌려 보이는 것이 많다 (머리말 크기는 돌리기 전) — 그림 요소와 같은 방향·비율로
    if (jpegOrientation(new Uint8Array(await blob.slice(0, 131072).arrayBuffer())) >= 5) [w, h] = [h, w];
    const bmp = await createImageBitmap(blob, {
      resizeWidth: Math.max(1, Math.round(w * k)),
      resizeHeight: Math.max(1, Math.round(h * k)),
      resizeQuality: 'high',
    });
    return { bmp, w, h };
  } catch {
    return null; // 예전 방식(그림 요소)으로
  }
}

/** 그림의 성질 — opaque: 비치는 곳이 하나도 없음, white: 보이는 곳이 모두 흰색 */
interface ImageTraits {
  opaque: boolean;
  white: boolean;
}
/** 작게 줄여 화소를 본다. 못 읽으면 둘 다 아님 (= 최적화하지 않고 그대로 그림) */
function imageTraits(img: HTMLImageElement | ImageBitmap): ImageTraits {
  const N = 64;
  try {
    const cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (!g) return { opaque: false, white: false };
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, N, N);
    const p = g.getImageData(0, 0, N, N).data;
    let opaque = true;
    let white = true;
    for (let i = 0; i < p.length && (opaque || white); i += 4) {
      const a = p[i + 3];
      if (a < 255) opaque = false;
      if (a > 8 && Math.min(p[i], p[i + 1], p[i + 2]) < 252) white = false;
    }
    return { opaque, white };
  } catch {
    return { opaque: false, white: false };
  }
}

/**
 * 흰 그림의 Difference 섞기 = 화면 색 뒤집기. 그래픽 카드의 기본 섞기(s·(1−d) + d·(1−s))로 똑같은 결과가 나온다.
 * Pixi의 Difference는 화면을 통째로 복사해 셰이더로 섞어 장식 하나마다 화면 크기 그리기가 여러 번 들었다.
 */
export const INVERT_BLEND = 'orbit-invert';
export function installInvertBlend(renderer: Renderer): void {
  const st = (renderer as unknown as { state?: { blendModesMap?: Record<string, number[]> } }).state;
  const gl = (renderer as unknown as { gl?: WebGL2RenderingContext }).gl;
  if (st?.blendModesMap && gl) st.blendModesMap[INVERT_BLEND] = [gl.ONE_MINUS_DST_COLOR, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA];
}

/** 시험용: window.__orbitNoCull = true면 가려진 장식 건너뛰기·뒤집기 섞기를 끈다 — 전·후 화면 비교 */
function noCullTest(): boolean {
  return !!(globalThis as unknown as { __orbitNoCull?: boolean }).__orbitNoCull;
}

/** 지금 화면이 덮는 월드 영역 */
export interface ViewBox {
  /** 화면 가운데에서 모서리까지 (월드 길이) */
  hw: number;
  hh: number;
  /** 흔들림 등으로 더 봐야 하는 여유 */
  pad: number;
}

/** 시험용: window.__orbitPixiMask = true면 예전 방식(Pixi 가리기)으로 — 전·후 비교 */
function masklessTest(): boolean {
  return !!(globalThis as unknown as { __orbitPixiMask?: boolean }).__orbitPixiMask;
}

function releaseImage(img: HTMLImageElement, t: Texture): void {
  if (t.source.resource === img) return;
  img.onload = null;
  img.onerror = null;
  img.removeAttribute('src');
}

/** 그림을 미리 해독 (decode가 없거나 실패하면 load 이벤트로) */
function decoded(img: HTMLImageElement): Promise<void> {
  if (typeof img.decode === 'function') {
    return img.decode().catch(
      () =>
        new Promise<void>((res, rej) => {
          if (img.complete) {
            if (img.naturalWidth > 0) res();
            else rej(new Error('load'));
          } else {
            img.onload = () => res();
            img.onerror = () => rej(new Error('load'));
          }
        }),
    );
  }
  return new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error('load'));
  });
}

const MOBILE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
/** 기기 메모리 (GB, 크롬 계열만 알려 줌 — 모르면 4로 본다) */
const DEVICE_GB = (typeof navigator !== 'undefined' && (navigator as unknown as { deviceMemory?: number }).deviceMemory) || 4;
/** 사흘 안에 그래픽 메모리가 바닥나 화면이 꺼졌던 기기면 그림을 더 작게 (예전엔 한 번 꺼지면 영영 작게 올려 흐렸다) */
const LOW_GPU = lowGpuRecently();
/** 메모리가 넉넉한 태블릿·폰 (6GB 이상) — 큰 화면에서 배경 그림이 흐리지 않게 더 크게 */
const BIG_MOBILE = MOBILE && DEVICE_GB >= 6;
/**
 * GPU에 올릴 그림 최대 크기 (넘으면 줄여서 올린다). 휴대폰은 큰 그림 수십 장이 한꺼번에 보이면
 * GPU 메모리가 모자라 그림이 통째로 안 그려지거나 화면이 꺼지므로 작게.
 */
/** 화면 긴 변 (실제 픽셀) — 태블릿은 2048보다 커서, 2048로 자르면 화면을 채우는 그림이 늘어나 흐렸다 */
const SCREEN_PX =
  typeof screen !== 'undefined' && typeof devicePixelRatio === 'number' ? Math.max(screen.width, screen.height) * devicePixelRatio : 0;
const MAX_TEX = LOW_GPU ? (MOBILE ? 1024 : 2048) : MOBILE ? (BIG_MOBILE || SCREEN_PX > 2100 ? 4096 : 2048) : 4096;

/** 한꺼번에 해독하는 그림 수 (휴대폰에서 수십 장을 동시에 풀면 메모리가 튄다) */
const MAX_LOADING = MOBILE ? 3 : 4;
/** 동시에 더 크게 다시 올리는 그림 수 */
const MAX_UPGRADING = MOBILE ? 2 : 3;
/**
 * 장식 그림이 GPU에서 차지해도 되는 총량 (바이트). 넘으면 화면에 안 보이는 그림부터 내리고, 그래도 모자라면 줄여서 올린다.
 * Phantigma 원작처럼 5000px 그림이 수십 장(합계 7억 화소)이면 PC에서도 그래픽 메모리가 넘쳐 WebGL이 꺼지고 타일까지 사라졌다.
 */
const TEX_BUDGET = (LOW_GPU ? (MOBILE ? 128 : 384) : MOBILE ? (BIG_MOBILE ? 384 : 256) : 768) * 1024 * 1024;
/** 예산 때문에 줄일 때도 이보다 작게는 줄이지 않는다 (긴 변, px) */
const MIN_SIDE = 256;
/** 이만큼(ms) 안 보인 그림은 GPU에서 내린다 (다시 보이면 새로 불러온다) — 미리 올리지 않은 그림만 */
const UNLOAD_AFTER_MS = MOBILE ? 4000 : 20000;
/** 미리 올리기: 전부 원본(최대 MAX_TEX)으로 올려도 예산의 이만큼 안이면 그대로 */
const FULL_SHARE = 0.85;
/** 그보다 크면 기본판을 예산의 이만큼 안으로 줄여 올리고, 나머지는 화면에서 크게 보일 때 키우는 데 쓴다 */
const BASE_SHARE = MOBILE ? 0.45 : 0.6;

/**
 * 타일과 깊이를 맞춘 장식의 순서: 타일 f의 순서는 −f(앞 번호가 위). depth 음수면 그 타일 바로 앞, 0·양수면 바로 뒤.
 * 큰 값은 타일 몇 개를 건너뛴다 (타일 하나 = 깊이 5로 어림 — 원작 맵은 거의 모두 ±1만 쓴다).
 */
export function syncedZ(floor: number, depth: number): number {
  return -floor - (depth === 0 ? 0.05 : depth / 5);
}

/**
 * 그림(가운데 px,py는 화면 가운데 기준 월드 좌표, 회전 rot, 크기 w×h, 앵커)이 화면 네 모서리를 모두 덮는지.
 * cos·sin: 화면 → 월드 회전 (카메라 회전을 되돌린 것).
 */
export function coversView(px: number, py: number, rot: number, w: number, h: number, ax: number, ay: number, cos: number, sin: number, view: ViewBox): boolean {
  if (!w || !h) return false;
  const c = Math.cos(-rot);
  const s = Math.sin(-rot);
  const hw = view.hw + view.pad;
  const hh = view.hh + view.pad;
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const vx = i * hw;
      const vy = j * hh;
      const dx = vx * cos - vy * sin - px;
      const dy = vx * sin + vy * cos - py;
      const u = (dx * c - dy * s) / w + ax;
      const v = (dx * s + dy * c) / h + ay;
      if (u < 0.001 || u > 0.999 || v < 0.001 || v > 0.999) return false;
    }
  return true;
}

/** 불투명도 키 사이를 선형으로 (키가 없으면 1). */
function alphaAt(keys: [number, number][] | undefined, t: number): number {
  if (!keys || keys.length === 0) return 1;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, a0] = keys[i - 1];
      const [t1, a1] = keys[i];
      return t1 > t0 ? a0 + ((a1 - a0) * (t - t0)) / (t1 - t0) : a1;
    }
  }
  return keys[keys.length - 1][1];
}

/**
 * 장식(이미지·글자·도형·입자) 렌더링. depth 0 이상은 트랙 뒤(behind), 음수는 앞(front).
 * 좌표는 월드(y 위쪽)를 화면용(y 아래쪽)으로 뒤집어 그린다.
 */
export class DecorationView {
  readonly behind = new Container();
  readonly front = new Container();
  private readonly objs: Obj[] = [];
  private readonly tex = new Map<string, Texture | 'loading' | null>();
  /** 줄여서 올린 그림: 원래 크기 / 줄인 크기 */
  private readonly texFactor = new Map<Texture, number>();
  /** 그림 이름 → 마지막으로 화면에 쓴 시각 (performance.now) */
  private readonly lastUsed = new Map<string, number>();
  /** 올린 그림이 GPU에서 차지하는 바이트 */
  private readonly texBytes = new Map<Texture, number>();
  private gpuBytes = 0;
  /** 장식 그림이 GPU에서 차지하는 양 (MB, 진단용) */
  get textureMB(): number {
    return this.gpuBytes / 1048576;
  }
  /** 그림 원본의 긴 변 (px) */
  private readonly nativeSide = new Map<string, number>();
  private readonly traits = new Map<string, ImageTraits>();
  /** 화면을 완전히 덮은 불투명 장식이 있는 층: 0 없음, 1 트랙 뒤(배경이 안 보임), 2 트랙 앞(트랙도 안 보임) */
  cover: 0 | 1 | 2 = 0;
  /** 이번에 화면에서 필요한 긴 변 (px, 화면 픽셀 기준) — 이만큼만 올리면 원본과 똑같이 보인다 */
  private readonly needSide = new Map<string, number>();
  /** 더 큰 해상도로 다시 올리는 중인 그림 */
  private readonly upgrading = new Set<string>();
  /** 해독이 끝나 올릴 차례를 기다리는 큰 그림 — 한 프레임에 여러 장을 올리면(줄이기 + GPU 올리기) 태블릿에서 순간 멈췄다 */
  private readonly upgradeReady: { name: string; img: HTMLImageElement | ImageBitmap; goal: number; orig?: { w: number; h: number } }[] = [];
  private lastUploadAt = -1e9;
  /** 키울 자리가 없어 미룬 그림 → 그때 시각 */
  private readonly upgradeHold = new Map<string, number>();
  private lastUpgrade = 0;
  /** 지난 update 시각 — '지금 보이는 그림' = 지난 프레임에 쓴 그림 (프레임이 0.5초 넘게 걸려도 보이는 그림을 안 보이는 것으로 보지 않게) */
  private lastFrame = 0;
  /** 월드 1단위가 화면에서 몇 픽셀인가 (카메라 확대·화면 해상도 포함) */
  private pxPerWorld = 1;
  private readonly queue: string[] = [];
  private loading = 0;
  private lastSweep = 0;
  /** 그림 불러오기 현황 (진단용). cap: 미리 올릴 때 긴 변 상한 (0 = 미리 안 올림), upgraded: 지금 크게 다시 올린 그림 수 */
  readonly stats = {
    loaded: 0,
    failed: 0,
    missing: 0,
    shrunk: 0,
    unloaded: 0,
    cap: 0,
    preloadMs: 0,
    upgraded: 0,
    failedNames: [] as string[],
    missingNames: [] as string[],
  };
  /** 이번 프레임에 보여야 하는데 그림이 아직 안 올라온 장식 수 (진단용) */
  waiting = 0;
  /** 장식 그림 예산 (MB, 진단용) */
  readonly budgetMB = TEX_BUDGET / 1048576;
  /**
   * 시작 전에 미리 올린 기본판 (원작처럼 레벨의 모든 그림을 미리 들고 있는다). 끝까지 내리지 않고,
   * 예산이 모자라면 크게 다시 올린 것만 이 기본판으로 되돌린다 — 그래서 그림이 비거나 늦게 뜨지 않는다.
   */
  private readonly base = new Map<string, Texture>();
  /** 미리 올렸으면 시간이 지났다고 그림을 내리지 않는다 */
  private preloaded = false;
  private lastTime: number | null = null;
  private destroyed = false;
  /** 가림막 장식들 (화면에 그리지 않고, 매 프레임 가림막 그림으로만 그린다) */
  private readonly maskLayer = new Container();
  /**
   * 가림막 묶음 (키 = 가림막 장식 번호 목록). 원작 가림막은 깊이 범위(maskRange)로 걸리는 장식이 정해져 있어,
   * 장식마다 자기 깊이를 덮는 가림막만 모은 그림을 mask로 쓴다 (범위 없는 가림막뿐인 맵은 묶음이 하나 — 예전과 같다).
   */
  private readonly maskSets = new Map<string, MaskSet>();
  /** 이번 프레임에 가림막·가려질 장식이 보이는지 */
  private maskUsed = false;
  /** 픽셀 그대로 그릴 그림 이름 (원작 imageSmoothing 끔) */
  private readonly nearest = new Set<string>();
  /** 밉맵 없이 크게 다시 올린 텍스처 */
  private readonly noMip = new WeakSet<Texture>();
  /** 배경처럼 크게 쓰는 그림 이름 · 지금 크게 올라가 있는 그림 */

  /** 레벨 시작 카메라 줌 (월드 장식 lockScale 기준) */
  private startZoom = 1;
  /** 행성 위치 (화면 좌표, 0 = 빨강/첫째, 1 = 파랑/둘째) — 게임이 매 프레임 넣어 준다 */
  planetPos: [{ x: number; y: number }, { x: number; y: number }] = [
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ];

  constructor(
    private readonly chart: Chart,
    private readonly tl: VisualTimeline,
    private readonly urlOf: (name: string) => string | null,
    /** 그림 파일 머리말에서 읽은 크기 (해독 전, 미리 올릴 크기를 정하는 데) */
    private readonly sizeOf: (name: string) => { w: number; h: number } | null = () => null,
  ) {
    this.behind.sortableChildren = true;
    this.front.sortableChildren = true;
    // 레벨 시작 카메라 줌 (시작 상태로 바로 적용되는 카메라 이벤트)
    for (const v of chart.visual) {
      if (v.time > -1e8) break;
      if (v.action.type === 'Camera' && v.action.zoom !== undefined) this.startZoom = Math.abs(v.action.zoom) || 1;
    }
    for (const d of tl.decos) {
      const o = this.makeObj(d);
      this.place(o, d.def.mask ?? null, d.def.depth ?? -1);
      this.objs.push(o);
      if (d.def.smooth === false && d.def.image) this.nearest.add(d.def.image);
    }
  }

  /** 타일 층 (Track.tileLayer) — 타일과 깊이를 맞춘 장식을 끼울 곳. 없으면 보통 장식처럼 */
  tileLayer: Container | null = null;

  /** 이 장식을 타일 층에 끼울 때의 순서 (끼우지 않으면 null) */
  private syncZ(d: DecoState): number | null {
    if (!this.tileLayer || !d.def.syncDepth || d.mask === 'mask' || (d.rel ?? 'tile') !== 'tile') return null;
    return syncedZ(d.relFloor, d.depth);
  }

  /** 깊이·가리기에 맞는 층에 둔다 (가림막은 화면에 안 그리는 층). */
  private place(o: Obj, mask: string | null, depth: number, sync: number | null = null): void {
    if (sync !== null && this.tileLayer) {
      o.node.zIndex = sync;
      if (o.node.parent !== this.tileLayer) this.tileLayer.addChild(o.node);
      return;
    }
    const want = mask === 'mask' ? this.maskLayer : depth >= 0 ? this.behind : this.front;
    o.node.zIndex = -depth;
    if (o.node.parent !== want) want.addChild(o.node);
  }

  get count(): number {
    return this.objs.length;
  }

  /** 타일 도형 모양 맞추기 (꺾임 각도·아이콘이 바뀌면 다시) */
  private shapeTile(o: Obj, d: DecoState): void {
    const t = o.tile;
    if (!t) return;
    const key = `${d.tileAngle}|${d.tileIcon ?? ''}|${d.tileStyle}`;
    if (t.key === key) return;
    t.key = key;
    // 스타일: 몸통 색(tint) × 바깥·안쪽 밝기 (원작 SetObject trackStyle로 바뀐다 — ofnr 마법진 가로줄은 네온)
    const st = d.tileStyle;
    t.outer.tint = st === 'neon' || st === 'neonlight' || st === 'minimal' ? 0xffffff : 0x8c8c8c;
    t.inner.tint = st === 'neon' ? 0x101010 : st === 'neonlight' ? 0xe8e8e8 : 0xffffff;
    // 원작 trackAngle: 들어오는 방향(왼쪽에서)과 나가는 방향 사이 각 — 180 = 곧게, 90 = 직각, 360(0) = 끝 막음
    const a = ((d.tileAngle % 360) + 360) % 360;
    const out = a === 0 ? 180 : 180 - a;
    const ctx = blockContexts(0, out, !!d.def.midspin);
    t.outer.context = ctx.outer;
    t.inner.context = ctx.inner;
    t.icon.visible = !!d.tileIcon;
    if (d.tileIcon) t.icon.context = iconContext(d.tileIcon as IconKind);
  }

  private makeObj(d: DecoState): Obj {
    const def = d.def;
    if (def.particle) {
      const layer = new Container();
      const p = def.particle;
      const c0 = parseColor(p.colors?.[0], 0xffffff);
      const c1 = parseColor(p.colors?.[1], c0);
      return { node: layer, image: null, masked: null, ps: { def: p, layer, live: [], pool: [], debt: 0, rate: rand(p.rate[0], p.rate[1]), clearSerial: d.clearSerial, c0, c1, lx: null, ly: null } };
    }
    if (def.shape === 'planet') {
      // 흰색으로 그려 두고 색은 tint로 (색 바꾸기 이벤트가 그대로 먹게)
      const g = new Graphics().circle(0, 0, PLANET_R).fill({ color: 0xffffff });
      return { node: g, image: null, masked: null };
    }
    if (def.shape === 'tile') {
      // 원작 타일 오브젝트: 진짜 타일과 같은 모양(꺾임 각도·미드스핀) — 흰색으로 그려 색은 몸통 tint로, 아이콘은 그 위에
      const root = new Container();
      const body = new Container();
      root.addChild(body);
      const o: Obj = { node: root, image: null, masked: null, tile: { body, outer: new Graphics(), inner: new Graphics(), icon: new Graphics(), key: '' } };
      body.addChild(o.tile!.outer, o.tile!.inner);
      root.addChild(o.tile!.icon);
      this.shapeTile(o, d);
      return o;
    }
    if (def.text !== undefined) return { node: this.makeText(d), image: null, masked: null };
    // 이어 붙인 그림 (원작 tile)
    const s = def.tile ? new TilingSprite({ texture: Texture.EMPTY, width: 1, height: 1 }) : new Sprite(Texture.EMPTY);
    s.anchor.set(0.5);
    if (def.blend) s.blendMode = def.blend;
    return { node: s, image: null, masked: null };
  }

  private makeText(d: DecoState): Text {
    const t = new Text({
      text: d.def.text ?? '',
      style: { fontFamily: 'system-ui, sans-serif', fontSize: d.def.fontSize ?? 40, fill: 0xffffff, align: 'center' },
    });
    t.anchor.set(0.5);
    return t;
  }

  private renderer: Renderer | null = null;

  /**
   * 바로 GPU에 올린다 (처음 그릴 때 큰 그림을 올리느라 멈칫하지 않게). 줄여 그린 캔버스는 올린 뒤 비워
   * 같은 그림이 메모리에 두 번(캔버스 + GPU) 남지 않게 한다 — 그래픽이 꺼졌다 켜지면 다시 못 올리지만, 그때는 어차피 새로고침해야 한다.
   */
  private upload(t: Texture): void {
    if (!this.renderer) return;
    try {
      (this.renderer as unknown as { texture: { initSource(s: unknown): void } }).texture.initSource(t.source);
    } catch {
      return; // 처음 그릴 때 올라간다
    }
    const res = t.source.resource as unknown;
    if (typeof HTMLCanvasElement !== 'undefined' && res instanceof HTMLCanvasElement) {
      res.width = 0;
      res.height = 0;
    }
  }

  private markMissing(name: string): void {
    this.tex.set(name, null);
    this.stats.missing++;
    if (this.stats.missingNames.length < 20) this.stats.missingNames.push(name);
  }

  private markFailed(name: string): void {
    this.tex.set(name, null);
    this.stats.failed++;
    if (this.stats.failedNames.length < 20) this.stats.failedNames.push(name);
  }

  /** 레벨이 쓰는 장식 그림 이름 전부 (장식 정의 + 도중에 바꾸는 그림) */
  imageNames(): string[] {
    const s = new Set<string>();
    for (const d of this.tl.decos) if (d.def.image) s.add(d.def.image);
    for (const a of this.chart.level.actions) if (a.type === 'MoveDecorations' && a.image) s.add(a.image);
    return [...s];
  }

  /**
   * 시작 전에 레벨의 모든 장식 그림을 해독해 GPU에 올려 둔다 (원작처럼).
   * 예전엔 처음 보일 때 불러와(늦게 뜸) 화면 크기만큼만 올리고(다가가면 흐림) 한동안 안 보이면 내려(다시 늦게 뜸)
   * 사용자 기기에서 '그림이 늦게 뜨거나 흐리고, 갈수록 이상해진다'.
   * 전부 원본으로 올려도 예산 안이면 원본 그대로, 넘치면 긴 변 상한을 정해 큰 그림만 줄여 기본판으로 올리고
   * 화면에서 크게 보일 때 upgrade가 원본에서 다시 크게 올린다.
   * renderer: 있으면 GPU에도 미리 올린다 (처음 그릴 때 멈칫하지 않게).
   */
  async preload(renderer: Renderer | null, onProgress?: (done: number, total: number) => void): Promise<void> {
    const t0 = performance.now();
    this.preloaded = true;
    this.renderer = renderer;
    const names = this.imageNames().filter((n) => !this.tex.has(n));
    if (!names.length) return;
    // 1) 크기: 파일 머리말에서 (모르면 그림을 불러와 잰다 — 해독은 아직)
    const sizes = new Map<string, { w: number; h: number }>();
    const urls = new Map<string, string>();
    await Promise.all(
      names.map(async (name) => {
        const url = this.urlOf(name);
        if (!url) return this.markMissing(name);
        urls.set(name, url);
        let sz = this.sizeOf(name);
        if (!sz) {
          const img = new Image();
          img.src = url;
          sz = await new Promise<{ w: number; h: number } | null>((res) => {
            img.onload = () => res(img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null);
            img.onerror = () => res(null);
          });
          img.src = '';
        }
        if (sz) sizes.set(name, sz);
      }),
    );
    // 2) 긴 변 상한: 전부 원본이 예산의 FULL_SHARE 안이면 그대로, 아니면 BASE_SHARE 안에 들게
    const bytesAt = (cap: number) => {
      let sum = 0;
      for (const [name, { w, h }] of sizes) {
        const side = Math.max(w, h);
        // build과 같은 셈: 픽셀 그림은 줄이지 않고 밉맵도 없음, 나머지는 밉맵 ×4/3
        // (예전엔 밉맵을 빼고 셈해 기본판이 실제로 예산의 80%를 차지 → 크게 다시 올릴 자리가 없어 태블릿에서 큰 그림이 흐렸다)
        if (this.nearest.has(name)) {
          const k = Math.min(1, MAX_TEX / side);
          sum += w * h * 4 * k * k;
          continue;
        }
        const k = Math.min(1, MAX_TEX / side, Math.max(MIN_SIDE, cap) / side);
        sum += w * h * 4 * k * k * (4 / 3);
      }
      return sum;
    };
    let cap = MAX_TEX;
    if (bytesAt(MAX_TEX) > TEX_BUDGET * FULL_SHARE) {
      let lo = MIN_SIDE;
      let hi = MAX_TEX;
      while (hi - lo > 16) {
        const mid = (lo + hi) / 2;
        if (bytesAt(mid) <= TEX_BUDGET * BASE_SHARE) lo = mid;
        else hi = mid;
      }
      cap = Math.floor(lo);
    }
    this.stats.cap = cap;
    // 3) 해독 → 올리기 (몇 장씩 — 휴대폰에서 큰 그림 수십 장을 한꺼번에 풀면 메모리가 튄다)
    const list = names.filter((n) => urls.has(n));
    const total = list.length;
    let done = 0;
    onProgress?.(0, total);
    let next = 0;
    const worker = async () => {
      while (next < list.length && !this.destroyed) {
        const name = list[next++];
        if (this.tex.has(name)) {
          onProgress?.(++done, total);
          continue;
        }
        try {
          // 줄여 올릴 그림은 처음부터 줄인 크기로 해독 — 원본(폰 사진 4000×3000 = 48MB)으로 풀면
          // 몇 장만으로 메모리가 수백 MB 튀어 '플레이 준비' 중 탭이 꺼졌다 (Skyscape: 사진 많은 맵)
          const sz = sizes.get(name);
          const side = sz ? Math.max(sz.w, sz.h) : 0;
          const small = sz && !this.nearest.has(name) && side > cap * 1.05 ? await scaledBitmap(urls.get(name)!, sz.w, sz.h, cap / side) : null;
          if (this.destroyed) {
            small?.bmp.close();
            return;
          }
          let img: HTMLImageElement | null = null;
          if (!small) {
            img = new Image();
            img.src = urls.get(name)!;
            await decoded(img);
            if (this.destroyed) return;
          }
          if (!this.tex.has(name)) {
            const t = small ? this.build(name, small.bmp, 0, 0, cap, false, small) : this.build(name, img!, 0, 0, cap);
            this.tex.set(name, t);
            this.base.set(name, t);
            this.stats.loaded++;
            this.upload(t);
            if (img) releaseImage(img, t);
          }
          small?.bmp.close();
        } catch {
          this.markFailed(name);
        }
        onProgress?.(++done, total);
      }
    };
    await Promise.all(Array.from({ length: MAX_LOADING }, worker));
    this.stats.preloadMs = Math.round(performance.now() - t0);
  }

  private texture(name: string): Texture | null {
    this.lastUsed.set(name, performance.now());
    const c = this.tex.get(name);
    if (c === 'loading') return null;
    if (c !== undefined) return c;
    const url = this.urlOf(name);
    if (!url) {
      this.markMissing(name);
      return null;
    }
    this.tex.set(name, 'loading');
    this.queue.push(name);
    this.pump();
    return null;
  }

  /** 대기 중인 그림을 몇 장씩 해독해 올린다. */
  private pump(): void {
    while (this.loading < MAX_LOADING && this.queue.length) {
      const name = this.queue.shift()!;
      const url = this.urlOf(name);
      if (!url || this.tex.get(name) !== 'loading') continue;
      this.loading++;
      const img = new Image();
      const done = () => {
        this.loading--;
        this.pump();
      };
      const ok = () => {
        if (this.destroyed || this.tex.get(name) !== 'loading') return done();
        const t = this.build(name, img);
        releaseImage(img, t);
        this.tex.set(name, t);
        this.stats.loaded++;
        done();
      };
      const fail = () => {
        this.markFailed(name);
        done();
      };
      img.src = url;
      // 그림 해독은 미리 (처음 그릴 때 해독하면 큰 그림에서 화면이 멈칫한다)
      decoded(img).then(ok, fail);
    }
  }

  /**
   * 해독한 그림을 GPU에 올린다. 화면에서 실제로 보이는 크기(needSide)만큼만 — 5000px 그림도 화면에 1500px로 보이면
   * 그 해상도면 원본과 똑같이 보인다. 그래픽 메모리 예산을 넘으면 안 보이는 그림부터 내리고, 그래도 모자라면 줄인다.
   */
  private build(
    name: string,
    img: HTMLImageElement | ImageBitmap,
    minSide = 0,
    replacing = 0,
    maxSide = Infinity,
    noMip = false,
    orig?: { w: number; h: number },
  ): Texture {
    // orig: 줄여 해독한 그림(ImageBitmap)이면 원본 크기 (그리는 크기·다시 올리기 기준)
    const w = orig?.w ?? (img instanceof HTMLImageElement ? img.naturalWidth : img.width);
    const h = orig?.h ?? (img instanceof HTMLImageElement ? img.naturalHeight : img.height);
    const side = Math.max(w, h, 1);
    this.nativeSide.set(name, side);
    if (!this.traits.has(name)) this.traits.set(name, imageTraits(img));
    const need = this.needSide.get(name);
    const target = Math.max(minSide, need !== undefined ? need * 1.15 : side, MIN_SIDE);
    // 픽셀 그림(원작 imageSmoothing 끔)은 줄여 올리면 픽셀 그대로 다시 늘려 블록처럼 뭉개졌다 → 최대 크기 안이면 원본 그대로
    const pixel = this.nearest.has(name);
    let k = pixel ? Math.min(1, MAX_TEX / side) : Math.min(1, MAX_TEX / side, target / side, Math.max(MIN_SIDE, maxSide) / side);
    // 밉맵(줄여 보일 때 쓰는 작은 단계들)은 그래픽 메모리를 1/3쯤 더 쓴다
    const mip = pixel || noMip ? 1 : 4 / 3;
    const want = w * h * 4 * k * k * mip;
    // replacing: 이 텍스처로 바꾸면 내려갈 예전 텍스처 크기 (자리로 친다)
    if (this.gpuBytes - replacing + want > TEX_BUDGET) this.evict(this.gpuBytes - replacing + want - TEX_BUDGET, performance.now());
    const room = TEX_BUDGET - this.gpuBytes + replacing;
    if (want > room && !pixel) {
      const minK = Math.min(1, MIN_SIDE / side);
      k = Math.max(minK, k * Math.sqrt(Math.max(0, room) / want));
    }
    let t: Texture;
    if (k < 0.999 || !(img instanceof HTMLImageElement)) {
      // 줄여서 올리고, 그리는 크기는 원래대로
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(w * k));
      cv.height = Math.max(1, Math.round(h * k));
      const g = cv.getContext('2d');
      if (g) {
        if (pixel) g.imageSmoothingEnabled = false;
        else g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, cv.width, cv.height);
      }
      t = Texture.from(cv);
      this.texFactor.set(t, w / cv.width);
      this.stats.shrunk++;
      this.addBytes(t, cv.width * cv.height * 4 * mip);
    } else {
      t = Texture.from(img);
      this.addBytes(t, w * h * 4 * mip);
    }
    if (pixel) t.source.scaleMode = 'nearest';
    // 큰 그림을 작게 보일 때 계단처럼 깨지지 않게 밉맵 (처음 올리기 전에 켜야 만들어진다).
    // 크게 보여서 다시 올린 텍스처(noMip)는 거의 원래 크기로 보이므로 밉맵 없이 — 메모리 1/4 절약, 작아지면 기본판(밉맵 있음)으로 되돌린다
    else if (!noMip) t.source.autoGenerateMipmaps = true;
    if (noMip) this.noMip.add(t);
    return t;
  }

  /**
   * 지금 올린 해상도가 화면에 필요한 것보다 낮으면 (카메라가 다가가 확대됨) 원본에서 더 크게 다시 올린다.
   * 지금 보이는 그림 중 가장 많이 확대된 것부터, 동시에 몇 장씩. 예산이 차 있으면 안 보이는 그림을 내려 자리를 만든다.
   * (예전: 0.4초에 한 장, 예산 95%면 건너뜀 → 카메라가 빠르게 다가가는 장면(Phantigma)에서 작은 그림을 크게 늘린 채
   *  뭉개진 덩어리로 오래 보였다)
   */
  private upgrade(now: number): void {
    // 해독이 끝난 큰 그림은 0.15초에 한 장씩만 올린다 (여러 장이 한 프레임에 몰리면 끊긴다)
    if (this.upgradeReady.length && now - this.lastUploadAt >= 150) {
      const { name, img, goal, orig } = this.upgradeReady.shift()!;
      this.upgrading.delete(name);
      this.lastUploadAt = now;
      const old = this.tex.get(name);
      if (old && old !== 'loading') {
        const keep = this.base.get(name) === old;
        const t = this.build(name, img, goal, keep ? 0 : (this.texBytes.get(old) ?? 0), Infinity, true, orig);
        this.upload(t);
        if (img instanceof HTMLImageElement) releaseImage(img, t);
        this.swap(name, old, t);
      }
      if (!(img instanceof HTMLImageElement)) img.close();
    }
    if (now - this.lastUpgrade < 120) return;
    this.lastUpgrade = now;
    while (this.upgrading.size < MAX_UPGRADING) {
      let best: string | null = null;
      let bestRatio = 1;
      let bestGoal = 0;
      let bestCur: Texture | null = null;
      for (const [name, t] of this.tex) {
        if (!t || t === 'loading' || this.upgrading.has(name)) continue;
        if (!this.shownRecently(name, now)) continue; // 지금 안 보이는 그림은 나중에
        if (now - (this.upgradeHold.get(name) ?? -1e9) < 3000) continue; // 자리가 없어 실패한 직후
        const nat = this.nativeSide.get(name);
        const need = this.needSide.get(name);
        if (!nat || need === undefined) continue;
        const cur = Math.max(t.width, t.height);
        // 밉맵 없이 크게 올린 텍스처가 절반 아래로 작아지면 기본판(밉맵 있음)으로 — 줄여 보일 때 깨지지 않게
        const b = this.base.get(name);
        if (b && b !== t && this.noMip.has(t) && need < cur * 0.5) {
          this.swap(name, t, b);
          continue;
        }
        const goal = Math.min(nat, MAX_TEX, need * 1.15);
        if (cur >= nat - 1 || cur >= goal * 0.92) continue;
        const ratio = goal / cur;
        if (ratio > bestRatio) {
          bestRatio = ratio;
          best = name;
          bestGoal = goal;
          bestCur = t;
        }
      }
      if (!best || !bestCur) return;
      // 자리: 새 텍스처 크기 - 지금 텍스처 크기 (기본판은 그대로 두므로 빼지 않는다). 모자라면 안 보이는 그림부터 내린다
      const curBytes = this.texBytes.get(bestCur) ?? 0;
      const freed = this.base.get(best) === bestCur ? 0 : curBytes;
      // 새 텍스처는 밉맵 없음 (기본판이 밉맵이면 ×3/4)
      const extra = curBytes * bestRatio * bestRatio * (this.noMip.has(bestCur) || this.nearest.has(best) ? 1 : 0.75) - freed;
      if (this.gpuBytes + extra > TEX_BUDGET) this.evict(this.gpuBytes + extra - TEX_BUDGET, now);
      // 그래도 지금보다 1.2배 넘게 키울 자리가 없으면 잠시 미룬다 (같은 크기로 다시 올리기만 반복하지 않게)
      if (TEX_BUDGET - this.gpuBytes < curBytes * 1.44 - freed) {
        this.upgradeHold.set(best, now);
        continue;
      }
      const name = best;
      const goal = bestGoal;
      const url = this.urlOf(name);
      if (!url) {
        this.upgradeHold.set(name, now);
        continue;
      }
      this.upgrading.add(name);
      // 원본보다 작게 올릴 거면 그 크기로 바로 해독 (원본 크기 해독은 폰 사진 한 장에 수십 MB)
      const sz = this.sizeOf(name);
      const side = sz ? Math.max(sz.w, sz.h) : 0;
      const kk = side ? Math.min(1, MAX_TEX / side, (goal * 1.1) / side) : 1;
      const viaImage = () => {
        const img = new Image();
        img.src = url;
        decoded(img).then(
          () => {
            if (this.destroyed) return;
            this.upgradeReady.push({ name, img, goal });
          },
          () => this.upgrading.delete(name),
        );
      };
      if (sz && kk < 0.95 && !this.nearest.has(name)) {
        void scaledBitmap(url, sz.w, sz.h, kk).then((r) => {
          if (!r) return viaImage();
          if (this.destroyed) return r.bmp.close();
          this.upgradeReady.push({ name, img: r.bmp, goal, orig: r });
        });
      } else viaImage();
    }
  }

  /** 같은 그림의 새 텍스처로 바꾸고 예전 것은 내린다 — 예전 것이 기본판이면 두고 (장식은 다음 프레임에 새 텍스처를 받는다). */
  private swap(name: string, old: Texture, t: Texture): void {
    this.tex.set(name, t);
    const b = this.base.get(name);
    if (b) this.stats.upgraded += (t === b ? 0 : 1) - (old === b ? 0 : 1);
    for (const o of this.objs) {
      if (o.image === name && (o.node instanceof Sprite || o.node instanceof TilingSprite)) {
        o.node.texture = Texture.EMPTY;
        o.image = null;
      }
      if (o.ps) {
        const oldCells = this.cells.get(old);
        const sheet = o.ps.def.sheet && (o.ps.def.sheet[0] > 1 || o.ps.def.sheet[1] > 1) ? o.ps.def.sheet : null;
        for (const q of o.ps.live) {
          if (q.s.texture === old || (oldCells && oldCells.includes(q.s.texture))) q.s.texture = sheet ? this.cell(t, sheet[0], sheet[1]) : t;
        }
        for (const sp of o.ps.pool) if (sp.texture === old || (oldCells && oldCells.includes(sp.texture))) sp.texture = Texture.EMPTY;
      }
    }
    if (old === b) return;
    this.texFactor.delete(old);
    this.gpuBytes -= this.texBytes.get(old) ?? 0;
    this.texBytes.delete(old);
    const cl = this.cells.get(old);
    if (cl) {
      for (const c of cl) c.destroy();
      this.cells.delete(old);
    }
    old.destroy(true);
  }

  private addBytes(t: Texture, b: number): void {
    this.texBytes.set(t, b);
    this.gpuBytes += b;
  }

  /** 한동안 안 쓴 그림을 GPU에서 내린다 (그 그림을 쓰던 장식은 다시 보일 때 새로 불러온다). */
  private sweep(now: number): void {
    // 미리 올렸으면 시간으로는 내리지 않는다 (예산이 모자랄 때 evict가 크게 올린 것만 기본판으로 되돌린다)
    if (this.preloaded || now - this.lastSweep < 1000) return;
    this.lastSweep = now;
    let dropped: Set<string> | null = null;
    for (const [name, t] of this.tex) {
      if (!t || t === 'loading') continue;
      if (now - (this.lastUsed.get(name) ?? 0) < UNLOAD_AFTER_MS) continue;
      (dropped ??= new Set()).add(name);
    }
    if (dropped) this.drop(dropped);
  }

  /**
   * 예산을 넘을 때: 지금 화면에 안 쓰이는 그림을 오래된 것부터 need 바이트만큼 내린다.
   * 기본판이 있는 그림은 기본판으로 되돌리기만 한다 (기본판은 내리지 않는다).
   */
  /** 0.5초 안에, 또는 지난 프레임에 화면에 쓴 그림 */
  private shownRecently(name: string, now: number): boolean {
    const last = this.lastUsed.get(name) ?? -1e9;
    return now - last < 500 || last >= this.lastFrame;
  }

  private evict(need: number, now: number): void {
    const cand: [string, number, number][] = [];
    for (const [name, t] of this.tex) {
      if (!t || t === 'loading') continue;
      if (this.base.get(name) === t) continue;
      const last = this.lastUsed.get(name) ?? 0;
      if (this.shownRecently(name, now)) continue; // 지금 보이는 그림은 두고
      cand.push([name, last, this.texBytes.get(t) ?? 0]);
    }
    cand.sort((a, b) => a[1] - b[1]);
    const out = new Set<string>();
    let freed = 0;
    for (const [name, , b] of cand) {
      if (freed >= need) break;
      const base = this.base.get(name);
      if (base) this.swap(name, this.tex.get(name) as Texture, base);
      else out.add(name);
      freed += b;
    }
    if (out.size) this.drop(out);
  }

  private drop(dropped: Set<string>): void {
    for (const o of this.objs) {
      if (o.image && dropped.has(o.image) && (o.node instanceof Sprite || o.node instanceof TilingSprite)) {
        o.node.texture = Texture.EMPTY;
        o.image = null;
      }
    }
    for (const o of this.objs) {
      if (!o.ps) continue;
      for (const name of dropped) {
        const t = this.tex.get(name) as Texture;
        const cl = this.cells.get(t);
        for (const q of o.ps.live) if (q.s.texture === t || (cl && cl.includes(q.s.texture))) q.s.texture = Texture.EMPTY;
        for (const sp of o.ps.pool) if (sp.texture === t || (cl && cl.includes(sp.texture))) sp.texture = Texture.EMPTY;
      }
    }
    for (const name of dropped) {
      const t = this.tex.get(name) as Texture;
      this.texFactor.delete(t);
      this.gpuBytes -= this.texBytes.get(t) ?? 0;
      this.texBytes.delete(t);
      const cl = this.cells.get(t);
      if (cl) {
        for (const c of cl) c.destroy();
        this.cells.delete(t);
      }
      t.destroy(true);
      this.tex.delete(name);
      this.stats.loaded--;
      this.stats.unloaded++;
    }
  }

  /**
   * camX, camY: 카메라 중심 (화면 좌표, y 아래쪽). camRot: 카메라 회전 (도). time: 곡 시각 (초, 입자 시뮬레이션용).
   */
  update(camX: number, camY: number, camRot: number, time?: number, camZoom = 1, pxPerWorld = 1, view?: ViewBox): void {
    const decos = this.tl.decos;
    const now = performance.now();
    this.pxPerWorld = pxPerWorld;
    this.sweep(now);
    this.upgrade(now);
    this.lastFrame = now;
    // 화면에 필요한 해상도는 이번 프레임에 보이는 장식으로 새로 잰다 (줄어들면 다음에 올릴 때만 반영)
    const need = new Map<string, number>();
    const hidden = (window as unknown as { __orbitHide?: Set<string> }).__orbitHide;
    this.maskUsed = false;
    for (const ms of this.maskSets.values()) ms.used = false;
    // 지금 가림막인 장식들 (번호·깊이 범위)
    const masks: { i: number; range?: [number, number] }[] = [];
    for (let i = 0; i < decos.length; i++) if (decos[i].mask === 'mask') masks.push({ i, range: decos[i].def.maskRange });
    let waiting = 0;
    const cull = !!view && !noCullTest();
    const viewR = view && cull ? Math.hypot(view.hw, view.hh) + view.pad : Infinity;
    // 화면을 완전히 덮은 불투명 그림 중 가장 앞의 것 (그 뒤는 안 보이므로 그리지 않는다)
    this.cover = 0;
    let coverZ = -Infinity;
    const rc = degToRad(camRot);
    const cos = Math.cos(-rc);
    const sin = Math.sin(-rc);
    // 입자는 곡 시각 차이로 움직인다 (뒤로 가면 = 재시작, 모두 지움)
    let dt = 0;
    let rewound = false;
    if (time !== undefined) {
      if (this.lastTime !== null) {
        dt = time - this.lastTime;
        if (dt < 0) rewound = true;
        dt = Math.max(0, Math.min(0.1, dt));
      }
      this.lastTime = time;
    }
    for (let i = 0; i < decos.length; i++) {
      const d = decos[i];
      const o = this.objs[i];
      const node = o.node;
      const def = d.def;
      if (o.ps) this.stepParticles(o.ps, d, dt, rewound, time ?? 0);
      // 깊이·가리기 바뀜 (원작 MoveDecorations)
      const sync = def.syncDepth ? this.syncZ(d) : null;
      if (node.zIndex !== (sync ?? -d.depth) || (sync !== null) !== (node.parent === this.tileLayer && !!this.tileLayer) || (d.mask === 'mask') !== (node.parent === this.maskLayer)) this.place(o, d.mask, d.depth, sync);
      const isMask = d.mask === 'mask';
      // 가림막은 투명도와 상관없이 모양만 쓴다 (원작 SpriteMask)
      node.visible = d.visible && (isMask || d.opacity * d.calpha > 0.001) && (!o.ps || o.ps.live.length > 0);
      // 자동 시험용: 이름으로 장식 숨기기 (원작과 비교할 때 어느 장식이 덮는지 찾기)
      if (hidden && ((d.image && hidden.has(d.image)) || d.tags.some((t) => hidden.has(t)))) node.visible = false;
      const want = d.mask === 'inside' || d.mask === 'outside' ? d.mask : null;
      // 이 장식의 깊이를 덮는 가림막만 (범위 없는 가림막은 모두에게)
      let key = '';
      if (want) {
        for (const m of masks) if (!m.range || (d.depth >= m.range[0] && d.depth <= m.range[1])) key += (key ? ',' : '') + m.i;
        // 걸리는 가림막이 하나도 없으면: 안쪽만 보이는 장식은 안 보이고, 바깥만 보이는 장식은 다 보인다
        if (!key && want === 'inside') node.visible = false;
      }
      const set = want && key ? this.maskSet(key) : null;
      if (want !== o.masked || key !== (o.maskKey ?? '')) {
        o.masked = want;
        o.maskKey = key;
        // 그림 한 장(스프라이트)은 가림막을 셰이더에서 바로 읽어 그린다 (화면 다시 읽기 없음). 나머지는 Pixi 가리기
        const quad = !!set && node instanceof Sprite && !masklessTest();
        if (quad && !o.mq) o.mq = new MaskedQuad();
        if (!quad && o.mq) {
          o.mq.destroy();
          o.mq = undefined;
        }
        node.renderable = !quad;
        // 원작 가림막은 모양(알파)만 본다 — 빨강 채널을 쓰면 검게 칠한 가림막이 없는 것처럼 돼 화면이 까매진다
        if (set && !quad) node.setMask({ mask: set.sprite, inverse: want === 'outside', channel: 'alpha' });
        else node.mask = null;
      }
      if (set && node.visible) set.used = true;
      if (!node.visible) continue;
      if (isMask || want) this.maskUsed = true;
      // 이미지 교체·지연 로드
      if (o.image) this.lastUsed.set(o.image, now);
      if ((node instanceof Sprite || node instanceof TilingSprite) && d.image !== o.image) {
        const t = d.image ? this.texture(d.image) : null;
        if (t || !d.image) {
          node.texture = t ?? Texture.EMPTY;
          o.image = d.image;
          if (node instanceof TilingSprite && t) {
            // 원작 tile은 크기는 그대로 두고 그 안에 그림을 여러 번 (BIKE 산: 6번 반복, 한 칸 = 흐름 거리)
            node.width = t.width;
            node.height = t.height;
            node.tileScale.set(1 / (def.tile?.[0] ?? 1), 1 / (def.tile?.[1] ?? 1));
          }
        } else if (this.tex.get(d.image) === 'loading') waiting++;
      }
      // 글자 바꾸기 (원작 SetText)
      if (node instanceof Text) {
        const want = d.text ?? def.text ?? '';
        if (node.text !== want) node.text = want;
      }
      const px = (def.position?.[0] ?? 0) + d.ox;
      const py = (def.position?.[1] ?? 0) + d.oy;
      // 크기는 절대값 (타임라인이 장식 정의 크기에서 시작)
      const rel = d.rel ?? def.relativeTo ?? 'tile';
      // 원작 줌: 카메라에 붙은 장식은 카메라와 함께 커지고 작아져 화면에서 그대로 보이고(위치도),
      // lockScale이면 반대로 월드 크기를 지킨다. 월드 장식은 lockScale일 때만 화면 크기를 지킨다.
      // (Phantigma 장면 전환 사각형: 줌아웃 상태에서 원래 계산이면 화면 밖으로 못 빠져 화면을 계속 덮었다)
      const zk = camZoom > 0 ? 1 / camZoom : 1;
      let sx = d.sx;
      let sy = d.sy;
      if (rel === 'camera' ? !def.lockScale : def.lockScale) {
        // 월드 장식의 lockScale은 레벨 시작 줌 기준으로 크기를 지킨다
        // (AWC2026 ofnr 돌 고리: 시작 줌 230%에서 원작은 보통 장식과 같은 크기 — 100% 기준이면 2.3배 커졌다)
        const k = rel === 'camera' ? zk : this.startZoom * zk;
        sx *= k;
        sy *= k;
      }
      // 크기 0인 장식은 그리지 않는다 — 보이지 않는데도 섞기 모드(Difference 등)·가리기면 화면 크기 그리기가 한 번씩 더 들었다
      // (QuomodocunquizE: 크기 0으로 숨겨 둔 Difference 장식들)
      if (Math.abs(sx) < 1e-6 || Math.abs(sy) < 1e-6) {
        node.visible = false;
        continue;
      }
      const rot = (def.rotation ?? 0) + d.rot;
      let x: number;
      let y: number;
      let r = -degToRad(rot);
      if (rel === 'camera') {
        // 화면에 붙음: 카메라 회전만큼 되돌려 월드에 놓는다
        const vx = px * zk;
        const vy = -py * zk;
        x = camX + vx * cos - vy * sin;
        y = camY + vx * sin + vy * cos;
        r -= rc;
      } else {
        const tile = rel === 'tile' ? this.chart.tiles[Math.min(this.chart.tiles.length - 1, d.relFloor)] : null;
        // 원작 RedPlanet·BluePlanet 기준: 그 행성을 따라다닌다 (행성 덮개·두 번째 행성 쌍 — ofnr '시계' 장면)
        const pl = rel === 'red' ? this.planetPos[0] : rel === 'blue' ? this.planetPos[1] : null;
        const bx = pl ? pl.x : tile ? tile.x : 0;
        const by = pl ? pl.y : tile ? -tile.y : 0;
        // 카메라 따라가기 (원작 parallax): 장식 자신의 자리에서 카메라가 벗어난 만큼 비율로 따라가고,
        // parallaxOffset은 그 위에 그대로 더한다 (BIKE 산 장식: 위·아래로 벌려 두는 값 — 비율을 곱하면 화면 가운데를 덮었다).
        // 100%면 화면 가운데에 고정. 기준을 장식이 붙은 타일로 잡으면 멀리 놓인 큰 배경(Hello (BPM) 2025의 하늘)이 화면 밖으로 나갔다
        const ax = bx + px;
        const ay = by - py;
        x = ax + (camX - ax) * d.parx + d.pox;
        y = ay + (camY - ay) * d.pary - d.poy;
        if (def.lockRotation) r -= rc;
      }
      node.position.set(x, y);
      node.rotation = r;
      const opa = d.opacity * d.calpha;
      node.alpha = isMask ? 1 : Math.min(1, opa);
      // 100% 초과: 검은 바탕 위에 색을 그만큼 곱한 것처럼 하얗게 (원작 불투명도 1200% 등)
      const col = opa > 1 && !isMask ? scaleColor(d.color, opa) : d.color;
      if (o.ps) {
        // 입자 묶음: 색은 입자마다, 크기 배율은 장식 크기
        node.scale.set(sx, sy);
        if (d.image) {
          const grow = o.ps.def.sizeLife ? Math.max(1, o.ps.def.sizeLife[0], o.ps.def.sizeLife[1]) : 1;
          const px = TILE_LEN * o.ps.def.size[1] * grow * Math.max(Math.abs(sx), Math.abs(sy)) * this.pxPerWorld;
          need.set(d.image, Math.max(need.get(d.image) ?? 0, px));
        }
        continue;
      }
      if (o.tile) {
        o.tile.body.tint = col;
        this.shapeTile(o, d);
      } else if (node instanceof Sprite || node instanceof TilingSprite || node instanceof Text || node instanceof Graphics) node.tint = col;
      if (node instanceof Sprite || node instanceof TilingSprite) {
        const f = this.texFactor.get(node.texture) ?? 1;
        const tw = (node.texture.width || 1) * f;
        const th = (node.texture.height || 1) * f;
        node.scale.set(DECO_PX * sx * f, DECO_PX * sy * f);
        if (d.image) {
          const nat = this.nativeSide.get(d.image) ?? 4096;
          const px = nat * DECO_PX * Math.max(Math.abs(sx), Math.abs(sy)) * this.pxPerWorld;
          need.set(d.image, Math.max(need.get(d.image) ?? 0, Math.min(nat, px)));
        }
        // 원작 pivotOffset: 장식 자리가 회전 중심이고 그림은 (회전·크기 배율을 곱해) 그만큼 옮겨진다.
        // 검증: ofnr 시계의 흰 행성 쌍(크기 250%, 1.1, 처음 회전 180)이 한 걸음 2.75씩, rz4 쌍(150%, 1)이 1.5씩 끊김 없이 굴러간다
        if (d.pvx || d.pvy || def.pivot) node.anchor.set(0.5 - d.pvx / (tw * DECO_PX), 0.5 + d.pvy / (th * DECO_PX));
        // 화면 밖 그림은 그리지 않는다 (가림막은 그대로). 그림을 감싸는 원 + 회전 중심 이동이 화면을 감싸는 원에 안 닿으면
        if (!isMask) {
          const ex = Math.abs(sx) * (tw * DECO_PX * 0.5 + Math.abs(d.pvx));
          const ey = Math.abs(sy) * (th * DECO_PX * 0.5 + Math.abs(d.pvy));
          if (Math.hypot(x - camX, y - camY) > viewR + Math.hypot(ex, ey)) node.visible = false;
        }
        const tr = o.image ? this.traits.get(o.image) : undefined;
        if (def.blend === 'difference') node.blendMode = cull && tr?.white && col === 0xffffff ? (INVERT_BLEND as BLEND_MODES) : 'difference';
        if (cull && view && tr?.opaque && node.visible && !isMask && !want && !def.blend && node.alpha >= 1 && sync === null && node instanceof Sprite) {
          const front = d.depth < 0;
          if ((front ? 2 : 1) > this.cover || ((front ? 2 : 1) === this.cover && node.zIndex > coverZ)) {
            if (coversView(x - camX, y - camY, r, tw * DECO_PX * sx, th * DECO_PX * sy, node.anchor.x, node.anchor.y, cos, sin, view)) {
              this.cover = front ? 2 : 1;
              coverZ = node.zIndex;
            }
          }
        }
      } else {
        node.scale.set(sx, sy);
        // 도형·글자: 회전 중심 이동 (그림과 같이 크기를 곱한 만큼 옮겨진다)
        if (!(node instanceof Text) && (d.pvx || d.pvy || node.pivot.x || node.pivot.y)) node.pivot.set(-d.pvx, d.pvy);
      }
    }
    if (this.cover) {
      const layer = this.cover === 2 ? this.front : this.behind;
      for (const o of this.objs) {
        const n = o.node;
        if (n.visible && (n.parent === layer ? n.zIndex < coverZ : this.cover === 2 && n.parent === this.behind)) n.visible = false;
      }
    }
    for (const [k, v] of need) this.needSide.set(k, v);
    this.waiting = waiting;
    // 가림막을 읽으며 그리는 사각형: 스프라이트를 그대로 따라간다 (가림막 그림은 renderMask에서)
    for (const o of this.objs) {
      const q = o.mq;
      if (!q) continue;
      const n = o.node as Sprite;
      if (q.parent !== n.parent) n.parent?.addChild(q);
      q.copy(n);
    }
  }

  /** 입자 한 묶음 진행: 방출·이동·수명. */
  private stepParticles(ps: PSys, d: DecoState, dt: number, rewound: boolean, time: number): void {
    const p = ps.def;
    if (rewound || ps.clearSerial !== d.clearSerial) {
      for (const q of ps.live) this.release(ps, q);
      ps.live = [];
      ps.debt = 0;
      ps.clearSerial = d.clearSerial;
    }
    const k = p.speed ?? 1;
    const sdt = dt * k;
    const max = p.max ?? 1000;
    // 방출: 켜져 있고 (반복이 아니면) 방출 시간 안
    let emitting = d.emitting && d.visible;
    if (emitting && !p.loop && p.duration && time - d.emitSince > p.duration) emitting = false;
    let n = 0;
    if (emitting && sdt > 0) {
      ps.debt += ps.rate * sdt;
      n = Math.floor(ps.debt);
      ps.debt -= n;
    }
    if (d.burst > 0) {
      n += d.burst;
      d.burst = 0;
    }
    n = Math.min(n, max - ps.live.length);
    if (n > 0) {
      const tex = d.image ? this.texture(d.image) : null;
      // 그림을 정했는데 아직 없거나(불러오는 중·파일 없음) 못 찾으면 내지 않는다
      // (흰 사각형으로 대신 그리면 .adofai만 불러온 QuomodocunquizE에서 화면이 하얗게 덮였다)
      if (!(d.image && !tex)) for (let j = 0; j < n; j++) this.spawn(ps, tex);
    }
    // 살아 있는 입자가 쓰는 그림은 내리지 않는다
    if (ps.live.length && d.image) this.lastUsed.set(d.image, performance.now());
    // world: 방출 장소가 움직인 만큼 입자를 반대로 옮겨 제자리에 둔다 (회전은 무시)
    const L = ps.layer;
    if (p.world && ps.lx !== null && ps.ly !== null && L.scale.x && L.scale.y) {
      const dx = (L.x - ps.lx) / L.scale.x;
      const dy = (L.y - ps.ly) / L.scale.y;
      if (dx || dy)
        for (const q of ps.live) {
          q.x -= dx;
          q.y += dy;
        }
    }
    ps.lx = L.x;
    ps.ly = L.y;
    // 이동·수명
    const keep: Particle[] = [];
    for (const q of ps.live) {
      q.age += sdt;
      if (q.age >= q.life) {
        this.release(ps, q);
        continue;
      }
      q.x += q.vx * sdt;
      q.y += q.vy * sdt;
      q.rot += q.spin * sdt;
      const f = q.age / q.life;
      q.s.position.set(q.x, -q.y);
      q.s.rotation = -degToRad(q.rot);
      q.s.alpha = alphaAt(p.alphaKeys, f);
      if (p.sizeLife) {
        const m = p.sizeLife[0] + (p.sizeLife[1] - p.sizeLife[0]) * f;
        q.s.scale.set(q.bx * m, q.by * m);
      }
      q.s.tint = ps.c0 === ps.c1 ? ps.c0 : lerpColor(ps.c0, ps.c1, f);
      keep.push(q);
    }
    ps.live = keep;
  }

  /** 그림을 cols×rows 칸으로 나눈 한 칸 (칸 그림은 원래 그림이 바뀌기 전까지 재사용) */
  private readonly cells = new Map<Texture, Texture[]>();
  private cell(tex: Texture, cols: number, rows: number): Texture {
    let list = this.cells.get(tex);
    if (!list) {
      list = [];
      const w = tex.width / cols;
      const h = tex.height / rows;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) list.push(new Texture({ source: tex.source, frame: new Rectangle(tex.frame.x + c * w, tex.frame.y + r * h, w, h) }));
      this.cells.set(tex, list);
    }
    return list[Math.floor(Math.random() * list.length)];
  }

  private spawn(ps: PSys, tex: Texture | null): void {
    const p = ps.def;
    const s = ps.pool.pop() ?? new Sprite(Texture.EMPTY);
    s.anchor.set(0.5);
    const sheet = tex && p.sheet && (p.sheet[0] > 1 || p.sheet[1] > 1) ? p.sheet : null;
    s.texture = tex ? (sheet ? this.cell(tex, sheet[0], sheet[1]) : tex) : Texture.WHITE;
    const size = rand(p.size[0], p.size[1]);
    // 원작 입자 크기는 그림 픽셀 크기와 상관없이 길이 단위 (1 = 타일 하나, 그림의 긴 변 기준).
    // 그림 크기를 곱하면 1024px 빛 그림 입자가 화면 수십 배로 커져 화면이 하얗게 덮였다 (Phantigma).
    // 그림이 없으면 작은 흰 사각형.
    const side = Math.max(1, s.texture.width, s.texture.height);
    const k = tex ? (TILE_LEN * size) / side : (TILE_LEN * 0.08 * size) / side;
    const bx = k;
    const by = k;
    s.scale.set(bx, by);
    const area = p.area ?? [0, 0];
    let x = (Math.random() - 0.5) * area[0];
    let y = (Math.random() - 0.5) * area[1];
    if (p.circle) {
      // 원 안 (arc가 있으면 그 각도 범위만)
      const a = degToRad(Math.random() * (p.arc ?? 360));
      const r = Math.sqrt(Math.random()) * 0.5;
      x = Math.cos(a) * r * area[0];
      y = Math.sin(a) * r * area[1];
    }
    const q: Particle = {
      s,
      x,
      y,
      bx,
      by,
      vx: rand(p.velocity[0][0], p.velocity[1][0]),
      vy: rand(p.velocity[0][1], p.velocity[1][1]),
      rot: p.rot0 ? rand(p.rot0[0], p.rot0[1]) : 0,
      spin: p.spin ? rand(p.spin[0], p.spin[1]) : 0,
      size,
      age: 0,
      life: Math.max(0.05, rand(p.lifetime[0], p.lifetime[1])),
    };
    s.visible = true;
    ps.layer.addChild(s);
    ps.live.push(q);
  }

  private release(ps: PSys, q: Particle): void {
    q.s.visible = false;
    ps.layer.removeChild(q.s);
    if (ps.pool.length < 500) ps.pool.push(q.s);
    else q.s.destroy();
  }

  private maskSet(key: string): MaskSet {
    let ms = this.maskSets.get(key);
    if (!ms) {
      ms = { members: new Set(key.split(',').map(Number)), sprite: new Sprite(Texture.EMPTY), rt: null, used: false };
      this.maskSets.set(key, ms);
    }
    return ms;
  }

  /**
   * 가림막 장식들을 묶음마다 화면 크기 그림으로 그려 둔다 (가려질 장식의 mask). 카메라 변환이 정해진 뒤, 화면 그리기 전에.
   * worldTransform: 월드 → 화면 변환.
   */
  renderMask(renderer: Renderer, worldTransform: Matrix, width: number, height: number): void {
    if (!this.maskUsed) return;
    const res = renderer.resolution;
    const w = Math.max(1, Math.ceil(width));
    const h = Math.max(1, Math.ceil(height));
    for (const ms of this.maskSets.values()) {
      if (!ms.used) continue;
      if (!ms.rt || ms.rt.width !== w || ms.rt.height !== h || ms.rt.source.resolution !== res) {
        ms.rt?.destroy(true);
        ms.rt = RenderTexture.create({ width: w, height: h, resolution: res });
        ms.sprite.texture = ms.rt;
      }
      // 이 묶음의 가림막만 그린다
      for (let i = 0; i < this.objs.length; i++) {
        const n = this.objs[i].node;
        if (n.parent === this.maskLayer) n.renderable = ms.members.has(i);
      }
      renderer.render({ container: this.maskLayer, target: ms.rt, clear: true, clearColor: [0, 0, 0, 0], transform: worldTransform });
    }
    for (const n of this.maskLayer.children) n.renderable = true;
    for (const o of this.objs) {
      if (!o.mq || !o.maskKey) continue;
      const rt = this.maskSets.get(o.maskKey)?.rt;
      if (rt) o.mq.useMask(rt, o.masked === 'outside');
      else o.mq.visible = false;
    }
  }

  destroy(): void {
    this.destroyed = true;
    // 타일 층에 끼운 장식은 behind·front에 없다 (트랙이 먼저 지워졌으면 이미 지워짐)
    if (this.tileLayer) for (const o of this.objs) for (const n of [o.node, o.mq]) if (n && !n.destroyed && n.parent === this.tileLayer) n.destroy({ children: true });
    for (const u of this.upgradeReady) if (!(u.img instanceof HTMLImageElement)) u.img.close();
    this.upgradeReady.length = 0;
    for (const list of this.cells.values()) for (const t of list) t.destroy();
    this.maskLayer.destroy({ children: true });
    for (const ms of this.maskSets.values()) {
      ms.sprite.destroy();
      ms.rt?.destroy(true);
    }
    this.maskSets.clear();
    this.behind.destroy({ children: true });
    this.front.destroy({ children: true });
    for (const t of this.tex.values()) if (t && t !== 'loading') t.destroy(true);
    for (const [name, t] of this.base) if (this.tex.get(name) !== t) t.destroy(true);
  }
}
