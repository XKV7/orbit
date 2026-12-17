// 같은 곡(TUF songId) 다른 난이도 사람 맵끼리 비교 → tuf2/songcmp.json
// ① 쉬운 채보 타일이 어려운 채보에 얼마나 들어 있나(부분집합인가) ② 올라갈 때 더해지는 타일은 박 어디에 있나 ③ 곡 안에서 PGU에 따른 초당 타일
import { it } from 'vitest';
import * as fs from 'node:fs';
import * as zlib from 'node:zlib';
import { compileChart } from '../../src/core/chart';
import { pguFromLabel } from '../../src/core/pgu';
import { convertAdofai } from '../../src/levels/adofai';
const D = (process.env.ORBIT_DATA ?? '/tmp/orbit-data') + '/tuf2';

function times(id: number): number[] | null {
  try {
    const lv = convertAdofai(zlib.gunzipSync(fs.readFileSync(`${D}/lv/${id}.adofai.gz`)).toString('utf8')).level;
    const T = compileChart(lv).times.slice(1);
    return T.filter((t, i) => i === 0 || t - T[i - 1] > 1e-4);
  } catch { return null; }
}
function matchIdx(a: number[], b: number[], shift: number, tol = 0.03): boolean[] {
  const hit = new Array(a.length).fill(false);
  let j = 0;
  for (let i = 0; i < a.length; i++) {
    const t = a[i] + shift;
    while (j < b.length && b[j] < t - tol) j++;
    if (j < b.length && Math.abs(b[j] - t) <= tol) { hit[i] = true; j++; }
  }
  return hit;
}
const cnt = (h: boolean[]) => h.reduce((s, x) => s + (x ? 1 : 0), 0);

it('songcmp', () => {
  const levels = JSON.parse(fs.readFileSync(D + '/levels.json', 'utf8')).filter((l: any) => !l.del && !l.hidden && l.songId != null && fs.existsSync(`${D}/lv/${l.id}.adofai.gz`));
  const g: Record<number, any[]> = {};
  for (const l of levels) (g[l.songId] ??= []).push(l);
  const pairs: any[] = [];
  const within: any[] = [];
  let k = 0;
  for (const v of Object.values(g)) {
    if (new Set(v.map((l) => l.pgu)).size < 2) continue;
    const T = new Map<number, number[]>();
    for (const l of v) { const t = times(l.id); if (t && t.length > 30) T.set(l.id, t); }
    const ok = v.filter((l) => T.has(l.id));
    // 곡 안에서 PGU와 초당 타일 (같은 판(길이 3% 안)끼리)
    for (const l of ok) { const t = T.get(l.id)!; within.push({ songId: l.songId, id: l.id, pgu: pguFromLabel(l.pgu), tps: t.length / (t[t.length - 1] - t[0]), len: t[t.length - 1] - t[0], bpm: l.bpm }); }
    for (const a of ok) for (const b of ok) {
      const pa = pguFromLabel(a.pgu), pb = pguFromLabel(b.pgu);
      if (!(pb > pa)) continue;
      const A = T.get(a.id)!, B = T.get(b.id)!;
      const la = A[A.length - 1] - A[0], lb = B[B.length - 1] - B[0];
      if (Math.abs(la - lb) > Math.max(la, lb) * 0.15) continue; // 다른 판(짧은 버전 등)
      // 음원 판이 다를 수 있어 ±1초 밀림 찾기
      let best = -1, bs = 0;
      for (let s = -1; s <= 1.0001; s += 0.005) { const c = cnt(matchIdx(A, B, s)); if (c > best) { best = c; bs = s; } }
      if (best / A.length < 0.3) continue; // 박이 안 맞는 다른 음원
      // 더해진 타일(B에만 있는 것)의 박 자리: 곡 BPM 격자, 쉬운 쪽 타일을 박으로 보고 위상을 맞춤
      const beat = 60 / (b.bpm || 120);
      const hitB = matchIdx(B, A.map((t) => t + bs), 0);
      const hB = matchIdx(B.map((t) => t - bs), A, 0);
      void hitB;
      const shared = B.filter((_, i) => hB[i]);
      // 위상: 공유 타일들의 (t / beat) 소수부 원형 평균
      let sx = 0, sy = 0;
      for (const t of shared) { const ph = (t / beat) * 2 * Math.PI; sx += Math.cos(ph); sy += Math.sin(ph); }
      const ph0 = Math.atan2(sy, sx) / (2 * Math.PI);
      const cls = (t: number) => { const r = t / beat - ph0; const f = r - Math.floor(r); const near = (x: number) => Math.min(Math.abs(f - x), Math.abs(f - x - 1), Math.abs(f - x + 1)) < 0.05; return near(0) ? 'on' : near(0.5) ? 'half' : near(0.25) || near(0.75) ? '16th' : near(1 / 3) || near(2 / 3) ? 'trip' : 'other'; };
      const add: Record<string, number> = {}, kept: Record<string, number> = {};
      B.forEach((t, i) => { const c = cls(t); if (hB[i]) kept[c] = (kept[c] ?? 0) + 1; else add[c] = (add[c] ?? 0) + 1; });
      pairs.push({ songId: a.songId, a: a.id, b: b.id, pa, pb, tpsA: A.length / la, tpsB: B.length / lb, cover: best / A.length, shift: Math.round(bs * 1000), add, kept, nA: A.length, nB: B.length });
    }
    if (++k % 50 === 0) console.log('songs', k);
  }
  fs.writeFileSync(D + '/songcmp.json', JSON.stringify({ pairs, within }));
});
