/**
 * 에디터 되돌리기 기록 — 레벨 JSON 전체가 아니라 바뀐 부분만 저장한다.
 * 큰 맵(JSON 수 MB)을 고칠 때마다 통째로 300개까지 쌓아 태블릿 탭 메모리가 차서 플레이테스트가 실패했다
 * ('Array buffer allocation failed' / createBuffer 실패). 바로 다음 상태와 앞·뒤 같은 글자를 빼고 가운데만 둔다.
 */
export interface Delta {
  /** 기준 글자의 앞 p글자와 뒤 s글자는 같다 */
  p: number;
  s: number;
  /** 그 사이에 들어갈 글자 */
  mid: string;
  sel: number;
}

/** base에서 target을 다시 만들 수 있는 차이 */
export function makeDelta(target: string, base: string, sel: number): Delta {
  const max = Math.min(target.length, base.length);
  let p = 0;
  while (p < max && target.charCodeAt(p) === base.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && target.charCodeAt(target.length - 1 - s) === base.charCodeAt(base.length - 1 - s)) s++;
  return { p, s, mid: target.slice(p, target.length - s), sel };
}

export function applyDelta(base: string, d: Delta): string {
  return base.slice(0, d.p) + d.mid + base.slice(base.length - d.s);
}

/** 기록 크기 (글자 수) */
export function deltaSize(d: Delta): number {
  return d.mid.length + 16;
}

/**
 * 되돌리기 기록. 맨 위 항목은 '지금 상태'에서, 그 아래 항목은 바로 위 항목이 만든 상태에서 차이로 되살린다.
 * 크기 한도를 넘으면 가장 오래된 것부터 버린다 (오래된 것은 아무도 기준으로 쓰지 않는다).
 */
export class DeltaStack {
  private items: Delta[] = [];
  private size = 0;
  constructor(
    private readonly maxItems = 300,
    private readonly maxChars = 24_000_000,
  ) {}
  get length(): number {
    return this.items.length;
  }
  /** target(예전 상태)을 current(그 바로 다음 상태)에서 되살릴 수 있게 쌓는다 */
  push(target: string, current: string, sel: number): void {
    const d = makeDelta(target, current, sel);
    this.items.push(d);
    this.size += deltaSize(d);
    while (this.items.length > 1 && (this.items.length > this.maxItems || this.size > this.maxChars)) {
      this.size -= deltaSize(this.items.shift()!);
    }
  }
  /** 맨 위를 꺼내 current에서 예전 상태를 되살린다 */
  pop(current: string): { level: string; sel: number } | null {
    const d = this.items.pop();
    if (!d) return null;
    this.size -= deltaSize(d);
    return { level: applyDelta(current, d), sel: d.sel };
  }
  clear(): void {
    this.items = [];
    this.size = 0;
  }
}
