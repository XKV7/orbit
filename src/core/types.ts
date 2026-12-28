/** 회전 방향. CW = 시계, CCW = 반시계. */
export type Dir = 'CW' | 'CCW';

export type EaseName =
  | 'linear'
  | 'inSine'
  | 'outSine'
  | 'inOutSine'
  | 'inQuad'
  | 'outQuad'
  | 'inOutQuad'
  | 'outBack'
  | 'outElastic';

export interface LevelMeta {
  title: string;
  artist: string;
  author: string;
  /** 예전 별점 난이도 (1~10) — 화면에는 안 쓰고 호환용으로만 남김 */
  difficulty: number;
  /** PGU 난이도 1~60 (P1~P20·G1~G20·U1~U20, `core/pgu.ts`). 없거나 0 = 미정 */
  pgu?: number;
  previewStart: number;
  /** 어디서 온 레벨인지 (원작에서 변환했으면 'adofai' — 화면 맞춤 등에 쓴다) */
  origin?: 'adofai';
}

export interface LevelSettings {
  songFile: string;
  bpm: number;
  offset: number;
  pitch: number;
  volume: number;
  countdownTicks: number;
  trackColor: string;
  bgColor: string;
  startDirection: Dir;
  /** 빛 번짐 배율 (1 = 기본, 0 = 끔). 레벨마다 조절 */
  glow?: number;
}

interface ActionBase {
  floor: number;
  /** 연출 이벤트: 타일을 친 뒤 이만큼(박) 늦게 시작. */
  delay?: number;
  /** 연출 이벤트: 제자리에서 실행하지 않고, 조건 이벤트(Conditional)가 이 태그를 부를 때만 실행 */
  cond?: string;
}

/** 카메라 기준: 행성(기본) · 특정 타일 · 월드 원점 · 직전 기준 유지. */
export type CameraAnchor = 'player' | 'tile' | 'global' | 'last';

