import { audio } from '../audio/engine';
import { Sfx } from '../audio/sfx';
import type { JudgeDifficulty } from '../core/judge';
import { saveSettings, settings, type GraphicsMode, type UserSettings } from '../game/settings';
import { currentProfile, describeOutput, deviceProfiles } from '../audio/device';
import { ambient } from '../render/stage';
import { CalibrateScreen } from './calibrate';
import { h, show, type Screen } from './dom';
import { speedSelect } from './speed';

/** 설정 화면. */
export class SettingsScreen implements Screen {
  constructor(private readonly back: () => Screen) {}
  private key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') void show(this.back());
  };

  enter(root: HTMLElement): void {
    ambient(true);
    const eng = audio();
    const slider = (k: 'musicVolume' | 'sfxVolume') => {
      const val = h('span', { class: 'val' }, `${Math.round(settings[k] * 100)}%`);
      const inp = h('input', {
        type: 'range',
        min: 0,
        max: 100,
        value: Math.round(settings[k] * 100),
        oninput: () => {
          settings[k] = Number(inp.value) / 100;
          val.textContent = `${inp.value}%`;
          eng.setMusicVolume(settings.musicVolume);
          eng.setSfxVolume(settings.sfxVolume);
          saveSettings();
        },
        onchange: () => {
          if (k === 'sfxVolume') new Sfx(eng).hit();
        },
      });
      return h('div', { class: 'row' }, h('div', { class: 'grow' }, inp), val);
    };
    const offset = (k: 'inputOffset' | 'visualOffset') => {
      const inp = h('input', {
        type: 'number',
        step: 1,
        min: -500,
        max: 500,
        value: settings[k],
        onchange: () => {
          settings[k] = Math.max(-500, Math.min(500, Math.round(Number(inp.value) || 0)));
          inp.value = String(settings[k]);
          saveSettings();
        },
      });
      return h('div', { class: 'row' }, h('div', { style: 'width:120px' }, inp), h('span', { class: 'dim' }, 'ms'));
    };
    const toggle = (k: keyof Pick<UserSettings, 'reduceEffects' | 'showJudgeText' | 'autoHitSound' | 'beatPulse' | 'fitWide' | 'lockAspect' | 'trackOutline' | 'showFps' | 'showStats' | 'showHitMeter'>) =>
      h('input', {
        type: 'checkbox',
        checked: settings[k],
        onchange: (e: Event) => {
          settings[k] = (e.target as HTMLInputElement).checked;
          saveSettings();
        },
      });
    const diff = h(
      'select',
      {
        onchange: () => {
          settings.difficulty = diff.value as JudgeDifficulty;
          saveSettings();
        },
      },
      h('option', { value: 'lenient' }, '느슨함 — 완벽 ±56ms'),
      h('option', { value: 'normal' }, '보통 — 완벽 ±40ms'),
      h('option', { value: 'strict' }, '엄격 — 완벽 ±28ms'),
    );
    diff.value = settings.difficulty;
    const gfx = h(
      'select',
      {
        onchange: () => {
          settings.graphics = gfx.value as GraphicsMode;
          saveSettings();
        },
      },
      h('option', { value: 'auto' }, '자동 (추천) — 60fps가 되도록 알아서 낮춤'),
      h('option', { value: 'high' }, '높음 — 늘 최고 화질 (느린 기기는 끊김)'),
      h('option', { value: 'medium' }, '보통 — 화면 해상도 조금 낮춤'),
      h('option', { value: 'low' }, '낮음 — 렉이 심할 때: 해상도 낮춤 + 빛 번짐·잡음 끔'),
    );
    gfx.value = settings.graphics;
    const range = h(
      'select',
      {
        onchange: () => {
          settings.viewRange = Number(range.value);
          saveSettings();
        },
      },
      ...[80, 90, 100, 110, 125, 140, 160, 180, 200].map((v) => h('option', { value: String(v) }, v === 100 ? '100% (기본)' : `${v}%${v > 100 ? ' — 더 넓게' : ' — 더 크게'}`)),
    );
    range.value = String([80, 90, 100, 110, 125, 140, 160, 180, 200].includes(settings.viewRange) ? settings.viewRange : 100);

    const full = h(
      'select',
      {
        onchange: () => {
          settings.playFullscreen = full.value === 'play';
          saveSettings();
          if (!settings.playFullscreen && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        },
      },
      h('option', { value: 'off' }, '안 함 (기본)'),
      h('option', { value: 'play' }, '플레이할 때만'),
    );
    full.value = settings.playFullscreen ? 'play' : 'off';

    root.append(
      h(
        'div',
        { class: 'page' },
        h(
          'div',
          { class: 'page-head' },
          h('button', { class: 'btn small', onclick: () => show(this.back()) }, '← 뒤로'),
          h('h1', null, '설정'),
        ),
        h(
          'div',
          { class: 'page-body' },
          h(
            'div',
            { class: 'form' },
            h('label', null, '음악 볼륨'),
            slider('musicVolume'),
            h('label', null, '효과음 볼륨'),
            slider('sfxVolume'),
            h('label', null, '판정 난이도'),
            diff,
            h('label', null, '플레이 속도'),
            h('label', { class: 'row' }, h('div', { style: 'width:140px' }, speedSelect()), h('span', { class: 'dim' }, '1이 아니면 기록 저장 안 함')),
            h('label', null, '전체 화면'),
            h('label', { class: 'row' }, full, h('span', { class: 'dim' }, '전체 화면에서는 키보드 단축키(Ctrl+W 등)가 게임을 끄지 않게 잠겨요. 나가기는 Esc 길게 (기기마다 따로 저장)')),
            h('label', null, '오프셋 보정'),
            h(
              'div',
              { class: 'col', style: 'gap:4px' },
              h('div', { class: 'row' }, h('button', { class: 'btn small cool', onclick: () => show(new CalibrateScreen(() => new SettingsScreen(this.back))) }, '보정 시작'), h('span', { class: 'dim' }, deviceSummary())),
              h('span', { class: 'dim', style: 'font-size:12px' }, '이어폰·스피커마다 따로 저장돼요. 기기를 처음 쓸 때 한 번만 하면 돼요.'),
            ),
            h('label', null, '입력 미세조정'),
            offset('inputOffset'),
            h('label', null, '화면 미세조정'),
            offset('visualOffset'),
            h('label', null, '자동 타격음'),
            h('label', { class: 'row' }, toggle('autoHitSound'), h('span', { class: 'dim' }, '켜면 노래 박자에 딱 맞춰 재생 (끄면 누른 순간 재생 — 휴대폰 소리 지연만큼 어긋날 수 있음). 원작 맵은 항상 켜짐')),
            h('label', null, '판정 텍스트 표시'),
            toggle('showJudgeText'),
            h('label', null, '비트 펄스'),
            toggle('beatPulse'),
            h('label', null, '원작 화면 맞춤'),
            h('label', { class: 'row' }, toggle('fitWide'), h('span', { class: 'dim' }, '원작 맵은 세로 화면에서도 원작의 가로(16:9) 화면이 다 보이게 — 끄면 크게 보이지만 양옆 장식이 잘림')),
            h('label', null, '트랙·행성 강조'),
            h('label', { class: 'row' }, toggle('trackOutline'), h('span', { class: 'dim' }, '타일 밑 그림자 테두리, 진한 행성·꼬리 — 배경이 복잡해도 잘 보이게')),
            h('label', null, '원작 화면 비율 고정'),
            h('label', { class: 'row' }, toggle('lockAspect'), h('span', { class: 'dim' }, '원작 맵은 원작 모니터 화면(16:9)과 똑같은 범위만 보이게 — 남는 곳은 검은 띠, 작아질 수 있음')),
            h('label', null, '보이는 범위'),
            h('label', { class: 'row' }, range, h('span', { class: 'dim' }, '원작의 화면 배율처럼 — 화면이 너무 확대돼 보이면 125~160%로 (기기마다 따로 저장)')),
            h('label', null, '그래픽 품질'),
            gfx,
            h('label', null, '효과 줄이기'),
            h('label', { class: 'row' }, toggle('reduceEffects'), h('span', { class: 'dim' }, '플래시·흔들림·화면 회전·잡음·글리치 끄기 (폰이 느리면 켜세요)')),
            h('label', null, '진행 정보'),
            h('label', { class: 'row' }, toggle('showStats'), h('span', { class: 'dim' }, '플레이 중 왼쪽 위에 진행도·정확도·절대 정확도·콤보·현재/남은/총 타일 수·음악 시간')),
            h('label', null, '판정 계기판'),
            h('label', { class: 'row' }, toggle('showHitMeter'), h('span', { class: 'dim' }, '화면 아래에 친 타이밍 눈금(왼쪽 = 빠름, 오른쪽 = 느림)과 판정별 개수')),
            h('label', null, '프레임 표시'),
            h('label', { class: 'row' }, toggle('showFps'), h('span', { class: 'dim' }, '플레이 중 왼쪽 아래에 초당 프레임(FPS)·계산·그리기 시간 표시 — 어느 장면이 느린지 볼 때')),
          ),
        ),
      ),
    );
    window.addEventListener('keydown', this.key);
  }

  exit(): void {
    ambient(false);
    window.removeEventListener('keydown', this.key);
  }
}

/** 지금 오디오 기기의 보정 상태 한 줄 */
function deviceSummary(): string {
  const p = currentProfile();
  const n = deviceProfiles().length;
  return p ? `지금 기기 오프셋 ${p.offset}ms (정확도 ${p.grade}) · 보정한 기기 ${n}개` : `${describeOutput()}: 아직 보정 전`;
}
