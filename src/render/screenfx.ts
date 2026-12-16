import { KawaseBlurFilter } from 'pixi-filters/kawase-blur';
import {
  AlphaFilter,
  BlurFilter,
  ColorMatrixFilter,
  Container,
  Filter,
  GlProgram,
  Graphics,
  NoiseFilter,
  Texture,
  TexturePool,
  UniformGroup,
  type ColorMatrix,
  type FilterSystem,
  type RenderSurface,
} from 'pixi.js';
import type { BloomState, FilterState } from '../core/timeline';

/**
 * 화면 필터 (원작 SetFilter·Bloom 근사). 무대 전체(배경·월드·플래시)에 걸린다.
 * - 색: 흑백·세피아·반전·대비·야간 투시·네온·펑크 … → 색 행렬 하나로 합침
 * - 흐림: 블러 계열 → BlurFilter
 * - 잡음: Grain·Static·VHS … → NoiseFilter
 * - 화면 왜곡: 픽셀화·색 번짐(Aberration)·주사선·어안·포스터화 → 셰이더 하나
 * - 날씨: Rain·Blizzard·PixelSnow → 입자 오버레이
 * 세기는 0 = 없음, 1 = 원작 100%.
 */

type Mat = number[]; // 4×5 색 행렬 (20개)

const ID: Mat = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

/** 두 색 행렬 합성 (a 다음 b). */
function mul(a: Mat, b: Mat): Mat {
  const r = new Array<number>(20);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 5; j++) {
      let v = 0;
      for (let k = 0; k < 4; k++) v += b[i * 5 + k] * a[k * 5 + j];
      if (j === 4) v += b[i * 5 + 4];
      r[i * 5 + j] = v;
    }
  }
  return r;
}
/** 항등 행렬과 섞기 (세기 k). */
function mix(m: Mat, k: number): Mat {
  return m.map((v, i) => ID[i] + (v - ID[i]) * k);
}
const GRAY: Mat = [0.3, 0.59, 0.11, 0, 0, 0.3, 0.59, 0.11, 0, 0, 0.3, 0.59, 0.11, 0, 0, 0, 0, 0, 1, 0];
const SEPIA: Mat = [0.393, 0.769, 0.189, 0, 0, 0.349, 0.686, 0.168, 0, 0, 0.272, 0.534, 0.131, 0, 0, 0, 0, 0, 1, 0];
const INVERT: Mat = [-1, 0, 0, 0, 1, 0, -1, 0, 0, 1, 0, 0, -1, 0, 1, 0, 0, 0, 1, 0];
const NIGHT: Mat = [0.1, 0.4, 0, 0, 0, 0.3, 1, 0.3, 0, 0.05, 0, 0.4, 0.1, 0, 0, 0, 0, 0, 1, 0];
function contrast(c: number): Mat {
  const o = 0.5 * (1 - c);
  return [c, 0, 0, 0, o, 0, c, 0, 0, o, 0, 0, c, 0, o, 0, 0, 0, 1, 0];
}
function saturation(s: number): Mat {
  const r = (1 - s) * 0.3;
  const g = (1 - s) * 0.59;
  const b = (1 - s) * 0.11;
  return [r + s, g, b, 0, 0, r, g + s, b, 0, 0, r, g, b + s, 0, 0, 0, 0, 0, 1, 0];
}
function brightness(k: number, tint: number, amt: number): Mat {
  const tr = ((tint >> 16) & 255) / 255;
  const tg = ((tint >> 8) & 255) / 255;
  const tb = (tint & 255) / 255;
  return [k, 0, 0, 0, tr * amt, 0, k, 0, 0, tg * amt, 0, 0, k, 0, tb * amt, 0, 0, 0, 1, 0];
}
function hue(deg: number): Mat {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const lr = 0.213;
  const lg = 0.715;
  const lb = 0.072;
  return [
    lr + c * (1 - lr) + s * -lr, lg + c * -lg + s * -lg, lb + c * -lb + s * (1 - lb), 0, 0,
    lr + c * -lr + s * 0.143, lg + c * (1 - lg) + s * 0.14, lb + c * -lb + s * -0.283, 0, 0,
    lr + c * -lr + s * -(1 - lr), lg + c * -lg + s * lg, lb + c * (1 - lb) + s * lb, 0, 0,
    0, 0, 0, 1, 0,
  ];
}