export interface SetSpeedAction extends ActionBase {
  type: 'SetSpeed';
  bpm?: number;
  multiplier?: number;
}
export interface TwirlAction extends ActionBase {
  type: 'Twirl';
}
export interface CheckpointAction extends ActionBase {
  type: 'Checkpoint';
}
/** 행성 수 (원작 MultiPlanet). 3개면 다음 행성이 60° 앞에 있어 매 타일 공전각이 60° 줄어든다. */
export interface MultiPlanetAction extends ActionBase {
  type: 'MultiPlanet';
  planets: 2 | 3;
}
export interface MidspinAction extends ActionBase {
  type: 'Midspin';
}
export interface PauseAction extends ActionBase {
  type: 'Pause';
  beats: number;
}
export interface HoldAction extends ActionBase {
  type: 'Hold';
  /** 추가로 도는 박 수. toNext면 0일 수 있다. */
  beats: number;
  /** 원작 Hold(추가 바퀴 0): 다음 타일에 도착할 때까지 누르고 있다가 그때 뗀다 (떼기가 다음 타일 판정) */
  toNext?: boolean;
  /**
   * 홀드 타일 길이 (타일 칸, 원작 Hold): 다음 타일까지 그만큼 더 멀고, 누르는 동안 행성이 그 위를 미끄러진다.
   * 원작 = 0.6 × (2 × 추가 바퀴 + 1) × distanceMultiplier/100. 없으면 0.
   */
  length?: number;
}
/** 이 타일부터 자동으로 진행 (원작 AutoPlayTiles). */
export interface AutoPlayAction extends ActionBase {
  type: 'AutoPlay';
  enabled: boolean;
}
/** 행성 공전 속도 곡선 (원작 SetPlanetRotation). 박은 그대로, 타일 사이에서 도는 모양만 바뀐다. */
export interface PlanetEaseAction extends ActionBase {
  type: 'PlanetEase';
  ease: EaseName;
  /** 한 구간을 몇 조각으로 나눠 곡선을 반복할지 (1 = 한 번) */
  parts?: number;
  /** 조각마다 곡선을 뒤집어 번갈아 (원작 Mirror) */
  mirror?: boolean;
}
export interface CameraAction extends ActionBase {
  type: 'Camera';
  relativeTo?: CameraAnchor;
  /** relativeTo='tile'일 때 기준 타일 번호. */
  tile?: number;
  zoom?: number;
  rotation?: number;
  /** 기준점에서 떨어진 위치 (월드 단위). null인 축은 그대로 (원작 position의 빈 칸) */
  offset?: [number | null, number | null];
  duration?: number;
  ease?: EaseName;
}
export interface FlashAction extends ActionBase {
  type: 'Flash';
  color?: string;
  opacity?: number;
  /** 끝 색·불투명도 (생략 = 같은 색, 0). 끝나도 끝 상태가 남는다. */
  endColor?: string;
  endOpacity?: number;
  /** fg = 화면 전체(기본), bg = 배경만 (트랙 뒤) */
  plane?: 'fg' | 'bg';
  duration?: number;
}
/** 타일 모양: orbit(기본, 둥근 띠) · standard(채움 + 어두운 테두리) · neon(어두운 속 + 밝은 테두리, 밟으면 환하게) · basic(단색). */
export type TrackStyle = 'orbit' | 'standard' | 'neon' | 'basic' | 'neonlight';
export interface RecolorTrackAction extends ActionBase {
  type: 'RecolorTrack';
  from: number;
  to: number;
  color: string;
  duration?: number;
  style?: TrackStyle;
  /** 건너뛸 타일 수 (원작 gapLength): 적용, n개 건너뜀, 적용 … */
  gap?: number;
  /** 색 움직임: glow = 두 색 사이 물결(기본), blink = 두 색 번갈아 딱딱, rainbow = 무지개 */
  colorMode?: 'glow' | 'blink' | 'rainbow';
  /** 물결이 트랙 뒤쪽으로 (원작 Backward) */
  pulseBack?: boolean;
  /** 두 번째 색: 있으면 두 색 사이를 물결치듯 오간다 (원작 Glow). */
  color2?: string;
  /** 한 번 오가는 시간 (초). */
  glowDuration?: number;
  /** 물결 한 번의 길이 (타일 수). */
  pulseLength?: number;
  /** 지나간 타일이 하얗게 빛나는 정도 (0~1, 원작 trackGlowIntensity, 기본 1). standard·neon·basic 모양에서. */
  lit?: number;
}
export interface MoveTrackAction extends ActionBase {
  type: 'MoveTrack';
  from: number;
  to: number;
  /** 원래 위치 기준 이동량. null인 축은 그대로. */
  offset?: [number | null, number | null];
  rotation?: number;
  opacity?: number;
  /** 타일 크기 배율 (1 = 원래 크기). */
  scale?: number;
  /** 건너뛸 타일 수 (원작 gapLength) */
  gap?: number;
  duration?: number;
  ease?: EaseName;
}
/**
 * 타일 기본 배치 (원작 PositionTrack): from~to 타일의 원래 위치를 옮기고 기본 회전·크기·불투명도를 정한다.
 * 연출 이벤트가 아니라 레벨을 짤 때 정해지는 값 — MoveTrack은 이 위치·값을 기준으로 움직인다.
 */
