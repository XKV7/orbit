/** 입력 이벤트: event.timeStamp(performance.now 기준)를 그대로 보관해 프레임 대기 지연을 없앤다. */
export interface InputEvent {
  kind: 'down' | 'up';
  ts: number;
  /** 키/포인터 식별자. */
  id: string;
}

const INTERACTIVE = 'button, input, select, textarea, a, label, .ui-interactive';

/** 아무 키(Esc 제외) / 터치 입력 수집. */
export class InputCollector {
  private queue: InputEvent[] = [];
  private held = new Set<string>();
  private readonly offs: (() => void)[] = [];
  onEscape: (() => void) | null = null;
  onAny: (() => void) | null = null;

  constructor(private readonly opts: { pointerTarget?: HTMLElement } = {}) {}

  attach(): void {
    const kd = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.onEscape?.();
        return;
      }
      if (isTyping(e.target)) return;
      if (e.repeat) {
        e.preventDefault();
        return;
      }
      // 게임 중에는 Esc 말고 모든 키의 브라우저 동작(스크롤·새로고침·확대·찾기·F키·Alt 메뉴 등)을 막는다 —
      // 키보드를 막 치다 엉뚱한 기능이 눌리지 않게. (Ctrl+W·Alt+Tab·윈도우 키처럼 브라우저·OS가 먼저 가져가는 것은
      // 전체 화면에서만 Keyboard Lock으로 막힌다)
      e.preventDefault();
      if (this.held.has(e.code)) return;
      this.held.add(e.code);
      this.queue.push({ kind: 'down', ts: e.timeStamp, id: e.code });
      this.onAny?.();
    };
    const ku = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && !isTyping(e.target)) e.preventDefault(); // Alt 떼기 = 메뉴 막대 등
      if (!this.held.delete(e.code)) return;
      this.queue.push({ kind: 'up', ts: e.timeStamp, id: e.code });
    };
    const pd = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest(INTERACTIVE)) return;
      if (this.opts.pointerTarget && t && !this.opts.pointerTarget.contains(t) && !t.closest('#ui')) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const id = 'p' + e.pointerId;
      this.held.add(id);
      this.queue.push({ kind: 'down', ts: e.timeStamp, id });
      this.onAny?.();
    };
    const pu = (e: PointerEvent) => {
      const id = 'p' + e.pointerId;
      if (!this.held.delete(id)) return;
      this.queue.push({ kind: 'up', ts: e.timeStamp, id });
    };
    const blur = () => {
      const now = performance.now();
      for (const id of this.held) this.queue.push({ kind: 'up', ts: now, id });
      this.held.clear();
    };
    // 오른쪽 클릭 메뉴·Ctrl+휠 확대도 게임 중엔 막음
    const cm = (e: Event) => e.preventDefault();
    const wh = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    window.addEventListener('keydown', kd, { capture: true });
    window.addEventListener('keyup', ku, { capture: true });
    window.addEventListener('contextmenu', cm);
    window.addEventListener('wheel', wh, { passive: false });
    lockKeys(true);
    const fs = () => lockKeys(true);
    document.addEventListener('fullscreenchange', fs);
    window.addEventListener('pointerdown', pd);
    window.addEventListener('pointerup', pu);
    window.addEventListener('pointercancel', pu);
    window.addEventListener('blur', blur);
    this.offs.push(
      () => window.removeEventListener('keydown', kd, { capture: true }),
      () => window.removeEventListener('keyup', ku, { capture: true }),
      () => window.removeEventListener('contextmenu', cm),
      () => window.removeEventListener('wheel', wh),
      () => document.removeEventListener('fullscreenchange', fs),
      () => lockKeys(false),
      () => window.removeEventListener('pointerdown', pd),
      () => window.removeEventListener('pointerup', pu),
      () => window.removeEventListener('pointercancel', pu),
      () => window.removeEventListener('blur', blur),
    );
  }

  detach(): void {
    for (const f of this.offs.splice(0)) f();
    this.queue = [];
    this.held.clear();
  }

  /** 대기 중인 입력을 시간순으로 꺼낸다. */
  drain(): InputEvent[] {
    const q = this.queue;
    this.queue = [];
    return q.sort((a, b) => a.ts - b.ts);
  }

  get anyHeld(): boolean {
    return this.held.size > 0;
  }

  clear(): void {
    this.queue = [];
  }
}

/**
 * 전체 화면일 때 Keyboard Lock(크롬 계열)으로 Ctrl+W·Alt+Tab·윈도우 키 같은 시스템 단축키도 게임 입력으로 받는다.
 * Esc는 페이지로 오고(일시정지), 전체 화면 나가기는 Esc를 길게 누르기. 지원하지 않으면 아무것도 안 함.
 */
function lockKeys(on: boolean): void {
  const kb = (navigator as Navigator & { keyboard?: { lock?: () => Promise<void>; unlock?: () => void } }).keyboard;
  try {
    if (on && document.fullscreenElement) void kb?.lock?.()?.catch(() => {});
    else kb?.unlock?.();
  } catch {
    /* 지원 안 함 */
  }
}

const NON_TEXT = new Set(['checkbox', 'radio', 'button', 'range', 'color', 'file', 'submit', 'reset']);
/** 텍스트 입력 중인지 (단축키 무시 판단). */
export function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return true;
  return el.tagName === 'INPUT' && !NON_TEXT.has((el as HTMLInputElement).type);
}