const FRAG = `
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uInputClamp;
uniform float uPixel;
uniform float uAberr;
uniform float uScan;
uniform float uFish;
uniform float uPoster;
uniform float uTime;
uniform float uVig;
uniform float uBloom;
uniform float uBloomThr;
uniform vec3 uBloomCol;
uniform float uWave;
uniform float uGlitch;
uniform vec2 uTile;
uniform vec2 uScroll;
uniform vec4 uHole;
uniform vec4 uShock;
uniform float uDark;
uniform float uSharp;
uniform float uManga;
uniform vec3 uAura;
uniform float uPlasma;
uniform float uCmOn;
uniform mat4 uCm;
uniform vec4 uCmOff;
uniform float uNoise;
uniform float uSeed;
uniform vec4 uTwist;
uniform vec4 uRot;
uniform vec3 uMirror;
uniform vec2 uEdge;
uniform vec2 uGrad;
uniform vec2 uDrops;
uniform vec4 uHex;
uniform vec3 uHexCol;
uniform vec3 uMangaCol;

float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
// 그라데이션 색 입히기 (원작 Gradients_*): 밝기 0~1 → 색
vec3 gradPal(float l, float k) {
  if (k < 0.5) return clamp(vec3(l * 3.0, l * 3.0 - 1.0, l * 3.0 - 2.0), 0.0, 1.0); // 불꽃: 검정→빨강→노랑→흰색
  if (k < 1.5) return clamp(vec3(1.5 - abs(l * 4.0 - 3.0), 1.5 - abs(l * 4.0 - 2.0), 1.5 - abs(l * 4.0 - 1.0)), 0.0, 1.0); // 열화상: 파랑→초록→노랑→빨강
  if (k < 2.5) return mix(vec3(0.25, 0.0, 0.45), mix(vec3(0.0, 0.9, 1.0), vec3(1.0, 0.25, 0.85), smoothstep(0.5, 1.0, l)), smoothstep(0.0, 0.5, l)); // 네온
  if (k < 3.5) return mix(vec3(0.0, 0.02, 0.2), mix(vec3(0.1, 0.6, 1.0), vec3(1.0), smoothstep(0.6, 1.0, l)), smoothstep(0.0, 0.6, l)); // 전기
  if (k < 4.5) return clamp(abs(fract(l + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); // 무지개
  if (k < 5.5) return vec3(0.1, 0.35, 0.15) * (1.0 - l) + vec3(0.55, 1.0, 0.65) * l; // 테크(초록)
  float q = floor(l * 7.99) / 7.0; // 안시: 8단계 무지개
  return clamp(abs(fract(q + vec3(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
}
// 육각 격자: (셀 안 좌표, 셀 번호)
vec4 hexCell(vec2 p) {
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  vec2 g = dot(a, a) < dot(b, b) ? a : b;
  return vec4(g, p - g);
}
float hexDist(vec2 p) {
  p = abs(p);
  return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}

vec2 toTex(vec2 s) { return s * uOutputFrame.zw * uInputSize.zw; }
// 색 행렬 (원작 순서대로 다른 효과보다 먼저 — 읽는 모든 점에 걸어야 색 번짐·선명하게가 따로 걸 때와 같다)
vec4 cmap(vec4 c) {
#ifdef F_CM
  vec4 u = c;
  if (u.a > 0.0) u.rgb /= u.a;
  vec4 r = uCm * u + uCmOff;
  return vec4(r.rgb * r.a, r.a);
#else
  return c;
#endif
}
vec4 samp(vec2 s) { return cmap(texture(uTexture, clamp(toTex(s), uInputClamp.xy, uInputClamp.zw))); }

void main() {
  vec2 s = vTextureCoord * uInputSize.xy / uOutputFrame.zw; // 화면 0~1
  vec2 s0 = s;
  // 화면 반복·흐름 (원작 ScreenTile·ScreenScroll): 음수 반복은 뒤집기
#ifdef F_TILE
  if (uTile.x != 1.0 || uTile.y != 1.0 || uScroll.x != 0.0 || uScroll.y != 0.0) {
    s = fract((s - 0.5) * uTile + 0.5 + uScroll);
  }
#endif
  // 거울·뒤집기·여러 화면 (원작 FX_Mirror·TV_Videoflip·FX_Screens)
#ifdef F_MIRROR
  if (uMirror.z > 1.0) s = fract(s * uMirror.z);
  if (uMirror.x > 0.5 && s.x > 0.5) s.x = 1.0 - s.x;
  if (uMirror.y > 0.5) s.y = 1.0 - s.y;
#endif
  // 화면 돌리기 (원작 EXTRA_Rotation): 기준점을 중심으로 통째로
#ifdef F_ROT
  {
    float asp = uOutputFrame.z / uOutputFrame.w;
    vec2 c0 = vec2(uRot.x, 1.0 - uRot.y);
    vec2 d = (s - c0) * vec2(asp, 1.0);
    float ca = cos(uRot.z);
    float sa = sin(uRot.z);
    d = vec2(ca * d.x - sa * d.y, sa * d.x + ca * d.y);
    s = c0 + d / vec2(asp, 1.0);
  }
#endif
  // 소용돌이 (원작 Distortion_Twist): 가운데일수록 많이 돈다
#ifdef F_TWIST
  {
    float asp = uOutputFrame.z / uOutputFrame.w;
    vec2 c0 = vec2(uTwist.x, 1.0 - uTwist.y);
    vec2 d = (s - c0) * vec2(asp, 1.0);
    float r = length(d);
    float R = max(uTwist.w, 0.01);
    if (r < R) {
      float t = 1.0 - r / R;
      float a = uTwist.z * t * t;
      float ca = cos(a);
      float sa = sin(a);
      d = vec2(ca * d.x - sa * d.y, sa * d.x + ca * d.y);
      s = c0 + d / vec2(asp, 1.0);
    }
  }
#endif
  // 물방울 (원작 WaterDrop·AAA_WaterDrop): 화면 유리에 맺혔다 사라지는 방울이 뒤를 굴절
#ifdef F_DROPS
  if (uDrops.x > 0.0) {
    float asp = uOutputFrame.z / uOutputFrame.w;
    vec2 g = s * vec2(asp, 1.0) * 8.0;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float rnd = h21(id);
    float life = fract(uTime * (0.15 + 0.35 * uDrops.y) + rnd);
    vec2 off = (vec2(h21(id + 1.3), h21(id + 2.7)) - 0.5) * 0.5;
    float rad = 0.16 + 0.16 * h21(id + 4.1);
    vec2 q = f - off;
    float m = smoothstep(rad, rad * 0.55, length(q)) * step(rnd, 0.3 + 0.45 * min(1.0, uDrops.x)) * (1.0 - life);
    s -= q / vec2(asp, 1.0) / 8.0 * m * 0.9 * min(1.5, uDrops.x);
  }
#endif
#ifdef F_FISH
  if (uFish > 0.0) {
    vec2 d = s - 0.5;
    float r2 = dot(d, d);
    s = 0.5 + d * (1.0 - uFish * 0.9 * (0.5 - r2));
  }
#endif
  // 블랙홀 (원작 BlackHole): 가운데로 빨려드는 굴절, 가운데는 검게
  float holeShade = 1.0;
#ifdef F_HOLE
  if (uHole.w > 0.0) {
    float asp = uOutputFrame.z / uOutputFrame.w;
    vec2 hp = vec2(uHole.x, 1.0 - uHole.y);
    vec2 d = (s - hp) * vec2(asp, 1.0);
    float r = length(d);
    float rad = uHole.z * 0.5;
    float k = rad * rad * uHole.w;
    s = hp + (d * (1.0 - k / max(r * r, 1e-4) * 0.35)) / vec2(asp, 1.0);
    // 가운데는 살짝만 어둡게 (검은 원판은 원작에선 배경 그림 쪽)
    holeShade = mix(0.75, 1.0, smoothstep(rad * 0.3, rad * 0.7, r));
  }
#endif
  // 충격파 (원작 Distortion_ShockWave): 한 점에서 둥근 굴절 고리가 계속 퍼져 나간다
#ifdef F_SHOCK
  if (uShock.w > 0.0) {
    float asp = uOutputFrame.z / uOutputFrame.w;
    vec2 sp = vec2(uShock.x, 1.0 - uShock.y);
    vec2 d = (s - sp) * vec2(asp, 1.0);
    float r = length(d);
    float ring = fract(uTime * uShock.z) * 1.4;
    float x = r - ring;
    float w = 0.07;
    if (abs(x) < w) {
      float a = 1.0 - abs(x) / w;
      s -= (d / max(r, 1e-3)) * sin(x / w * 3.14159) * 0.025 * a * uShock.w / vec2(asp, 1.0);
    }
  }
#endif
  // 출렁이는 기운 (원작 Vision_Aura): 가운데에서 퍼지는 물결 굴절
#ifdef F_AURA
  if (uAura.x > 0.0) {
    vec2 d = s - 0.5;
    float r = length(d);
    s += d / max(r, 1e-3) * sin(r * 40.0 - uTime * (1.0 + uAura.y * 4.0)) * 0.004 * uAura.x;
  }
#endif
  // 플라스마는 화면도 살짝 일렁인다
#ifdef F_PLASMA
  if (uPlasma > 0.0) s += vec2(sin(s.y * 11.0 + uTime * 1.3), cos(s.x * 9.0 - uTime)) * 0.005 * uPlasma;
#endif
  // 물결 (원작 Waves): 가로로 출렁
#ifdef F_WAVE
  if (uWave > 0.0) s.x += sin(s.y * 24.0 + uTime * 5.0) * 0.008 * uWave;
#endif
  // 글리치: 가로 띠 몇 줄이 순간적으로 옆으로 밀린다
#ifdef F_GLITCH
  if (uGlitch > 0.0) {
    float row = floor(s.y * 28.0);
    float r = fract(sin(row * 12.9898 + floor(uTime * 14.0) * 78.233) * 43758.5453);
    if (r > 1.0 - 0.3 * min(1.0, uGlitch)) s.x += (r - 0.85) * 0.25 * uGlitch;
  }
#endif
#ifdef F_PIXEL
  if (uPixel > 1.0) {
    vec2 px = uOutputFrame.zw;
    s = (floor(s * px / uPixel) + 0.5) * uPixel / px;
  }
#endif
  vec4 c;
#ifdef F_ABERR
  if (uAberr > 0.0) {
    vec2 o = vec2(uAberr / uOutputFrame.z, 0.0);
    vec4 m = samp(s);
    c = vec4(samp(s + o).r, m.g, samp(s - o).b, m.a);
  }
#else
    c = samp(s);
#endif
  // 선명하게 (원작 Sharpen): 둘레와의 차이를 키워 윤곽을 세운다
#ifdef F_SHARP
  if (uSharp > 0.0) {
    vec2 px = 1.0 / uOutputFrame.zw;
    vec3 n = samp(s + vec2(px.x, 0.0)).rgb + samp(s - vec2(px.x, 0.0)).rgb + samp(s + vec2(0.0, px.y)).rgb + samp(s - vec2(0.0, px.y)).rgb;
    c.rgb = clamp(c.rgb + (c.rgb * 4.0 - n) * uSharp * 0.5, 0.0, 1.0);
  }
#endif
  // 빛 번짐: 주변의 밝은 부분을 모아 더한다 (원작 Bloom 근사)
#ifdef F_BLOOM
  if (uBloom > 0.0) {
    vec3 acc = vec3(0.0);
    vec2 px = 1.0 / uOutputFrame.zw;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      vec2 dir = vec2(cos(a), sin(a));
      for (int j = 1; j <= 3; j++) {
        float r = float(j * j) * 7.0;
        vec3 b = samp(s + dir * r * px).rgb;
        acc += max(b - vec3(uBloomThr), 0.0) / float(j);
      }
    }
    c.rgb += acc * (uBloom / 8.0) * uBloomCol;
  }
#endif
  // 윤곽선 (원작 Edge_Sobel·Edge_Sigmoid·Drawing_* 만화·선화): 밝기 차이로 선을 찾는다
#ifdef F_EDGE
  if (uEdge.x > 0.0) {
    vec2 px = 1.0 / uOutputFrame.zw;
    float tl = lum(samp(s + vec2(-px.x, -px.y)).rgb), t = lum(samp(s + vec2(0.0, -px.y)).rgb), tr = lum(samp(s + vec2(px.x, -px.y)).rgb);
    float l = lum(samp(s + vec2(-px.x, 0.0)).rgb), r = lum(samp(s + vec2(px.x, 0.0)).rgb);
    float bl = lum(samp(s + vec2(-px.x, px.y)).rgb), b = lum(samp(s + vec2(0.0, px.y)).rgb), br = lum(samp(s + vec2(px.x, px.y)).rgb);
    float gx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl);
    float gy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
    float e = clamp(length(vec2(gx, gy)) * 1.5, 0.0, 1.0);
    if (uEdge.y > 0.5) c.rgb = mix(c.rgb, vec3(e), min(1.0, uEdge.x));
    else c.rgb *= 1.0 - e * min(1.0, uEdge.x);
  }
#endif
  // 그라데이션 색 입히기 (원작 Gradients_*)
#ifdef F_GRAD
  if (uGrad.x > 0.0) c.rgb = mix(c.rgb, gradPal(clamp(lum(c.rgb), 0.0, 1.0), uGrad.y) * c.a, min(1.0, uGrad.x));
#endif
  // 육각형 (원작 HexagonBlack·AAA_SuperComputer) · 점묘 (원작 SuperDot)
#ifdef F_HEX
  if (uHex.x > 0.0) {
    vec2 q = s0 * uOutputFrame.zw / max(4.0, uHex.y);
    if (uHex.z < 0.5) {
      float hd = hexDist(hexCell(q).xy);
      float edge = smoothstep(0.5 - 0.35 * min(1.0, uHex.x), 0.5, hd);
      c.rgb = mix(c.rgb, uHexCol * c.a, edge * min(1.0, uHex.x * 1.5));
    } else {
      vec2 cell = fract(q) - 0.5;
      vec4 cc = samp((floor(q) + 0.5) * max(4.0, uHex.y) / uOutputFrame.zw);
      float rad = 0.62 * sqrt(clamp(lum(cc.rgb), 0.0, 1.0));
      float dotm = smoothstep(rad, rad - 0.08, length(cell));
      c.rgb = mix(c.rgb, cc.rgb * dotm, min(1.0, uHex.x));
    }
  }
#endif
  // 색 행렬·잡음 (따로 걸면 화면 전체를 한 번씩 더 그려서 여기서 함께 — 성능)
#ifdef F_NOISE
  if (uNoise > 0.0) {
    float nd = (fract(sin(dot(gl_FragCoord.xy * uSeed, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * uNoise;
    c.rgb += nd * c.a;
  }
#endif
#ifdef F_POSTER
  if (uPoster > 1.0) c.rgb = floor(c.rgb * uPoster + 0.5) / uPoster;
#endif
#ifdef F_SCAN
  if (uScan > 0.0) {
    float line = 0.5 + 0.5 * sin(s.y * uOutputFrame.w * 1.6 + uTime * 6.0);
    c.rgb *= 1.0 - uScan * 0.35 * line;
  }
#endif
  // 옛 TV(원작 Arcade·Fisheye): 둥근 모서리 쪽이 어두워지고, 휘어진 화면 밖은 검게
#ifdef F_VIG
  if (uVig > 0.0) {
    vec2 d = abs(s0 - 0.5) * 2.0;
    float edge = pow(d.x, 6.0) + pow(d.y, 6.0);
    c.rgb *= 1.0 - uVig * smoothstep(0.35, 1.0, edge);
  }
#endif
#ifdef F_FISH
  if (uFish > 0.0 && (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0)) c = vec4(0.0, 0.0, 0.0, 1.0);
#endif
  c.rgb *= holeShade;
  // 암흑 물질 (원작 DarkMatter): 가운데를 도는 어두운 소용돌이와 보랏빛 가장자리
#ifdef F_DARK
  if (uDark > 0.0) {
    float asp = uOutputFrame.z / uOutputFrame.w;
    vec2 d = (s0 - 0.5) * vec2(asp, 1.0);
    float r = length(d);
    float a = atan(d.y, d.x);
    float sw = a * 3.0 + 6.0 / (r + 0.25) - uTime * 1.6;
    float band = 0.5 + 0.5 * sin(sw) * sin(sw * 0.5 + r * 9.0 - uTime);
    float fall = smoothstep(0.9, 0.05, r);
    float dm = clamp(band * fall * uDark, 0.0, 1.0);
    c.rgb = c.rgb * (1.0 - 0.75 * dm) + vec3(0.35, 0.1, 0.55) * pow(band, 6.0) * fall * 0.6 * uDark;
  }
#endif
  // 출렁이는 기운의 가장자리 색 (원작 Aura 색)
#ifdef F_AURA
  if (uAura.x > 0.0) {
    float e = smoothstep(0.25, 0.75, length(s0 - 0.5));
    c.rgb = mix(c.rgb, vec3(uAura.z), e * min(1.0, uAura.x) * 0.35);
  }
#endif
  // 플라스마 (원작 Vision_Plasma): 대리석처럼 일렁이는 명암 무늬 (색은 바꾸지 않는다)
#ifdef F_PLASMA
  if (uPlasma > 0.0) {
    vec2 q = s0 * vec2(uOutputFrame.z / uOutputFrame.w, 1.0) * 5.0;
    float t = uTime * 0.6;
    float v = sin(q.x + t) + sin(q.y * 0.8 - t) + sin((q.x + q.y) * 0.6 + t * 1.3) + sin(length(q - 2.5) * 1.5 - t);
    float band = 0.5 + 0.5 * sin(v * 2.4);
    c.rgb = mix(c.rgb, c.rgb * (0.75 + 0.5 * band) + vec3(0.06 * band), uPlasma * 0.6);
  }
#endif
  // 만화 집중선 번쩍임 (원작 Manga_FlashWhite): 가운데로 모이는 흰 선
#ifdef F_MANGA
  if (uManga > 0.0) {
    vec2 d = (s0 - 0.5) * vec2(uOutputFrame.z / uOutputFrame.w, 1.0);
    float a = atan(d.y, d.x) / 6.2831853 + 0.5;
    float fa = a * 260.0;
    float id = floor(fa);
    float rnd = fract(sin(id * 91.7 + floor(uTime * 12.0) * 13.1) * 43758.5);
    // 가는 선 (칸 가운데만), 가운데 쪽은 비운다
    float thin = 1.0 - smoothstep(0.08, 0.3, abs(fract(fa) - 0.5));
    float line = step(0.5, rnd) * thin * smoothstep(0.22 + 0.25 * rnd, 0.75, length(d));
    c.rgb = mix(c.rgb, uMangaCol, clamp(line * uManga * 0.8, 0.0, 1.0));
  }
#endif
  finalColor = c;
}`;