export interface TrackBaseAction extends ActionBase {
  type: 'TrackBase';
  from: number;
  to: number;
  /** 원래 위치에 더하는 이동량 (월드 단위) */
  offset?: [number, number];
  rotation?: number;
  scale?: number;
  opacity?: number;
}
export interface BackgroundAction extends ActionBase {
  type: 'Background';
  color?: string;
  image?: string;
  /** 이미지 배치: cover(화면 채움, 기본) · contain · unscaled · tile. */
  fit?: 'cover' | 'contain' | 'unscaled' | 'tile';
  /** 이미지 색조 (#rrggbb). */
  tint?: string;
  /** 이미지 불투명도 (0~1, 기본 0.55). */
  opacity?: number;
  /** 배경 동영상 파일 이름 ('' = 끔). 소리 없이 곡 시각에 맞춰 재생. */
  video?: string;
  /** 동영상 시작 시각 (초, 곡 시각 기준). */
  videoOffset?: number;
  /** 끝나면 반복 */
  videoLoop?: boolean;
}
/** 화면 필터 (원작 SetFilter). intensity 0~1. */
export interface FilterAction extends ActionBase {
  type: 'Filter';
  filter: string;
  enabled: boolean;
  intensity?: number;
  /** 켜면서 다른 필터를 모두 끔. */
  exclusive?: boolean;
  duration?: number;
  ease?: EaseName;
  /** 'back' = 배경 층(배경·트랙 뒤 장식)에만 (원작 plane: Background) */
  plane?: 'back';
}
/** 빛 번짐 (원작 Bloom). intensity 0~(대략)2. */
export interface BloomAction extends ActionBase {
  type: 'Bloom';
  enabled: boolean;
  intensity?: number;
  threshold?: number;
  color?: string;
}
/** 화면 흔들림. strength: 타일 길이 대비 (1 = 한 타일). */
export interface ShakeAction extends ActionBase {
  type: 'Shake';
  duration: number;
  strength?: number;
  /** 초당 흔들림 횟수. */
  frequency?: number;
  fadeOut?: boolean;
}
export type TrackAppear = 'none' | 'fade' | 'grow' | 'extend' | 'drop' | 'rise' | 'scatter' | 'spin';
export type TrackDisappear = 'none' | 'fade' | 'shrink' | 'scatter' | 'retract' | 'spin';
/** 타일이 나타나고 사라지는 방식 (원작 AnimateTrack). */
export interface TrackAnimAction extends ActionBase {
  type: 'TrackAnim';
  appear?: TrackAppear;
  /** 칠 시각보다 이만큼(박) 앞에서 나타남. */
  beatsAhead?: number;
  disappear?: TrackDisappear;
  /** 친 뒤 이만큼(박) 지나 사라짐. */
  beatsBehind?: number;
}
/** 장식 움직이기 (원작 MoveDecorations). tag는 공백으로 여러 개. */
export type DecoTileIcon = 'speedUp' | 'speedUp2' | 'speedDown' | 'speedDown2' | 'twirl' | 'checkpoint';
export const DECO_TILE_ICONS: DecoTileIcon[] = ['speedUp', 'speedUp2', 'speedDown', 'speedDown2', 'twirl', 'checkpoint'];
export interface MoveDecorationsAction extends ActionBase {
  type: 'MoveDecorations';
  tag: string;
  /** 타일 도형의 꺾임 각도·아이콘 바꾸기 (원작 SetObject) — 아이콘 null = 없앰 */
  tileAngle?: number;
  tileIcon?: DecoTileIcon | null;
  /** 타일 도형 스타일 바꾸기 (원작 SetObject trackStyle) — standard = 기본 */
  tileStyle?: 'standard' | 'neon' | 'neonlight' | 'minimal';
  /**
   * 기준 바꾸기 (원작 MoveDecorations relativeTo): last = 지금 자리 기준(offset을 지금 위치에 더함),
   * tile = 이 이벤트의 타일, 그 밖은 장식 정의와 같은 뜻
   */
  relativeTo?: 'tile' | 'global' | 'camera' | 'red' | 'blue' | 'last';
  /** 원래 위치 기준 이동량 (월드 단위, y 위쪽). null인 축은 그대로. */
  offset?: [number | null, number | null];
  rotation?: number;
  /** null인 축은 그대로. */
  scale?: [number | null, number | null];
  /** 카메라 따라가기 비율 (0~1), null인 축은 그대로. */
  parallax?: [number | null, number | null];
  /** 카메라 따라가기 기준점 이동 (월드 단위), null인 축은 그대로. */
  parallaxOffset?: [number | null, number | null];
  /** 회전 중심 이동 (월드 단위, 원작 pivotOffset). null인 축은 그대로 */
  pivot?: [number | null, number | null];
  /** 색의 불투명도 (원작 8자리 색의 마지막 두 자리, 0~1). */
  alpha?: number;
  color?: string;
  opacity?: number;
  visible?: boolean;
  image?: string;
  /** 글자 장식의 글자 바꾸기 (원작 SetText) */
  text?: string;
  /** 입자 장식: 방출 시작·멈춤·모두 지우기 (원작 SetParticle) */
  particle?: 'start' | 'stop' | 'clear';
  /** 입자 장식: 한 번에 이만큼 뿜기 (원작 EmitParticle) */
  emit?: number;
  /** 가리기 바꾸기 ('none' = 가리기 없음) */
  mask?: DecoMask | 'none';
  /** 깊이 바꾸기 */
  depth?: number;
  duration?: number;
  ease?: EaseName;
}
/** 행성 크기·공전 반지름 (원작 ScalePlanets·ScaleRadius). 1 = 기본. */
export interface PlanetsAction extends ActionBase {
  type: 'Planets';
  radius?: number;
  /**
   * 반지름이 다음 타일까지의 간격도 정한다 (원작 ScaleRadius — 행성이 타일에 내려앉도록 타일 간격이 반지름을 따른다).
   * 이 타일에서 다음 타일까지부터 적용. 없으면 행성 공전만 바뀐다.
   */
  spacing?: boolean;
  size?: number;
  duration?: number;
  ease?: EaseName;
}
/**
 * 화면 전체 효과 (원작 ScreenTile·ScreenScroll·HallOfMirrors·SetFrameRate).
 * tile: 화면을 가로·세로 몇 번 반복 (음수 = 뒤집기), scroll: 초당 화면 몇 개만큼 흐르기,
 * mirrors: 화면을 지우지 않아 잔상이 남음, fps: 화면을 이 초당 장면 수로 끊기 (0 = 끔).
 */
