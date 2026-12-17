// TUF 사람 맵과 같은 곡·같은 PGU로 자동 채보를 만들어 비교 — $ORBIT_DATA/tuf2/runs.json + pcm/<songId>.s16
// SHARD=i/n 로 나눠 돌림 → tuf2/auto.<i>.jsonl (이어서 돌리면 한 것은 건너뜀)
import { it } from 'vitest';
import * as fs from 'node:fs';
import * as zlib from 'node:zlib';
import { autoChart } from '../../src/core/autochart';
import { compileChart } from '../../src/core/chart';
import { pguFromLabel } from '../../src/core/pgu';
import { convertAdofai } from '../../src/levels/adofai';
import { hMetrics } from './hmetrics';
const D = (process.env.ORBIT_DATA ?? '/tmp/orbit-data') + '/tuf2';
const [si, sn] = (process.env.SHARD ?? '0/1').split('/').map(Number);

function match(a: number[], b: number[], tol = 0.03, shift = 0): number {
  let j = 0, m = 0;
  for (const t0 of a) {
    const t = t0 + shift;
    while (j < b.length && b[j] < t - tol) j++;
    if (j < b.length && Math.abs(b[j] - t) <= tol) { m++; j++; }
  }
  return m;
}

it('autocmp', () => {
  const runs = JSON.parse(fs.readFileSync(D + '/runs.json', 'utf8'));
  const out = `${D}/auto.${si}.jsonl`;
  const done = new Set<string>();
  for (const fn of fs.readdirSync(D).filter((n) => /^auto\.\d+\.jsonl$/.test(n)))
    for (const l of fs.readFileSync(`${D}/${fn}`, 'utf8').split('\n')) if (l) { const r = JSON.parse(l); done.add(r.songId + ':' + r.pgu); }
  runs.forEach((r: any, k: number) => {
    if (k % sn !== si) return;
    const f = `${D}/pcm/${r.songId}.s16`;
    if (!fs.existsSync(f)) return;
    const b = fs.readFileSync(f);
    const s16 = new Int16Array(b.buffer, b.byteOffset, b.byteLength >> 1);
    const x = new Float32Array(s16.length);
    for (let i = 0; i < s16.length; i++) x[i] = s16[i] / 32768;
    const audioDur = x.length / 22050;
    // 사람 맵 타일 시각
    const human = new Map<number, number[]>();
    for (const m of r.maps) {
      try {
        const lv = convertAdofai(zlib.gunzipSync(fs.readFileSync(`${D}/lv/${m.id}.adofai.gz`)).toString('utf8')).level;
        const ch = compileChart(lv);
        human.set(m.id, ch.times.slice(1).filter((t, i, a) => i === 0 || t - a[i - 1] > 1e-4));
      } catch { /* 못 읽는 맵 */ }
    }
    for (const pgu of [...new Set(r.maps.map((m: any) => m.pgu))] as string[]) {
      if (done.has(r.songId + ':' + pgu)) continue;
      const g = pguFromLabel(pgu);
      const t0 = performance.now();
      let rec: any = { songId: r.songId, pgu, audioDur };
      try {
        const res = autoChart(x, 22050, { pgu: g, title: 't', songFile: 'a.ogg' });
        if (!res) throw new Error('null');
        const m = hMetrics(res.level, r.songBpm);
        const A = compileChart(res.level).times.slice(1).filter((t, i, a) => i === 0 || t - a[i - 1] > 1e-4);
        const cmp: any[] = [];
        for (const hm of r.maps.filter((q: any) => q.pgu === pgu)) {
          const H = human.get(hm.id);
          if (!H || !H.length) continue;
          // 사람 음원이 다른 판(앞을 자른 것 등)일 수 있어 ±1초 안 전체 밀림을 찾음
          // 같은 최대 개수가 ±30ms 넓이로 이어지므로(허용 오차) 그 구간의 가운데를 밀림으로 — 첫 최대를 고르면 −30ms로 치우쳤다
          let best = 0, bs = 0;
          const cs: number[] = [];
          for (let s = -1; s <= 1.0001; s += 0.005) cs.push(match(A, H, 0.03, s));
          best = Math.max(...cs);
          const at = cs.map((c, i) => (c === best ? i : -1)).filter((i) => i >= 0);
          let run0 = at[0], runBest = [at[0], at[0]];
          for (let q = 1; q <= at.length; q++) {
            if (q < at.length && at[q] === at[q - 1] + 1) continue;
            if (at[q - 1] - run0 > runBest[1] - runBest[0]) runBest = [run0, at[q - 1]];
            if (q < at.length) run0 = at[q];
          }
          bs = -1 + ((runBest[0] + runBest[1]) / 2) * 0.005;
          const m0 = match(A, H);
          cmp.push({ id: hm.id, hTiles: H.length, hEnd: H[H.length - 1], prec: m0 / A.length, rec: m0 / H.length, shift: Math.round(bs * 1000), precS: best / A.length, recS: best / H.length });
        }
        rec = { ...rec, ms: Math.round(performance.now() - t0), bpm: res.bpm, m, cmp };
      } catch (e) {
        rec.err = String(e).slice(0, 120);
      }
      fs.appendFileSync(out, JSON.stringify(rec) + '\n');
    }
  });
});