const VERT = `
in vec2 aPosition;
out vec2 vTextureCoord;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
vec4 filterVertexPosition(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  return vec4(position, 0.0, 1.0);
}
vec2 filterTextureCoord(void) { return aPosition * (uOutputFrame.zw * uInputSize.zw); }
void main(void) {
  gl_Position = filterVertexPosition();
  vTextureCoord = filterTextureCoord();
}`;

/**
 * 쓰는 효과만 넣은 왜곡 셰이더 (효과 목록 → 프로그램, 한 번 만들면 재사용).
 * 예전엔 모든 효과를 uniform 조건문으로 한 셰이더에 넣어 픽셀마다 다 거쳤다 — 조건이 꺼져 있어도 큰 셰이더는
 * 폰 GPU에서 느리고, 소프트웨어 GPU에서는 색 행렬 하나만 써도 따로 거는 것보다 1.6배 느렸다.
 */
const distortPrograms = new Map<string, GlProgram>();
function distortProgram(key: string): GlProgram {
  let p = distortPrograms.get(key);
  if (!p) {
    const defs = key ? key.split(',').map((f) => `#define F_${f}\n`).join('') : '';
    p = GlProgram.from({ vertex: VERT, fragment: defs + FRAG, name: `orbit-distort${key ? '-' + key.replace(/,/g, '-') : ''}`, preferredVertexPrecision: 'highp', preferredFragmentPrecision: 'highp' });
    distortPrograms.set(key, p);
  }
  return p;
}

