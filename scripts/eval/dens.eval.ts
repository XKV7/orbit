import { it } from 'vitest';
import * as fs from 'node:fs';
import { compileChart } from '../../src/core/chart';
import { autoChart, countOverlaps, overlapsBesidesMultiHits as overlapsAllowingPseudos, setPatternMode } from '../../src/core/autochart';
import { setLaneTune } from '../../src/core/laneplan';
import { chartMetrics } from './metrics';
import { setFillMin, setStreamBeats, setRankPow } from '../../src/core/notepick';
const D = process.env.ORBIT_DATA ?? '/tmp/orbit-data';
const S = D + '/hm';
it('dens', () => {
  if (process.env.LT2) { const [l, b, nr] = process.env.LT2.split(',').map(Number); setLaneTune({ look: l, back: b, near: nr, ...(process.env.REST ? { rest: +process.env.REST } : {}) }); }
  if (process.env.PMODE) setPatternMode(process.env.PMODE as never);
  if (process.env.FILLMIN) setFillMin(Number(process.env.FILLMIN)); if (process.env.STREAMB) setStreamBeats(Number(process.env.STREAMB)); if (process.env.RANKPOW) setRankPow(Number(process.env.RANKPOW));
  const songs = (process.env.SONGS ?? Array.from({ length: 26 }, (_, i) => 'm' + (i + 1)).join(',')).split(',');
  const pgus = (process.env.PGUS ?? '1,5,10,15,20,25,30,35,40,45,50,55,60').split(',').map(Number);
  const out: string[] = [];
  const acc: Record<number, { tps: number[]; ov: number; sp: number; tw: number; ms: number; tiles: number; ang: Record<string, number>; mets: any[] }> = {};
  for (const n of songs) {
    const buf = fs.readFileSync(`${S}/pcm/${n}.f32`);
    const pcm = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    const row: string[] = [n];
    for (const g of pgus) {
      const t0 = Date.now();
      const r = autoChart(pcm, 22050, { pgu: g, effects: false })!;
      const ms = Date.now() - t0;
      const T = compileChart(r.level).times.slice(1);
      const tps = T.length / (T[T.length - 1] - T[0]);
      const mids = r.level.actions.filter((a) => a.type === 'Midspin').map((a) => a.floor);
      const chT = compileChart(r.level).tiles as any[];
      const pss = chT.map((q, i) => (q.theta > 1 && q.theta < 31 ? i : -1)).filter((i) => i >= 0);
      const ov = overlapsAllowingPseudos(r.level.path, [...mids, ...pss]); void countOverlaps;
      const a = (acc[g] ??= { tps: [], ov: 0, sp: 0, tw: 0, ms: 0, tiles: 0, ang: {}, mets: [] });
      a.mets.push(chartMetrics(r.level));
      a.tps.push(tps); a.ov += ov; a.ms += ms; a.tiles += T.length;
      a.sp += r.level.actions.filter((x) => x.type === 'SetSpeed').length;
      a.tw += r.level.actions.filter((x) => x.type === 'Twirl').length;
      const p = r.level.path;
      for (let i = 1; i < p.length; i++) { if (p[i] === 999 || p[i - 1] === 999) continue; const d = Math.abs(Math.round((((p[i] - p[i - 1]) % 360) + 540) % 360 - 180)); const k = String(180 - d); a.ang[k] = (a.ang[k] ?? 0) + 1; }
      row.push(`${g}:${tps.toFixed(1)}/ov${ov}`);
    }
    out.push(row.join(' '));
    fs.writeFileSync(S + `/dens_${process.env.TAG ?? 'x'}.txt`, out.join('\n'));
  }
  for (const g of pgus) {
    const a = acc[g]; const s = [...a.tps].sort((x, y) => x - y);
    const angs = Object.entries(a.ang).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, v]) => `${k}°:${(v / a.tiles * 100).toFixed(0)}%`).join(' ');
    const med = (k: string) => { const v = a.mets.map((m: any) => m[k]).sort((x: number, y: number) => x - y); return v[v.length >> 1]; };
    const mx = (k: string) => Math.max(...a.mets.map((m: any) => m[k]));
    out.push(`   PGU ${g} shape: topGap med ${(med('topGap') * 100).toFixed(0)}% max ${(mx('topGap') * 100).toFixed(0)}% | maxSameRun med ${med('maxSame')} max ${mx('maxSame')} | maxStraight med ${med('maxStraight')} max ${mx('maxStraight')} | straight med ${(med('straight') * 100).toFixed(0)}% max ${(mx('straight') * 100).toFixed(0)}% | pseudo med ${(med('pseudo') * 100).toFixed(1)}% | cv10 med ${med('cv').toFixed(2)} min ${Math.min(...a.mets.map((m: any) => m.cv)).toFixed(2)}`);
    out.push(`PGU ${g}: tps med ${s[s.length >> 1].toFixed(1)} q25 ${s[s.length >> 2].toFixed(1)} q75 ${s[(3 * s.length) >> 2].toFixed(1)} | overlaps/song ${(a.ov / s.length).toFixed(1)} | speed/100t ${(a.sp / a.tiles * 100).toFixed(1)} twirl/100t ${(a.tw / a.tiles * 100).toFixed(0)} | ${(a.ms / s.length / 1000).toFixed(1)}s/song | tile angle ${angs}`);
  }
  fs.writeFileSync(S + `/dens_${process.env.TAG ?? 'x'}.txt`, out.join('\n'));
});
