import { it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { compileChart } from '../../src/core/chart';
import { convertAdofai } from '../../src/levels/adofai';
const D = process.env.ORBIT_DATA ?? '/tmp/orbit-data';
const U = D + '/';
function pick(dir: string): string {
  const all: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.adofai')) all.push(p); } };
  walk(dir);
  const good = all.filter((p) => !/backup|TUFPLAY|Non_DLC/i.test(p));
  return (good.length ? good : all).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
}
it('h', () => {
  const files: [string, string][] = [];
  for (let i = 1; i <= 26; i++) files.push(['m' + i, pick(U + 'hm/x/m' + i)]);
  files.push(['ph', U + 'umaps/phantigma/main.adofai'], ['ko', U + 'umaps/kokushi/Done.adofai'], ['ofnr', U + 'umaps/ofnr/ofnr.adofai']);
  const out: string[] = [];
  for (const [n, f] of files) {
    try {
      const lv = convertAdofai(fs.readFileSync(f, 'utf8')).level;
      const ch = compileChart(lv);
      const h: Record<number, number> = {};
      let tot = 0;
      for (const q of ch.tiles as any[]) { if (q.angleIn == null || q.angleOut == null) continue; let a = Math.round(q.theta); if (a > 360) continue; const k = Math.min(a, 360 - a) ; const b = Math.round(k / 15) * 15; h[b] = (h[b] ?? 0) + 1; tot++; }
      const T = ch.times; const tps = T.length / (T[T.length - 1] - T[1]);
      out.push(`${n.padEnd(5)} tps ${tps.toFixed(1).padStart(5)} ` + [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180].map((k) => `${k}:${Math.round(((h[k] ?? 0) * 100) / tot)}`).join(' '));
    } catch (e) { out.push(n + ' err ' + e); }
  }
  fs.writeFileSync(U + 'hang.txt', out.join('\n'));
});