class DistortFilter extends Filter {
  private key = '';
  /** 이번 프레임에 쓰는 효과 (F_ 이름, 정해진 순서) */
  use(flags: string[]): void {
    const key = flags.join(',');
    if (key === this.key) return;
    this.key = key;
    this.glProgram = distortProgram(key);
  }
  constructor() {
    super({
      glProgram: distortProgram(''),
      resources: {
        fx: new UniformGroup({
          uPixel: { value: 0, type: 'f32' },
          uAberr: { value: 0, type: 'f32' },
          uScan: { value: 0, type: 'f32' },
          uFish: { value: 0, type: 'f32' },
          uPoster: { value: 0, type: 'f32' },
          uTime: { value: 0, type: 'f32' },
          uVig: { value: 0, type: 'f32' },
          uBloom: { value: 0, type: 'f32' },
          uBloomThr: { value: 0.5, type: 'f32' },
          uBloomCol: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
          uWave: { value: 0, type: 'f32' },
          uTile: { value: new Float32Array([1, 1]), type: 'vec2<f32>' },
          uScroll: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uGlitch: { value: 0, type: 'f32' },
          uHole: { value: new Float32Array([0.5, 0.5, 0.3, 0]), type: 'vec4<f32>' },
          uShock: { value: new Float32Array([0.5, 0.5, 1, 0]), type: 'vec4<f32>' },
          uDark: { value: 0, type: 'f32' },
          uSharp: { value: 0, type: 'f32' },
          uManga: { value: 0, type: 'f32' },
          uAura: { value: new Float32Array([0, 0, 0]), type: 'vec3<f32>' },
          uPlasma: { value: 0, type: 'f32' },
          uCmOn: { value: 0, type: 'f32' },
          uCm: { value: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), type: 'mat4x4<f32>' },
          uCmOff: { value: new Float32Array(4), type: 'vec4<f32>' },
          uNoise: { value: 0, type: 'f32' },
          uSeed: { value: 0.5, type: 'f32' },
          uTwist: { value: new Float32Array([0.5, 0.5, 0, 0.5]), type: 'vec4<f32>' },
          uRot: { value: new Float32Array([0.5, 0.5, 0, 0]), type: 'vec4<f32>' },
          uMirror: { value: new Float32Array([0, 0, 1]), type: 'vec3<f32>' },
          uEdge: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uGrad: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uDrops: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
          uHex: { value: new Float32Array([0, 24, 0, 0]), type: 'vec4<f32>' },
          uHexCol: { value: new Float32Array([0, 0, 0]), type: 'vec3<f32>' },
          uMangaCol: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
        }),
      },
    });
  }
  get u(): Record<string, number> & { uBloomCol: Float32Array; uTile: Float32Array; uScroll: Float32Array; uHole: Float32Array; uShock: Float32Array; uAura: Float32Array; uCm: Float32Array; uCmOff: Float32Array; uTwist: Float32Array; uRot: Float32Array; uMirror: Float32Array; uEdge: Float32Array; uGrad: Float32Array; uDrops: Float32Array; uHex: Float32Array; uHexCol: Float32Array; uMangaCol: Float32Array } {
    return (this.resources.fx as { uniforms: Record<string, number> & { uBloomCol: Float32Array; uTile: Float32Array; uScroll: Float32Array; uHole: Float32Array; uShock: Float32Array; uAura: Float32Array; uCm: Float32Array; uCmOff: Float32Array; uTwist: Float32Array; uRot: Float32Array; uMirror: Float32Array; uEdge: Float32Array; uGrad: Float32Array; uDrops: Float32Array; uHex: Float32Array; uHexCol: Float32Array; uMangaCol: Float32Array } }).uniforms;
  }
}

const EXTRACT_FRAG = `
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform float uThr;
void main() {
  vec4 c = texture(uTexture, vTextureCoord);
  // 밝기보다 '흰 정도'(가장 약한 채널) 위주 — 원작처럼 흰 타일은 빛나고 하늘색 타일은 덜 빛나게
  float l = 0.25 * max(c.r, max(c.g, c.b)) + 0.75 * min(c.r, min(c.g, c.b));
  // 문턱을 넘은 만큼 부드럽게
  finalColor = vec4(c.rgb * smoothstep(uThr, min(1.0, uThr + 0.25), l), 1.0);
}`;

/**
 * 입력과 같은 영역을 덮는 낮은 해상도 풀 텍스처 (scale = 입력 해상도 대비 배율).
 * 흐림 단계는 결과가 어차피 흐려서 낮은 해상도로 해도 똑같아 보이고, 그리는 양은 scale² 로 준다.
 * 바탕(타일·배경)은 원래 해상도 그대로 두어 선명하게 — 필터 전체 해상도를 낮추면 타일까지 흐려졌다.
 */
function aligned(input: Texture, scale: number): Texture {
  const pool = TexturePool as unknown as { getAlignedTexture?: (t: Texture, r: number) => Texture };
  if (scale >= 0.999 || !pool.getAlignedTexture) return TexturePool.getSameSizeTexture(input);
  const res = (input.source as unknown as { _resolution: number })._resolution ?? 1;
  return pool.getAlignedTexture(input, res * scale);
}