export interface ScreenAction extends ActionBase {
  type: 'Screen';
  tile?: [number, number];
  scroll?: [number, number];
  mirrors?: boolean;
  fps?: number;
  duration?: number;
  ease?: EaseName;
}
/** 소리 (원작 SetHitsound·PlaySound). hitsound: 이후 타격음 종류 ('None' = 없음), play: 이 순간 소리 하나. */
export interface SoundAction extends ActionBase {
  type: 'Sound';
  hitsound?: string;
  hitVolume?: number;
  play?: string;
  volume?: number;
}
/** 명세 확장: 튜토리얼 안내 문구. */
export interface TextAction extends ActionBase {
  type: 'Text';
  text: string;
}

export type Action =
  | SetSpeedAction
  | TwirlAction
  | CheckpointAction
  | MidspinAction
  | PauseAction
  | HoldAction
  | CameraAction
  | FlashAction
  | RecolorTrackAction
  | MoveTrackAction
  | BackgroundAction
  | TextAction
  | FilterAction
  | BloomAction
  | ShakeAction
  | TrackAnimAction
  | MoveDecorationsAction
  | PlanetsAction
  | ScreenAction
  | SoundAction
  | JudgeRuleAction
  | KeyLimitAction
  | MultiPlanetAction
  | AutoPlayAction
  | PlanetEaseAction
  | ConditionalAction
  | TrackBaseAction
  | HideAction;
/** 이 타일부터 타일 아이콘·판정 글자 숨기기 (원작 Hide). */
export interface HideAction extends ActionBase {
  type: 'Hide';
  icons?: boolean;
  judgment?: boolean;
}

