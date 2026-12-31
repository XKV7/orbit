/**
 * 플레이 중 화면 지키기 (키보드 붙인 태블릿에서 연타하다 창이 닫히거나 넘어가던 문제):
 *  - 전체 화면 (설정에서 고른 경우만): 플레이하는 동안 유지하고 끝나면 원래대로. 전체 화면이어야 Keyboard Lock(input.ts)이 Ctrl+W·Alt+Tab 같은 키를 게임으로 돌려준다.
 *  - 탭 닫기·새로고침은 브라우저가 한 번 묻게 (beforeunload).
 *  - 뒤로 가기(키·제스처)는 게임을 떠나지 않고 일시정지로.
 */

/** 이 자리를 누른 것으로 전체 화면을 다시 켤지: 일시정지의 '계속'(primary)은 켜고, 나가기·일시정지 버튼 등은 안 켠다. */
function wantsFull(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  const btn = el?.closest?.('button, input, a, label');
  return btn ? btn.classList.contains('primary') : !el?.closest?.('.overlay');
}

/** 게임이 전체 화면을 켰는지 · 플레이가 끝난 뒤 되돌리기 예약 */
let entered = false;
let leaveTimer = 0;

export function guardPlay(opts: { fullscreen: boolean; onBack: () => void }): () => void {
  const offs: (() => void)[] = [];
  const on = (t: EventTarget, type: string, f: (e: Event) => void, capture = false) => {
    t.addEventListener(type, f, { capture });
    offs.push(() => t.removeEventListener(type, f, { capture }));
  };

  const root = document.documentElement;
  clearTimeout(leaveTimer); // 다시 하기: 나갔다 들어오는 사이에 풀지 않는다
  if (opts.fullscreen && root.requestFullscreen) {
    let busy = false;
    let fails = 0;
    const goFull = () => {
      if (busy || fails >= 4 || document.fullscreenElement) return;
      busy = true;
      root
        .requestFullscreen({ navigationUI: 'hide' })
        .then(
          () => {
            fails = 0;
            entered = true;
          },
          () => fails++,
        )
        .finally(() => (busy = false));
    };
    goFull(); // 시작 버튼을 누른 직후라 허용된다
    // 막혔거나 도중에 풀리면 다음 누름에서 다시 (터치는 뗄 때 '사용자 동작'으로 인정된다)
    on(window, 'pointerup', (e) => wantsFull(e.target) && goFull(), true);
    on(window, 'keydown', (e) => (e as KeyboardEvent).key !== 'Escape' && wantsFull(e.target) && goFull(), true);
  }

  on(window, 'beforeunload', (e) => {
    if (document.getElementById('orbit-ctx-lost')) return; // '새로고침' 안내가 떠 있으면 막지 않는다
    e.preventDefault();
    (e as BeforeUnloadEvent).returnValue = '1'; // 예전 크롬
  });

  // 뒤로 가기: 같은 주소의 기록을 하나 끼워 두고, 그게 빠지면 다시 넣고 일시정지
  const push = () => {
    try {
      if (!(history.state as { orbitPlay?: boolean } | null)?.orbitPlay) history.pushState({ orbitPlay: true }, '');
    } catch {
      /* 기록을 못 쓰는 곳 (아티팩트 등) */
    }
  };
  push();
  on(window, 'popstate', () => {
    push();
    opts.onBack();
  });

  return () => {
    for (const f of offs.splice(0)) f();
    // 우리가 켠 전체 화면이면 되돌린다 (F11 등으로 직접 켠 것은 그대로)
    leaveTimer = window.setTimeout(() => {
      if (entered && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      entered = false;
    }, 500);
  };
}