/**
 * 흐림(원작 Blur 등)을 낮은 해상도에서: 줄여 옮기고 → 흐리고 → 원래 크기로 늘린다.
 * 흐림이 약하면(몇 px) 줄이는 것만으로 달라 보이니 원래 해상도로.
 */
class SoftBlurFilter extends AlphaFilter {
  readonly inner = new BlurFilter({ strength: 0, quality: 2 });
  private readonly copy = new AlphaFilter({ alpha: 1 });
  /** 흐림 단계 해상도 배율 (1 = 원래) */
  scale = 0.5;
  override apply(fm: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
    const strength = Math.max(this.inner.strengthX, this.inner.strengthY);
    const k = strength >= 4 ? this.scale : 1;
    if (k >= 0.999) {
      this.inner.apply(fm, input, output, clear);
      return;
    }
    const small = aligned(input, k);
    this.copy.apply(fm, input, small, true);
    const blurred = aligned(input, k);
    this.inner.apply(fm, small, blurred, true);
    this.copy.apply(fm, blurred, output, clear);
    TexturePool.returnTexture(blurred);
    TexturePool.returnTexture(small);
  }
}

/** 밝은 부분만 남기기 */
class ExtractFilter extends Filter {
  constructor() {
    super({
      glProgram: GlProgram.from({ vertex: VERT, fragment: EXTRACT_FRAG, name: 'orbit-extract', preferredVertexPrecision: 'highp', preferredFragmentPrecision: 'highp' }),
      resources: { exU: new UniformGroup({ uThr: { value: 0.5, type: 'f32' } }) },
    });
  }
  set threshold(v: number) {
    (this.resources.exU as { uniforms: { uThr: number } }).uniforms.uThr = v;
  }
}

const GLOW_FRAG = `
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uMapTexture;
uniform sampler2D uMap2Texture;
uniform float uScale;
uniform vec3 uColor;
void main() {
  vec4 c = texture(uTexture, vTextureCoord);
  // 좁은 빛(가장자리 광채) + 넓은 빛(빛무리)
  vec3 g = texture(uMapTexture, vTextureCoord).rgb * 0.7 + texture(uMap2Texture, vTextureCoord).rgb * 1.3;
  finalColor = vec4(c.rgb + g * uScale * uColor, c.a);
}`;

/**
 * 빛 번짐 (원작 Bloom): 밝은 부분만 뽑아 넓게 흐린 뒤 색을 입혀 더한다.
 * 흰 타일 둘레로 크고 부드러운 빛무리가 생긴다.
 */
class GlowFilter extends Filter {
  private readonly extract = new ExtractFilter();
  private readonly kawase = new KawaseBlurFilter({ strength: 8, quality: 3 });
  private readonly kawase2 = new KawaseBlurFilter({ strength: 20, quality: 5 });
  constructor() {
    super({
      glProgram: GlProgram.from({ vertex: VERT, fragment: GLOW_FRAG, name: 'orbit-glow', preferredVertexPrecision: 'highp', preferredFragmentPrecision: 'highp' }),
      resources: {
        glowU: new UniformGroup({
          uScale: { value: 1, type: 'f32' },
          uColor: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
        }),
        uMapTexture: Texture.WHITE.source,
        uMap2Texture: Texture.WHITE.source,
      },
    });
  }
  get u(): { uScale: number; uColor: Float32Array } {
    return (this.resources.glowU as { uniforms: { uScale: number; uColor: Float32Array } }).uniforms;
  }
  set(threshold: number, scale: number, color: number, blurPx: number): void {
    this.extract.threshold = Math.max(0, Math.min(0.99, threshold));
    this.kawase.strength = blurPx * 0.3;
    this.kawase2.strength = blurPx;
    const u = this.u;
    u.uScale = scale;
    u.uColor[0] = ((color >> 16) & 255) / 255;
    u.uColor[1] = ((color >> 8) & 255) / 255;
    u.uColor[2] = (color & 255) / 255;
  }
  /** 흐림 단계 해상도 배율 — 넓은 빛무리는 그 절반 (빛은 원래 흐리므로 낮은 해상도로 해도 같은 모양, 그리는 양은 1/4~1/16) */
  soft = 0.5;
  override apply(fm: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
    const bright = aligned(input, this.soft);
    this.extract.apply(fm, input, bright, true);
    const blurred = aligned(input, this.soft);
    this.kawase.apply(fm, bright, blurred, true);
    const wide = aligned(input, this.soft * 0.5);
    this.kawase2.apply(fm, blurred, wide, true);
    this.resources.uMapTexture = blurred.source;
    this.resources.uMap2Texture = wide.source;
    fm.applyFilter(this, input, output, clear);
    // 풀 텍스처를 붙잡고 있으면 화면 크기가 바뀔 때(가로·세로 전환) 풀이 그 텍스처를 지워 매 프레임 오류로 화면이 꺼진다
    this.resources.uMapTexture = Texture.WHITE.source;
    this.resources.uMap2Texture = Texture.WHITE.source;
    TexturePool.returnTexture(wide);
    TexturePool.returnTexture(blurred);
    TexturePool.returnTexture(bright);
  }
}

interface Flake {
  x: number;
  y: number;
  v: number;
  s: number;
}

export class ScreenFx {
  private readonly cm = new ColorMatrixFilter();
  private readonly softBlur = new SoftBlurFilter();
  private get blur(): BlurFilter {
    return this.softBlur.inner;
  }
  /** 흐림·빛 번짐 계산 해상도 배율 (자동 화질이 낮추면 0.25) — 바탕 해상도는 그대로 */
  set soft(v: number) {
    this.softBlur.scale = v;
    if (this.glow) this.glow.soft = v;
  }
  private readonly noise = new NoiseFilter({ noise: 0 });
  private readonly distort: DistortFilter | null;
  private readonly glow: GlowFilter | null;
  /** 날씨 입자 (화면 좌표). */
  readonly weather = new Container();
  private readonly weatherGfx = new Graphics();
  private readonly barsGfx = new Graphics();
  private flakes: Flake[] = [];
  private lastKey = '';
  /** 화면 높이 (px) — 흐림 반경을 화면 크기에 맞춘다 */
  screenH = 720;

  constructor() {
    let d: DistortFilter | null = null;
    try {
      d = new DistortFilter();
    } catch (e) {
      console.warn('[ORBIT] 화면 왜곡 필터를 만들 수 없습니다', e);
    }
    this.distort = d;
    let g: GlowFilter | null = null;
    try {
      g = new GlowFilter();
    } catch (e) {
      console.warn('[ORBIT] 빛 번짐 필터를 만들 수 없습니다', e);
    }
    this.glow = g;
    this.weather.addChild(this.weatherGfx, this.barsGfx);
  }