/** 판정 조건 이름 (원작 SetConditionalEvents의 칸) */
export type CondSlot = 'perfect' | 'hit' | 'earlyPerfect' | 'latePerfect' | 'early' | 'late' | 'tooEarly' | 'miss' | 'loss';
export const COND_SLOTS: CondSlot[] = ['perfect', 'hit', 'earlyPerfect', 'latePerfect', 'early', 'late', 'tooEarly', 'miss', 'loss'];
/** 이 타일 뒤로, 이 판정이 나오면 그 태그(cond)의 연출을 실행 (원작 SetConditionalEvents). 빈 on = 조건 끄기. */
export interface ConditionalAction extends ActionBase {
  type: 'Conditional';
  on: Partial<Record<CondSlot, string>>;
}

/** 이 타일부터 이 판정이 나오면 실패 (원작 대회용 SetConditionalEvents + 죽는 히트박스). 빈 목록 = 규칙 없음. */
/**
 * 쓸 수 있는 키 개수 제한 (원작 KeyLimiter): 이 타일부터 처음 누른 limit개의 키(터치는 모두 한 키)만 인정한다.
 * exceed — 그 밖의 키를 누르면 ignore = 무시, fail = 실패, event = tag의 조건 연출 실행 (once면 한 번만). limit 0 = 끄기.
 */
export interface KeyLimitAction extends ActionBase {
  type: 'KeyLimit';
  limit: number;
  exceed: 'ignore' | 'fail' | 'event';
  tag?: string;
  once?: boolean;
}
export interface JudgeRuleAction extends ActionBase {
  type: 'JudgeRule';
  fail: ('tooEarly' | 'early' | 'late' | 'earlyPerfect' | 'latePerfect')[];
}

export type ActionType = Action['type'];

/** 장식 (이미지 또는 글자). 위치·크기는 월드 단위 (TILE_LEN = 타일 한 칸, y 위쪽). */
export type DecoBlend = 'add' | 'screen' | 'overlay' | 'soft-light' | 'difference' | 'multiply';
export const DECO_BLENDS: DecoBlend[] = ['add', 'screen', 'overlay', 'soft-light', 'difference', 'multiply'];
export type DecoMask = 'mask' | 'inside' | 'outside';

export interface Decoration {
  /** 태그 (공백으로 여러 개) — MoveDecorations가 찾는 이름. */
  tag?: string;
  image?: string;
  text?: string;
  /** 기준: tile(floor 타일) · global(월드 원점) · camera(화면 중앙, 카메라와 함께 움직임). */
  relativeTo?: 'tile' | 'global' | 'camera' | 'red' | 'blue';
  floor?: number;
  position?: [number, number];
  /** 회전 중심 이동 (월드 단위). */
  pivot?: [number, number];
  rotation?: number;
  /** 이미지 원본 1px = 1/150 타일 기준 배율. */
  scale?: [number, number];
  color?: string;
  opacity?: number;
  /** 작을수록 앞. 0 이상은 트랙 뒤. */
  depth?: number;
  /** 기준 타일과 같은 층에 그린다 (원작 syncFloorDepth): depth는 그 타일보다 앞·뒤. 더 앞 타일들은 이 장식을 덮는다 */
  syncDepth?: boolean;
  /** 0 = 월드와 함께, 1 = 화면에 고정 (x, y). 기준 타일 위치를 중심으로 계산. */
  parallax?: [number, number];
  /** 카메라 따라가기 기준점 이동 (월드 단위). */
  parallaxOffset?: [number, number];
  /** 색의 불투명도 (0~1, 원작 8자리 색). opacity와 곱한다. */
  alpha?: number;
  /** 그림을 가로·세로 몇 번 이어 붙일지 (원작 tile). */
  tile?: [number, number];
  /** 섞는 방식: add = 더하기(원작 LinearDodge), screen = 스크린, 그 밖에 오버레이·소프트 라이트·차이·곱하기 */
  blend?: DecoBlend;
  /** 가리기 (원작 maskingType): mask = 가림막(안 보임), inside = 가림막 안에서만, outside = 가림막 밖에서만 */
  mask?: DecoMask;
  /**
   * 가림막이 가리는 깊이 범위 [작은 값, 큰 값] (원작 useMaskingDepth + maskingFrontDepth·maskingBackDepth).
   * 없으면 모든 가려질 장식에 걸린다. 있으면 깊이가 이 범위 안인 inside/outside 장식에만.
   */
  maskRange?: [number, number];
  /** false면 그림을 부드럽게 늘리지 않고 픽셀 그대로 (원작 imageSmoothing) */
  smooth?: boolean;
  /** 카메라 회전·확대와 상관없이 화면에서 같은 방향·크기 */
  lockRotation?: boolean;
  lockScale?: boolean;
  visible?: boolean;
  /** 글자 크기 (월드 단위). */
  fontSize?: number;
  /** 도형 장식 (원작 AddObject): 행성 또는 타일 모양. 크기는 scale 1 = 실제 행성·타일 크기. */
  shape?: 'planet' | 'tile';
  /** 타일 도형의 모양 (원작 트랙 스타일): neon = 검은 속 + 색 테두리, neonlight = 밝은 속 + 흰 테두리, minimal = 단색 */
  tileStyle?: 'neon' | 'neonlight' | 'minimal';
  /** 타일 도형을 미드스핀(짧은 뾰족한 타일) 모양으로 */
  midspin?: boolean;
  /** 타일 도형의 꺾임 각도 (원작 trackAngle: 180 = 곧은 타일, 90 = 직각, 360 = 끝 막음) */
  tileAngle?: number;
  /** 타일 도형 위 아이콘 */
  tileIcon?: DecoTileIcon;
  /** 입자 장식 (원작 AddParticle). image가 입자 그림. */
  particle?: ParticleDef;
}

