import { describe, expect, it } from 'vitest';
import { FILTER_NAMES } from '../src/core/level';
import { advancedFilter } from '../src/levels/adofai';

const P = (o: Record<string, unknown>) => new Map(Object.entries(o));
const ALL = [
  'Color_BrightContrastSaturation', 'Color_Invert', 'Color_RGB', 'Colors_RgbClamp', 'Colors_DarkColor', 'Colors_BleachBypass', 'Colors_HSV',
  'Color_Switching', 'Colors_Adjust_ColorRGB', 'Blur_Dithering2x2', 'Blur_Regular', 'Blur_Blurry', 'Blur_Tilt_Shift', 'Blur_Tilt_Shift_Hole',
  'Blur_Bloom', 'Distortion_FishEye', 'Distortion_BigFace', 'Distortion_Flag', 'Distortion_Heat', 'Distortion_Noise', 'Distortion_Dream',
  'Distortion_Dream2', 'Distortion_Wave_Horizontal', 'Light_Water', 'Light_Water2', 'Vision_Warp2', 'Vision_AuraDistortion', 'Distortion_Twist',
  'EXTRA_Rotation', 'Distortion_Aspiration', 'FX_Mirror', 'TV_Videoflip', 'FX_Screens', 'TV_Tiles', 'Edge_Sobel', 'Drawing_Laplacian',
  'Edge_Sigmoid', 'Drawing_Lines', 'Drawing_Crosshatch', 'Drawing_CellShading', 'Drawing_NewCellShading', 'Drawing_EnhancedComics',
  'Drawing_Manga_Flash_Color', 'Gradients_FireGradient', 'Gradients_Therma', 'Gradients_NeonGradient', 'Gradients_ElectricGradient',
  'Gradients_Rainbow', 'Gradients_Hue', 'Gradients_Tech', 'Gradients_Ansi', 'TV_Posterize', 'TV_ARCADE_Fast', 'TV_Horror', 'TV_BrokenGlass',
  'FX_DigitalMatrix', 'FX_DigitalMatrixDistortion', 'Fly_Vision', 'AAA_SuperComputer', 'AAA_SuperHexagon', 'AAA_WaterDrop', 'Vision_Psycho', 'FX_Psycho',
];

describe('원작 확장 필터 (#171)', () => {
  it('모두 ORBIT 필터로 바뀌고, 이름은 FILTER_NAMES 안·세기는 0~100', () => {
    const names = new Set(FILTER_NAMES);
    for (const n of ALL) {
      const c = advancedFilter(n, P({}));
      expect(c, n).not.toBeNull();
      for (const [f, x] of c!.filters) {
        expect(names.has(f), `${n} → ${f}`).toBe(true);
        expect(x >= 0 && x <= 100 && Number.isFinite(x), `${n} ${f}=${x}`).toBe(true);
      }
    }
  });
  it('값 변환', () => {
    const bcs = new Map(advancedFilter('Color_BrightContrastSaturation', P({ brightness: 86, contrast: 147, saturation: 71 }))!.filters);
    expect(bcs.get('Brightness')).toBeCloseTo(0.86);
    expect(bcs.get('ContrastAdj')).toBeCloseTo(1.47);
    expect(bcs.get('SatAdj')).toBeCloseTo(0.71);
    // 흐림 거리 0 = 꺼짐
    expect(advancedFilter('Blur_Dithering2x2', P({ distance: 0 }))!.filters).toEqual([['Blur', 0]]);
    // 색상 180°
    expect(new Map(advancedFilter('Colors_HSV', P({ hueshift: 18000 }))!.filters).get('HueShift')).toBeCloseTo(0.5);
    // 음수 소용돌이는 방향 표시
    const tw = new Map(advancedFilter('Distortion_Twist', P({ distortion: -1 }))!.filters);
    expect(tw.get('TwistNeg')).toBe(1);
    // 그라데이션 종류
    expect(new Map(advancedFilter('Gradients_Therma', P({ fade: 20 }))!.filters).get('GradKind')).toBe(1);
    // 채널 더하기는 1 = 그대로
    expect(new Map(advancedFilter('Colors_Adjust_ColorRGB', P({ red: 12, blue: -2 }))!.filters).get('OffB')).toBeCloseTo(0.98);
  });
});