  /**
   * 필터 목록 계산. 쓰는 필터만 돌려준다 (없으면 빈 배열 — 성능).
   * reduce: 효과 줄이기 설정이면 번쩍이고 지글거리는 효과는 끄거나 약하게.
   */
  filters(
    fs: ReadonlyMap<string, FilterState>,
    bloom: BloomState,
    timeSec: number,
    reduce: boolean,
    /** 카메라 이동 속도 (화면 px/초) — 모션 블러는 카메라가 움직일 때만. */
    motion: { x: number; y: number } = { x: 0, y: 0 },
    /** 화면 반복 (가로·세로)·흐름 오프셋 (화면 단위) */
    screen: { tile: [number, number]; scroll: [number, number] } = { tile: [1, 1], scroll: [0, 0] },
  ): Filter[] {
    const out: Filter[] = [];
    const k = (name: string) => Math.max(0, fs.get(name)?.intensity ?? 0);
    const any = (...names: string[]) => Math.max(0, ...names.map(k));

    // 색 행렬
    let m = ID;
    const apply = (mat: Mat, amt: number) => {
      if (amt > 0) m = mul(m, mix(mat, Math.min(1, amt)));
    };
    apply(GRAY, any('Grayscale', 'Drawing', 'FiftiesTV'));
    apply(SEPIA, k('Sepia'));
    apply(INVERT, k('Invert'));
    apply(NIGHT, k('NightVision'));
    // 선명하게(Sharpen)는 아래 셰이더에서 윤곽만 세운다 (대비로 바꾸면 큰 값에서 화면이 새까매진다)
    const con = any('Contrast', 'EdgeBlackLine', 'Drawing');
    if (con > 0) m = mul(m, contrast(1 + 0.8 * Math.min(2, con)));
    // 대비 배율 (원작 Color_Contrast): 1 = 그대로, 0 = 회색
    const ca = fs.get('ContrastAdj');
    if (ca && Math.abs(ca.intensity - 1) > 0.005) m = mul(m, contrast(Math.max(0, Math.min(3, ca.intensity))));
    const neon = Math.max(k('Neon'), 0.4 * any('Arcade', 'LED'));
    if (neon > 0) m = mul(m, saturation(1 + 0.8 * Math.min(2, neon)));
    const funk = k('Funk');
    if (funk > 0) m = mul(m, hue(((timeSec * 120) % 360) * Math.min(1, funk)));
    // 밝기 (원작 확장 필터 Brightness): 세기 = 배율 (1 = 그대로)
    // 색 채널 배율 (원작 FullColors)
    const ch = (n: string) => fs.get(n)?.intensity ?? 1;
    const cr = ch('ChanR');
    const cg = ch('ChanG');
    const cb = ch('ChanB');
    if (cr !== 1 || cg !== 1 || cb !== 1) m = mul(m, [cr, 0, 0, 0, 0, 0, cg, 0, 0, 0, 0, 0, cb, 0, 0, 0, 0, 0, 1, 0]);
    // 채도·색상 (원작 Color_BrightContrastSaturation·Colors_HSV·BleachBypass): 채도 1 = 그대로
    const sa = fs.get('SatAdj');
    if (sa && Math.abs(sa.intensity - 1) > 0.005) m = mul(m, saturation(Math.max(0, Math.min(4, sa.intensity))));
    const hs = k('HueShift');
    if (hs > 0.001) m = mul(m, hue((hs * 360) % 360));
    // 채널 바꾸기 (원작 Color_Switching): 1 = RGB→BRG, 2 = GBR, 3 = 빨강↔파랑, 4 = 빨강↔초록, 5 = 초록↔파랑
    const sw = Math.round(k('ChanSwap'));
    if (sw >= 1 && sw <= 5) {
      const P: Record<number, [number, number, number]> = { 1: [2, 0, 1], 2: [1, 2, 0], 3: [2, 1, 0], 4: [1, 0, 2], 5: [0, 2, 1] };
      const [pr, pg, pb] = P[sw];
      const row = (i: number) => [0, 1, 2].map((j) => (j === i ? 1 : 0));
      m = mul(m, [...row(pr), 0, 0, ...row(pg), 0, 0, ...row(pb), 0, 0, 0, 0, 0, 1, 0]);
    }
    // 채널 더하기 (원작 Colors_Adjust_ColorRGB·RgbClamp 시작값): -1~1
    const or = (fs.get('OffR')?.intensity ?? 1) - 1;
    const og = (fs.get('OffG')?.intensity ?? 1) - 1;
    const ob = (fs.get('OffB')?.intensity ?? 1) - 1;
    if (or !== 0 || og !== 0 || ob !== 0) m = mul(m, [1, 0, 0, 0, or, 0, 1, 0, 0, og, 0, 0, 1, 0, ob, 0, 0, 0, 1, 0]);
    const br = fs.get('Brightness');
    if (br && Math.abs(br.intensity - 1) > 0.005) m = mul(m, brightness(Math.max(0, Math.min(3, br.intensity)), 0, 0));
    if (bloom.intensity > 0 && (reduce || !this.glow)) {
      // 셰이더를 못 쓰면 밝기로 흉내
      const b = Math.min(2, bloom.intensity) * (reduce ? 0.3 : 1);
      m = mul(m, brightness(1 + 0.18 * b, bloom.color, 0.06 * b));
    }
    const cmOn = m !== ID;
    // 색 행렬은 맨 앞 (흐림 전) — 왜곡 셰이더를 어차피 쓰면 거기에 합친다 (아래)
    const cmAt = out.length;

    // 효과 줄이기: 무거운 필터(흐림·잡음·왜곡)는 건너뛰고 색만
    // 효과 줄이기: 번쩍이고 지글거리는 효과(잡음·색 번짐·주사선·글리치)만 끄고,
    // 레벨의 모습을 만드는 흐림·모자이크·화면 반복은 남긴다 (끄면 원작과 전혀 다른 화면이 된다)

    // 흐림
    const bl = any('Blur', 'GaussianBlur', 'BlurFocus');
    // 모션 블러: 카메라가 움직인 방향으로만, 속도에 비례 (가만히 있으면 없음)
    const mb = Math.min(3, k('MotionBlur'));
    const mx = Math.min(4, (Math.abs(motion.x) / 3000) * mb * 2);
    const my = Math.min(4, (Math.abs(motion.y) / 3000) * mb * 2);
    if (bl > 0 || mx > 1 || my > 1) {
      // 세기 1 ≈ 3px, 가장 세도 약 8px — 원작 흐림은 배경 분위기용이라 타일이 알아볼 수 있어야 한다
      const b = 3 * Math.min(2.7, bl);
      this.blur.strengthX = b + (mx > 1 ? mx : 0);
      this.blur.strengthY = b + (my > 1 ? my : 0);
      this.softBlur.padding = this.blur.padding;
      out.push(this.softBlur);
    }

    // 잡음
    const nz = any('Grain', 'Static', 'VHS', 'EightiesTV', 'FiftiesTV') + 0.3 * k('Compression') + 0.5 * k('Glitch');
    const noiseAmt = nz > 0 && !reduce ? Math.min(0.35, 0.1 * nz) : 0; // 원작 잡음은 은은하다 (트랙이 묻히지 않게)
    const noiseSeed = (timeSec * 7.31) % 1;

    // 왜곡
    if (this.distort) {
      const u = this.distort.u;
      const px = any('Pixelate', 'Compression', 'LED', 'PixelSnow') > 0 ? Math.max(k('Pixelate'), k('Compression') * 0.25, k('LED') * 0.35) : 0;
      u.uPixel = px > 0 ? 2 + 5 * Math.min(3, px) : 0;
      u.uAberr = reduce ? 0 : Math.min(24, 3 * any('Aberration', 'VHS', 'EightiesTV', 'Handheld', 'Glitch') + (k('Aberration') > 0 ? 1 : 0));
      u.uScan = reduce ? 0 : Math.min(1, 0.4 * any('Arcade', 'VHS', 'EightiesTV', 'FiftiesTV', 'LED'));
      // 원작 어안(Fisheye)은 세기 50에서도 가장자리가 살짝 휘는 정도
      u.uFish = Math.min(1.5, k('Fisheye')) * 0.35;
      // 색 단계: 세기 1 ≈ 12단계, 2 ≈ 8단계 (예전 세기 1 = 4단계는 구름·그라데이션 그림이 계단처럼 뭉개졌다 —
      // linear ring은 Posterize 100~200%를 몇 분씩 켜 둔다. 원작 값은 녹화로 확인 못 함)
      u.uPoster = k('Posterize') > 0 ? Math.max(6, 32 / (1 + 1.6 * k('Posterize'))) : 0;
      u.uTime = timeSec;
      u.uVig = Math.min(1, Math.max(k('Arcade'), 0.3 * k('Fisheye'), k('VHS'), k('EightiesTV'), k('FiftiesTV'), k('Vignette')) * 0.7);
      u.uWave = Math.min(3, k('Waves'));
      u.uGlitch = reduce ? 0 : Math.min(2, k('Glitch'));
      u.uHole[0] = k('HoleX');
      u.uHole[1] = k('HoleY');
      u.uHole[2] = Math.max(0.01, k('HoleSize'));
      u.uHole[3] = Math.min(3, k('Hole'));
      u.uShock[0] = k('ShockX');
      u.uShock[1] = k('ShockY');
      u.uShock[2] = Math.max(0.1, k('ShockSpeed'));
      u.uShock[3] = reduce ? 0 : Math.min(2, k('Shock'));
      u.uDark = Math.min(2, k('DarkMatter'));
      u.uSharp = Math.max(Math.min(4, k('SharpenX')), Math.min(1, k('Sharpen') * 0.5));
      u.uManga = reduce ? 0 : Math.min(1, k('MangaFlash'));
      u.uAura[0] = Math.min(3, k('Aura'));
      u.uAura[1] = k('AuraSpeed');
      u.uAura[2] = k('AuraTint');
      u.uPlasma = Math.min(1, k('Plasma'));
      u.uTwist[0] = fs.get('TwistX')?.intensity ?? 0.5;
      u.uTwist[1] = fs.get('TwistY')?.intensity ?? 0.5;
      u.uTwist[2] = Math.min(40, k('Twist')) * (k('TwistNeg') > 0.5 ? -1 : 1);
      u.uTwist[3] = Math.max(0.01, fs.get('TwistSize')?.intensity ?? 0.5);
      u.uRot[0] = fs.get('RotX')?.intensity ?? 0.5;
      u.uRot[1] = fs.get('RotY')?.intensity ?? 0.5;
      u.uRot[2] = k('Rotate');
      u.uMirror[0] = k('Mirror') > 0.5 ? 1 : 0;
      u.uMirror[1] = k('Flip') > 0.5 ? 1 : 0;
      u.uMirror[2] = Math.min(16, Math.round(k('Screens')));
      const mirror = u.uMirror[0] > 0 || u.uMirror[1] > 0 || u.uMirror[2] > 1;
      u.uDrops[0] = reduce ? 0 : Math.min(2, any('Drops', 'WaterDrop'));
      u.uDrops[1] = k('DropSpeed');
      u.uEdge[0] = Math.min(1, any('Edge', 'EdgeOnly'));
      u.uEdge[1] = k('EdgeOnly') > 0 ? 1 : 0;
      u.uGrad[0] = Math.min(1, k('Gradient'));
      u.uGrad[1] = Math.round(k('GradKind'));
      const hexA = any('Hex', 'HexagonBlack');
      const dotA = any('Dots', 'SuperDot');
      u.uHex[0] = Math.min(1, Math.max(hexA, dotA));
      u.uHex[1] = Math.max(4, hexA > 0 ? (fs.get('HexSize')?.intensity ?? 24) : 8);
      u.uHex[2] = hexA > 0 ? 0 : 1;
      u.uHexCol[0] = k('HexR');
      u.uHexCol[1] = k('HexG');
      u.uHexCol[2] = k('HexB');
      u.uMangaCol[0] = fs.get('MangaR')?.intensity ?? 1;
      u.uMangaCol[1] = fs.get('MangaG')?.intensity ?? 1;
      u.uMangaCol[2] = fs.get('MangaB')?.intensity ?? 1;
      // 0에 가까운 반복 횟수는 화면이 한 점으로 모이므로 막는다
      const tl = (v: number) => (Math.abs(v) < 0.05 ? (v < 0 ? -0.05 : 0.05) : v);
      u.uTile[0] = tl(screen.tile[0]);
      u.uTile[1] = tl(screen.tile[1]);
      u.uScroll[0] = screen.scroll[0] % 1;
      u.uScroll[1] = screen.scroll[1] % 1;
      const tiled = u.uTile[0] !== 1 || u.uTile[1] !== 1 || u.uScroll[0] !== 0 || u.uScroll[1] !== 0;
      u.uBloom = 0; // 빛 번짐은 GlowFilter가 맡는다
      u.uBloomThr = bloom.threshold;
      u.uBloomCol[0] = ((bloom.color >> 16) & 255) / 255;
      u.uBloomCol[1] = ((bloom.color >> 8) & 255) / 255;
      u.uBloomCol[2] = (bloom.color & 255) / 255;
      const need = u.uPixel > 1 || u.uAberr > 0 || u.uScan > 0 || u.uFish > 0 || u.uPoster > 0 || u.uVig > 0 || u.uBloom > 0 || u.uWave > 0 || u.uGlitch > 0 || u.uHole[3] > 0 || u.uShock[3] > 0 || u.uDark > 0 || u.uSharp > 0 || u.uManga > 0 || u.uAura[0] > 0 || u.uPlasma > 0 || tiled || mirror || u.uRot[2] !== 0 || u.uTwist[2] !== 0 || u.uDrops[0] > 0 || u.uEdge[0] > 0 || u.uGrad[0] > 0 || u.uHex[0] > 0;
      // 색 행렬·잡음은 왜곡 셰이더에 합친다: 왜곡을 어차피 쓰거나, 둘 다 켜져 있으면 (화면 전체를 그리는 횟수가 줄어든다)
      const merge = need || (cmOn && noiseAmt > 0);
      u.uCmOn = merge && cmOn ? 1 : 0;
      if (u.uCmOn) {
        // ColorMatrix(행 우선 4×5) → mat4(열 우선) + 더하는 값
        for (let r = 0; r < 4; r++) {
          for (let c = 0; c < 4; c++) u.uCm[c * 4 + r] = m[r * 5 + c];
          u.uCmOff[r] = m[r * 5 + 4];
        }
      }
      u.uNoise = merge ? noiseAmt : 0;
      u.uSeed = noiseSeed;
      if (merge) {
        // 쓰는 효과만 셰이더에 (순서는 F_ 블록 순서와 무관 — 이름 목록이 프로그램 열쇠)
        const f: string[] = [];
        if (tiled) f.push('TILE');
        if (mirror) f.push('MIRROR');
        if (u.uRot[2] !== 0) f.push('ROT');
        if (u.uTwist[2] !== 0) f.push('TWIST');
        if (u.uDrops[0] > 0) f.push('DROPS');
        if (u.uEdge[0] > 0) f.push('EDGE');
        if (u.uGrad[0] > 0) f.push('GRAD');
        if (u.uHex[0] > 0) f.push('HEX');
        if (u.uFish > 0) f.push('FISH');
        if (u.uHole[3] > 0) f.push('HOLE');
        if (u.uShock[3] > 0) f.push('SHOCK');
        if (u.uAura[0] > 0) f.push('AURA');
        if (u.uPlasma > 0) f.push('PLASMA');
        if (u.uWave > 0) f.push('WAVE');
        if (u.uGlitch > 0) f.push('GLITCH');
        if (u.uPixel > 1) f.push('PIXEL');
        if (u.uAberr > 0) f.push('ABERR');
        if (u.uSharp > 0) f.push('SHARP');
        if (u.uBloom > 0) f.push('BLOOM');
        if (u.uCmOn) f.push('CM');
        if (u.uNoise > 0) f.push('NOISE');
        if (u.uPoster > 1) f.push('POSTER');
        if (u.uScan > 0) f.push('SCAN');
        if (u.uVig > 0) f.push('VIG');
        if (u.uDark > 0) f.push('DARK');
        if (u.uManga > 0) f.push('MANGA');
        this.distort.use(f);
        out.push(this.distort);
        return out;
      }
    }
    if (cmOn) {
      this.cm.matrix = m as unknown as ColorMatrix;
      out.splice(cmAt, 0, this.cm);
    }
    if (noiseAmt > 0) {
      this.noise.noise = noiseAmt;
      this.noise.seed = noiseSeed;
      out.push(this.noise);
    }
    return out;
  }

