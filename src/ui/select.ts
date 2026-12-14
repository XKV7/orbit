import { done } from '../diag';
import { audio } from '../audio/engine';
import { library } from '../levels/library';
import { loadPackageAudio, PACKAGE_ACCEPT, packageFromFileList, packageFromSong, PackageError, songFromZip, SONG_OR_ZIP_ACCEPT, type LevelPackage } from '../levels/package';
import { getBest, getBestCp, getBestDiff, JUDGE_NAME, settings } from '../game/settings';
import { formatRecord } from '../core/record';
import { ambient } from '../render/stage';
import { alertBox, choiceBox, confirmBox, pguBadge, DIFFICULTY_CHOICES, fileButton, fileReadError, h, isTyping, SENSITIVITY_CHOICES, show, statusToast, toast, warnIfHuge, type Screen } from './dom';
import { PlayScreen } from './play';
import { speedSelect } from './speed';
import { openSongGenerator } from './songgen';
import { openMp3Converter } from './convert';
import { TitleScreen } from './title';
import { currentProfile, onProfile } from '../online/cloud';
import { addPermanently, fetchRemote, loadFeatured, onlineAvailable, openOnlineLevels, openRanking, removePermanently, uploadSelected } from './online';

let lastSelected: string | null = null;
let lastAuto = false;
let lastNoFail = false;
/** 기록 모드 (체크포인트 안 씀) — 기기에 기억 */
let lastRecord = (() => {
  try {
    return localStorage.getItem('orbit.recordMode') === '1';
  } catch {
    return false;
  }
})();

