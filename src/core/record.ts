/**
 * 기록 비교 (내 최고 기록·온라인 순위 공통): 체크포인트를 적게 쓴 기록이 위, 같으면 정확도가 높은 기록이 위.
 * 그래서 체크포인트 0회 기록이 생기기 전까지는 체크포인트를 쓴 기록이 '79.00% (31)'처럼 남고, 0회 기록이 생기면 그걸로 바뀐다.
 */
export interface RecordLike {
  acc: number;
  /** 체크포인트 사용 횟수 (없으면 0) */
  cp?: number;
}

/** 정렬용: a가 위면 음수 */
export function compareRecords(a: RecordLike, b: RecordLike): number {
  return (a.cp ?? 0) - (b.cp ?? 0) || b.acc - a.acc;
}

/** next가 prev보다 나은 기록인가 (prev 없으면 true) */
export function betterRecord(next: RecordLike, prev: RecordLike | null | undefined): boolean {
  if (!prev) return true;
  return compareRecords(next, prev) < 0;
}

/** '79.00%' 또는 '79.00% (31)' */
export function formatRecord(r: RecordLike): string {
  return `${r.acc.toFixed(2)}%${(r.cp ?? 0) > 0 ? ` (${r.cp})` : ''}`;
}