  /**
   * 트랙 층(타일·행성)에만 거는 빛 번짐. 배경까지 번지면 화면이 뿌옇게 떠서 트랙만.
   * 화면 높이에 비례한 넓은 흐림 (720px 기준 약 25~45px).
   */
  /** scale: 레벨의 빛 번짐 배율 (1 = 기본) */
  worldFilters(bloom: BloomState, reduce: boolean, scale = 1): Filter[] {
    if (reduce || !this.glow || bloom.intensity <= 0 || scale <= 0) return [];
    const b = Math.min(3, bloom.intensity);
    // 빛 색은 흰색과 원작 색의 중간 (원작 빛무리는 거의 흰색)
    const c = bloom.color;
    const half = (sh: number) => Math.round(127.5 + ((c >> sh) & 255) / 2);
    const col = (half(16) << 16) | (half(8) << 8) | half(0);
    // 배율이 낮으면 세기와 퍼짐을 함께 줄인다 (퍼짐은 절반까지만)
    const spread = 0.5 + 0.5 * Math.min(1, scale);
    // 문턱을 직접 정한 레벨(0보다 큼)은 원작처럼 화면 전체에 (배경·구름까지 빛난다 — Plum - Timeline)
    const wide = this.bloomWide(bloom);
    const thr = wide ? Math.max(0.45, bloom.threshold) : Math.max(0.7, bloom.threshold);
    // 화면 전체일 때는 밝은 구름이 넓게 빛나므로 세기를 줄인다 (원작 녹화와 맞춤)
    const k = wide ? 0.6 + 0.25 * b : 1.1 + 0.5 * b;
    this.glow.set(thr, k * scale, col, (26 + 10 * Math.min(2, b)) * spread * (this.screenH / 720));
    return [this.glow];
  }