/** 레벨 선택: 카드 목록 + 미리듣기. */
export class SelectScreen implements Screen {
  private sel: LevelPackage | null = null;
  private cards!: HTMLElement;
  private previewToken = 0;
  private keyHandler = (e: KeyboardEvent) => {
    if (isTyping(e.target)) return;
    if (e.key === 'Escape') void show(new TitleScreen());
    else if (e.key === 'Enter' && this.sel) this.play();
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      const items = library.items;
      if (!items.length) return;
      const i = this.sel ? items.indexOf(this.sel) : -1;
      const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
      this.select(items[(i + d + items.length) % items.length]);
      e.preventDefault();
    }
  };
  private autoBox!: HTMLInputElement;
  private noFailBox!: HTMLInputElement;
  private recordBox!: HTMLInputElement;
  /** 영구 목록 추가·빼기 버튼 (고른 레벨에 따라 글자가 바뀐다) */
  private permBtn: HTMLButtonElement | null = null;
  /** 영구 목록 레벨의 음원·그림을 받는 중 */
  private fetching = new Set<string>();

  enter(root: HTMLElement): void {
    ambient(true);
    const pickFiles = fileButton('레벨 불러오기 (zip / json / adofai)', { accept: PACKAGE_ACCEPT, multiple: true, cls: 'small' }, (f) => this.load(f));
    const pickDir = fileButton('폴더 불러오기', { directory: true, cls: 'small' }, (f) => this.load(f));
    const pickSong = fileButton('음원으로 레벨 만들기', { accept: SONG_OR_ZIP_ACCEPT, cls: 'small primary' }, (f) => void this.fromSong(f[0]));
    this.cards = h('div', { class: 'cards' });
    this.autoBox = h('input', { type: 'checkbox', checked: lastAuto, onchange: () => (lastAuto = this.autoBox.checked) });
    this.noFailBox = h('input', { type: 'checkbox', checked: lastNoFail, onchange: () => (lastNoFail = this.noFailBox.checked) });
    this.recordBox = h('input', {
      type: 'checkbox',
      checked: lastRecord,
      onchange: () => {
        lastRecord = this.recordBox.checked;
        try {
          localStorage.setItem('orbit.recordMode', lastRecord ? '1' : '0');
        } catch {
          /* 기억 못 해도 이번엔 적용 */
        }
      },
    });
    root.append(
      h(
        'div',
        { class: 'page' },
        h(
          'div',
          { class: 'page-head' },
          h('button', { class: 'btn small', onclick: () => show(new TitleScreen()) }, '← 뒤로'),
          h('h1', null, '레벨 선택'),
          pickSong,
          h('button', { class: 'btn small cool', onclick: () => void this.generateSong() }, '음악 자동 생성'),
          h(
            'button',
            {
              class: 'btn small',
              onclick: async () => {
                const f = await openMp3Converter();
                if (f) void this.fromSong(f);
              },
            },
            '동영상 → mp3',
          ),
          pickFiles,
          pickDir,
          onlineAvailable() ? h('button', { class: 'btn small cool', onclick: () => void openOnlineLevels((pkg) => this.addAndSelect(pkg)) }, '온라인 레벨') : null,
        ),
        h('div', { class: 'page-body' }, this.cards),
        h(
          'div',
          { class: 'select-bar' },
          h('label', { class: 'row' }, this.autoBox, '자동 플레이'),
          h('label', { class: 'row', title: '놓치거나 과부하가 와도 실패하지 않고 끝까지 — 결과에 판정별 횟수가 나와요 (기록은 안 남아요)' }, this.noFailBox, '무적 모드'),
          h('label', { class: 'row', title: '체크포인트를 쓰지 않아요 — 실패하면 처음부터. 온라인 순위는 체크포인트를 안 쓴 기록만 올라가요' }, this.recordBox, '기록 모드'),
          h('label', { class: 'row' }, '속도', h('div', { style: 'width:120px' }, speedSelect())),
          h('span', { class: 'grow dim' }, 'Enter로 시작 · 방향키로 선택'),
          onlineAvailable() ? h('button', { class: 'btn small', onclick: () => this.sel && void openRanking(this.sel) }, '순위') : null,
          onlineAvailable() ? h('button', { class: 'btn small', onclick: () => this.sel && void uploadSelected(this.sel) }, '올리기') : null,
          onlineAvailable()
            ? (this.permBtn = h('button', { class: 'btn small', title: "비밀번호 + 이름이 '-MAFD'로 끝나는 계정만 — 사이트에 들어오는 모든 사람의 레벨 목록에 계속 보여요", onclick: () => void this.togglePermanent() }, '영구 추가') as HTMLButtonElement)
            : null,
          h('button', { class: 'btn small', title: '고른 레벨을 레벨 에디터로 열어 고쳐요 (복사본 — 목록의 원본은 그대로)', onclick: () => void this.openEditor() }, '에디터로 열기'),
          h('button', { class: 'btn primary', onclick: () => this.play() }, '플레이'),
        ),
      ),
    );
    this.render();
    const init = (lastSelected && library.get(lastSelected)) || library.items[0];
    if (init) this.select(init);
    window.addEventListener('keydown', this.keyHandler);
    // 모든 사람의 영구 목록 (온라인 — 로그인한 사람만 읽을 수 있어 로그인하면 다시 받는다)
    const pull = () =>
      void loadFeatured().then((list) => {
        let added = false;
        for (const p of list) {
          if (library.get(p.id)) continue;
          library.add(p);
          added = true;
        }
        if (added && this.cards.isConnected) this.render();
      });
    pull();
    if (onlineAvailable()) {
      let was = !!currentProfile();
      this.offProfile = onProfile((p) => {
        if (p && !was) pull();
        was = !!p;
        if (this.cards?.isConnected) this.render();
      });
    }
  }
  private offProfile: (() => void) | null = null;

  /** 고른 레벨을 에디터로 (복사본). 에디터에 고치던 레벨이 있으면 묻는다. */
  private async openEditor(): Promise<void> {
    const p = this.sel;
    if (!p) return;
    const full = p.remote ? await this.download(p) : p;
    if (!full) return;
    const { editorHasWork, openInEditor } = await import('../editor/editor');
    if (editorHasWork() && !(await confirmBox('에디터로 열기', `에디터에서 고치던 레벨 대신 '${full.level.meta.title}'을(를) 엽니다. 고치던 레벨이 필요하면 먼저 에디터에서 저장(.orbit.json·zip)해 두세요.`, '열기'))) return;
    openInEditor(full);
  }

  /** 고른 레벨을 영구 목록에 넣거나 뺀다 ('-MAFD' 계정). */
  private async togglePermanent(): Promise<void> {
    const p = this.sel;
    if (!p) return;
    if (p.featured) {
      if (!(await removePermanently(p))) return;
      const out: LevelPackage = { ...p, featured: undefined };
      library.replace(p.id, out);
      this.sel = null;
      this.select(out);
      return;
    }
    const full = p.remote ? await this.download(p) : p;
    if (!full) return;
    const done = await addPermanently(full);
    if (!done) return;
    library.replace(p.id, done);
    this.sel = null;
    this.select(done);
  }

  /** 영구 목록 레벨의 음원·그림을 받아 목록의 것과 바꾼다. */
  private async download(p: LevelPackage): Promise<LevelPackage | null> {
    if (this.fetching.has(p.id)) return null;
    this.fetching.add(p.id);
    toast(`'${p.level.meta.title}' 받는 중…`, 2500);
    try {
      const full = await fetchRemote(p);
      library.replace(p.id, full);
      if (full.warnings.length) toast(full.warnings.join(' '), 4000);
      return full;
    } catch (e) {
      await alertBox('레벨을 받을 수 없습니다', [(e as Error).message]);
      return null;
    } finally {
      this.fetching.delete(p.id);
    }
  }

  private render(): void {
    this.cards.innerHTML = '';
    if (onlineAvailable() && !currentProfile())
      this.cards.append(h('div', { class: 'dim', style: 'padding:4px 8px;grid-column:1/-1' }, '로그인하면 모든 사람의 영구 목록 레벨이 보여요 (타이틀 화면의 로그인).'));
    if (!library.items.length)
      this.cards.append(h('div', { class: 'dim', style: 'padding:24px' }, '아직 레벨이 없어요 — 위의 버튼으로 레벨을 불러오거나, 레벨 에디터에서 만들어 "영구 추가"로 목록에 올려 주세요.'));
    for (const p of library.items) {
      const m = p.level.meta;
      const best = getBest(p.id);
      const card = h(
        'div',
        { class: 'card' + (p === this.sel ? ' sel' : ''), onclick: () => this.select(p), ondblclick: () => this.play() },
        h(
          'h3',
          null,
          m.title,
          p.builtin
            ? h('span', { class: 'tag' }, p.id.startsWith('bundled-') ? '포함됨' : '데모')
            : p.featured
              ? h('span', { class: 'tag' }, '고정')
              : p.id.startsWith('cloud-')
                ? h('span', { class: 'tag' }, '온라인')
                : null,
        ),
        h('div', { class: 'meta' }, `${m.artist}${m.author ? ' · 제작 ' + m.author : ''}`),
        h('div', { class: 'meta' }, `${p.level.settings.bpm} BPM · ${p.level.path.length + 1} 타일`),
        h('div', { class: 'stars' }, pguBadge(m.pgu)),
        h('div', { class: 'best' }, best === null ? '기록 없음' : `최고 정확도 ${formatRecord({ acc: best, cp: getBestCp(p.id) })}${getBestDiff(p.id) ? ` · ${JUDGE_NAME[getBestDiff(p.id)!]}` : ''}`),
      );
      this.cards.append(card);
    }
  }

  private select(p: LevelPackage): void {
    if (this.sel === p) return;
    this.sel = p;
    lastSelected = p.id;
    if (this.permBtn) this.permBtn.textContent = p.featured ? '영구 목록에서 빼기' : '영구 추가';
    this.render();
    // 영구 목록 레벨은 고를 때 음원·그림을 받는다
    if (p.remote) {
      void this.download(p).then((full) => {
        if (full && this.sel === p && this.cards.isConnected) {
          this.sel = null;
          this.select(full);
        }
      });
      return;
    }
    void this.preview(p);
  }

  /** previewStart부터 페이드 인 미리듣기. */
  private async preview(p: LevelPackage): Promise<void> {
    const token = ++this.previewToken;
    const eng = audio();
    await eng.resume();
    const buf = await loadPackageAudio(p);
    if (token !== this.previewToken) return;
    const g = eng.musicGain.gain;
    const t = eng.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(settings.musicVolume, t + 1.2);
    const start = Math.min(p.level.meta.previewStart, Math.max(0, buf.duration - 2));
    eng.play(buf, start, p.level.settings.pitch, p.level.settings.volume, 0.05);
  }

  private async load(files: FileList | File[]): Promise<void> {
    const st = statusToast('파일 여는 중…');
    try {
      const pkg = await packageFromFileList(files, (m) => st.set(m));
      st.close();
      done('read', 'unzip', 'convert');
      library.add(pkg);
      this.sel = null;
      this.select(pkg);
      if (pkg.warnings.length) await alertBox('불러오기 경고', pkg.warnings);
    } catch (e) {
      st.close();
      done('read', 'unzip', 'convert');
      const lines = e instanceof PackageError ? e.details : fileReadError(e);
      await alertBox('레벨을 불러올 수 없습니다', lines);
    }
  }

  private addAndSelect(pkg: LevelPackage): void {
    library.add(pkg);
    this.sel = null;
    this.select(pkg);
  }

  /** 곡을 작곡해 레벨과 함께 목록에 추가하고 선택. */
  private async generateSong(): Promise<void> {
    const pkg = await openSongGenerator();
    if (!pkg) return;
    library.add(pkg);
    this.sel = null;
    this.select(pkg);
  }

  /** 음원 → 자동 생성 레벨을 목록에 추가하고 선택. */
  private async fromSong(file: File | undefined): Promise<void> {
    if (!file) return;
    warnIfHuge(file);
    // mp3를 감싼 zip이면 꺼내고, 레벨이 든 zip이면 레벨로 불러온다
    try {
      if (file.name.toLowerCase().endsWith('.zip')) {
        const inner = await songFromZip(file);
        if (!inner) {
          await this.load([file]);
          return;
        }
        file = inner;
      }
    } catch (e) {
      await alertBox('파일을 열 수 없습니다', e instanceof PackageError ? e.details : [(e as Error).message]);
      return;
    }
    const d = await choiceBox('음원으로 레벨 만들기', `${file.name}의 리듬을 분석해 타일을 자동으로 만듭니다. (동영상이면 소리만 씁니다) 난이도를 고르세요.`, DIFFICULTY_CHOICES);
    if (!d) return;
    let sens: number | undefined;
    if (d === 'full') {
      const s = await choiceBox('원곡 그대로 — 민감도', '곡에서 들리는 소리를 하나하나 타일로 만듭니다. 얼마나 작은 소리까지 잡을까요?', SENSITIVITY_CHOICES);
      if (!s) return;
      sens = Number(s);
    }
    const fx = await choiceBox('연출', '곡의 인트로·빌드업·드랍을 찾아 원작 맵처럼 카메라·번쩍임·트랙 색을 자동으로 넣을까요?', [
      { value: 'on', label: '연출 넣기', hint: '카메라 펄스·구간마다 번쩍임·드랍은 네온 트랙' },
      { value: 'off', label: '타일만', hint: '연출 없이 길만' },
    ]);
    if (!fx) return;
    toast(d === 'full' ? '소리를 하나하나 분석하는 중… (긴 곡은 몇 초 걸려요)' : '곡을 분석하는 중…', 2500);
    await new Promise((r) => setTimeout(r, 30));
    try {
      const { pkg, summary } = await packageFromSong(file, d, sens, fx === 'on');
      library.add(pkg);
      this.sel = null;
      this.select(pkg);
      toast(`만들었습니다: ${summary} — Enter로 플레이`, 4000);
    } catch (e) {
      await alertBox('레벨을 만들 수 없습니다', e instanceof PackageError ? e.details : [(e as Error).message]);
    }
  }

  private play(): void {
    if (!this.sel) return;
    const p = this.sel;
    if (p.remote) {
      toast('레벨을 받는 중이에요 — 잠시 뒤 다시 눌러 주세요', 2500);
      return;
    }
    void show(new PlayScreen(p, { autoplay: this.autoBox.checked, noFail: this.noFailBox.checked, recordMode: this.recordBox.checked, back: () => new SelectScreen() }));
  }

  exit(): void {
    ambient(false);
    this.previewToken++;
    window.removeEventListener('keydown', this.keyHandler);
    this.offProfile?.();
    this.offProfile = null;
    const eng = audio();
    eng.stop();
    const g = eng.musicGain.gain;
    g.cancelScheduledValues(eng.ctx.currentTime);
    g.setValueAtTime(settings.musicVolume, eng.ctx.currentTime);
  }
}
