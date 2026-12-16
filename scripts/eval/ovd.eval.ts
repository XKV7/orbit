import { it } from 'vitest';
import * as fs from 'node:fs';
import { autoChart, setPatternMode } from '../../src/core/autochart';
import { compileChart } from '../../src/core/chart';
import { setLaneTune } from '../../src/core/laneplan';
const D = process.env.ORBIT_DATA ?? '/tmp/orbit-data';
const S = D + '/hm';
it('ovd', () => {
  const [song, g] = (process.env.OVD ?? 'm1,30').split(',');
  const buf = fs.readFileSync(`${S}/pcm/${song}.f32`);
  const pcm = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  setPatternMode('force'); if (process.env.REST) setLaneTune({ rest: +process.env.REST });
  const lv = autoChart(pcm, 22050, { pgu: +g, effects: false })!.level;
  const ch = compileChart(lv) as any;
  const t = ch.tiles;
  const out: string[] = [];
  let cnt = 0; const dist: Record<number, number> = {};
  for (let i = 0; i < t.length; i++) for (let j = Math.max(0, i - 400); j <= i - 3; j++) if (Math.hypot(t[i].x - t[j].x, t[i].y - t[j].y) < 60) { cnt++; const d = i - j; const b = d < 10 ? d : d < 50 ? 10 : 50; dist[b] = (dist[b] ?? 0) + 1; if (d >= 6 && out.length < 40) out.push(`${i}-${j} d${d} t ${t[i].time?.toFixed?.(1) ?? ch.times[i]?.toFixed(1)} th ${t.slice(Math.max(j, i - 14), i + 1).map((q: any) => Math.round(q.theta)).join(',')}`); }
  fs.writeFileSync(D + '/ovd.txt', `cnt ${cnt} tiles ${t.length} dist ${JSON.stringify(dist)}\n` + out.join('\n'));
});