  /** 빛 번짐을 화면 전체(배경 포함)에 거는가: 레벨이 문턱을 0보다 크게 정했을 때. 문턱 0은 모든 것이 빛나 화면이 뿌옇게 떠서 트랙 층만. */
  bloomWide(bloom: BloomState): boolean {
    return bloom.threshold > 0.001;
  }

  /** 날씨 입자 그리기 (화면 크기 w×h, dt 초). */
  drawWeather(fs: ReadonlyMap<string, FilterState>, w: number, h: number, dt: number, reduce: boolean): void {
    // 와이드스크린 (원작 확장 필터 WideScreen): 세기 = 검은 띠가 가리는 비율 (위아래·좌우 합)
    const bars = this.barsGfx;
    bars.clear();
    const lh = fs.get('LetterboxH')?.intensity ?? 0;
    const lv = fs.get('LetterboxV')?.intensity ?? 0;
    if (lh > 0) {
      const bh = (h * Math.min(1, lh)) / 2;
      bars.rect(0, 0, w, bh).rect(0, h - bh, w, bh).fill({ color: 0x000000 });
    }
    if (lv > 0) {
      const bw = (w * Math.min(1, lv)) / 2;
      bars.rect(0, 0, bw, h).rect(w - bw, 0, bw, h).fill({ color: 0x000000 });
    }
    const g = this.weatherGfx;
    g.clear();
    const rain = fs.get('Rain')?.intensity ?? 0;
    const snow = Math.max(fs.get('Blizzard')?.intensity ?? 0, fs.get('PixelSnow')?.intensity ?? 0);
    const petals = Math.max(fs.get('Petals')?.intensity ?? 0, fs.get('PetalsInstant')?.intensity ?? 0);
    const kind = rain > 0 ? 'rain' : snow > 0 ? ((fs.get('Blizzard')?.intensity ?? 0) > 0 ? 'blizzard' : 'pixel') : petals > 0 ? 'petals' : '';
    const amt = Math.min(2, Math.max(rain, snow, petals)) * (reduce ? 0.3 : 1);
    if (!kind || amt <= 0) {
      this.flakes = [];
      this.lastKey = '';
      return;
    }
    const want = Math.round(120 * amt);
    if (this.lastKey !== kind) this.flakes = [];
    this.lastKey = kind;
    while (this.flakes.length < want) this.flakes.push({ x: Math.random(), y: Math.random(), v: 0.5 + Math.random(), s: Math.random() });
    this.flakes.length = want;
    for (const f of this.flakes) {
      if (kind === 'rain') {
        f.y += dt * 1.6 * f.v;
        f.x += dt * 0.15 * f.v;
      } else if (kind === 'blizzard') {
        f.y += dt * 0.5 * f.v;
        f.x += dt * 0.6 * f.v;
      } else if (kind === 'petals') {
        f.y += dt * 0.18 * f.v;
        f.x += dt * (0.08 + 0.05 * Math.sin(f.y * 8 + f.s * 6));
      } else {
        f.y += dt * 0.12 * f.v;
        f.x += dt * 0.03 * Math.sin(f.y * 12 + f.s * 6);
      }
      if (f.y > 1.05) {
        f.y -= 1.1;
        f.x = Math.random();
      }
      if (f.x > 1.05) f.x -= 1.1;
      const x = f.x * w;
      const y = f.y * h;
      if (kind === 'rain') g.moveTo(x, y).lineTo(x - 3, y - 18 * f.v).stroke({ width: 1.2, color: 0xaaccff, alpha: 0.45 });
      else if (kind === 'blizzard') g.circle(x, y, 1.2 + f.s * 2.2).fill({ color: 0xffffff, alpha: 0.75 });
      else if (kind === 'petals') {
        // 꽃잎 (원작 Petals·PetalsInstant): 분홍 타원이 돌며 흩날린다
        const r = (h / 120) * (0.7 + f.s * 0.6);
        const sq = Math.abs(Math.sin(f.y * 10 + f.s * 9));
        g.ellipse(x, y, r * 1.4, r * (0.35 + 0.65 * sq)).fill({ color: f.s > 0.5 ? 0xffc0d8 : 0xff9fc4, alpha: 0.85 });
      }
      else {
        const s = 3 + Math.round(f.s * 3);
        g.rect(Math.round(x / 3) * 3, Math.round(y / 3) * 3, s, s).fill({ color: 0xffffff, alpha: 0.85 });
      }
    }
  }
}
