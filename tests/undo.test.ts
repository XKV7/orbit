import { describe, expect, it } from 'vitest';
import { applyDelta, DeltaStack, makeDelta } from '../src/core/undo';

describe('되돌리기 기록 (바뀐 부분만)', () => {
  it('차이로 되살리면 원래 글자와 같다', () => {
    const pairs: [string, string][] = [
      ['abcdef', 'abXdef'],
      ['abc', 'abcabc'],
      ['', 'xyz'],
      ['aaaa', 'aa'],
      ['{"path":[0,90,180],"a":1}', '{"path":[0,90,45,180],"a":1}'],
    ];
    for (const [t, b] of pairs) {
      expect(applyDelta(b, makeDelta(t, b, 0))).toBe(t);
      expect(applyDelta(t, makeDelta(b, t, 0))).toBe(b);
    }
  });
  it('여러 번 고친 뒤 차례로 되돌리면 각 상태가 나온다 + 큰 상태도 작게 저장', () => {
    const big = 'x'.repeat(1_000_000);
    const states = [big + '0', big + '01', big + '012', 'A' + big + '012'];
    const st = new DeltaStack(300, 50_000);
    for (let i = 1; i < states.length; i++) st.push(states[i - 1], states[i], i - 1);
    let cur = states[states.length - 1];
    for (let i = states.length - 2; i >= 0; i--) {
      const r = st.pop(cur)!;
      expect(r.level).toBe(states[i]);
      expect(r.sel).toBe(i);
      cur = r.level;
    }
    expect(st.pop(cur)).toBeNull();
  });
  it('크기 한도를 넘으면 오래된 것부터 버리고, 남은 것은 그대로 되살린다', () => {
    const st = new DeltaStack(300, 100);
    const s = (n: number) => 'k'.repeat(n * 30);
    for (let i = 1; i <= 10; i++) st.push(s(i - 1), s(i), i);
    expect(st.length).toBeLessThan(10);
    const r = st.pop(s(10))!;
    expect(r.level).toBe(s(9));
  });
});