/** 입자 방출 설정. 길이는 월드 단위(TILE_LEN), 시간은 초. */
export interface ParticleDef {
  /** 초당 방출 수 [최소, 최대] */
  rate: [number, number];
  /** 입자 수명 (초) [최소, 최대] */
  lifetime: [number, number];
  /** 입자 크기 (그림 원래 크기 배율) [최소, 최대] */
  size: [number, number];
  /** 속도 (월드 단위/초) — 최소 벡터, 최대 벡터 */
  velocity: [[number, number], [number, number]];
  /** 초당 회전 (도) [최소, 최대] */
  spin?: [number, number];
  /** 방출 영역 (월드 단위, 가로·세로 전체 크기). 0이면 한 점. */
  area?: [number, number];
  /** 수명 동안 색 [시작, 끝] (#rrggbb) */
  colors?: [string, string];
  /** 수명 동안 불투명도: [시각 0~1, 값 0~1] 목록 */
  alphaKeys?: [number, number][];
  /** 레벨 시작부터 방출 */
  autoPlay?: boolean;
  /** 방출 시간 (초, 반복 아니면 이만큼 뒤 멈춤) */
  duration?: number;
  loop?: boolean;
  /** 동시에 있을 수 있는 최대 입자 수 */
  max?: number;
  /** 시간 배율 (1 = 보통) */
  speed?: number;
  /** 방출 영역이 원 (area = 지름)이면 true — 아니면 사각형 */
  circle?: boolean;
  /** 원 영역에서 쓰는 각도 범위 (도, 360 = 한 바퀴) */
  arc?: number;
  /** 처음 회전 (도) [최소, 최대] */
  rot0?: [number, number];
  /** 수명 동안 크기 배율 [시작, 끝] */
  sizeLife?: [number, number];
  /** 그림을 가로·세로 몇 칸으로 나눠 입자마다 한 칸을 무작위로 (원작 randomTextureTiling) */
  sheet?: [number, number];
  /** 뿜은 뒤에는 방출 장소가 움직여도 따라가지 않음 (원작 simulationSpace World) */
  world?: boolean;
}

export interface LevelData {
  version: 1;
  meta: LevelMeta;
  settings: LevelSettings;
  path: number[];
  actions: Action[];
  decorations?: Decoration[];
}

export interface Vec2 {
  x: number;
  y: number;
}
