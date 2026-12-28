// 기기 그래픽 성능 관련 기억 (localStorage)
/** 그래픽 메모리가 바닥나 화면이 꺼진 적이 사흘 안에 있는지 (오래된 기록·예전 형식 '1'은 무시 — 한 번 꺼졌다고 계속 흐리게 보이지 않게) */
export function lowGpuRecently(): boolean {
  try {
    const v = Number(localStorage.getItem('orbit.lowgpu'));
    return v > 1e12 && Date.now() - v < 3 * 24 * 3600 * 1000;
  } catch {
    return false;
  }
}

export function markLowGpu(): void {
  try {
    localStorage.setItem('orbit.lowgpu', String(Date.now()));
  } catch {
    /* 무시 */
  }
}

// ── 레벨마다 이 기기에서 끊기지 않던 화질 단계 (다음에 칠 때 처음부터 그 단계로 — 매번 처음 몇 초씩 끊기지 않게) ──
const PERF_KEY = 'orbit.perf.v1';
interface PerfMem {
  /** 화질 단계 */
  q: number;
  /** 고주사율 화면을 절반으로 그렸는지 */
  half: boolean;
  at: number;
}
function perfAll(): Record<string, PerfMem> {
  try {
    const v = JSON.parse(localStorage.getItem(PERF_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, PerfMem>) : {};
  } catch {
    return {};
  }
}
/** 이 레벨의 지난 화질 (두 주 안). 처음 보는 레벨이면 null */
export function loadPerf(id: string): PerfMem | null {
  const m = perfAll()[id];
  return m && Number.isFinite(m.q) && Date.now() - m.at < 14 * 24 * 3600 * 1000 ? m : null;
}
export function savePerf(id: string, q: number, half: boolean): void {
  try {
    const all = perfAll();
    all[id] = { q, half, at: Date.now() };
    const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 80);
    localStorage.setItem(PERF_KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    /* 저장 못 하면 다음에 다시 잰다 */
  }
}
