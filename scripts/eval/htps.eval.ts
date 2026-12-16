import { it } from 'vitest';
import * as fs from 'node:fs';
import { compileChart } from '../../src/core/chart';
import { convertAdofai } from '../../src/levels/adofai';
const D = process.env.ORBIT_DATA ?? '/tmp/orbit-data';
const U = D + '/';
it('h', () => {
  const out: string[] = [];
  for (const [n, f] of [['q', 'qmc'], ['ph', 'umaps/phantigma/main.adofai'], ['ko', 'umaps/kokushi/Done.adofai'], ['h25', 'umaps/hello25/level.orbit.json']]) {
    let file = U + f;
    if (f === 'qmc') { const c = fs.readdirSync(U + 'qmc').find((x) => x.endsWith('.adofai')); file = c ? U + 'qmc/' + c : ''; }
    if (!file || !fs.existsSync(file)) { out.push(n + ' missing ' + file); continue; }
    const txt = fs.readFileSync(file, 'utf8');
    const lv = file.endsWith('.json') ? JSON.parse(txt) : convertAdofai(txt).level;
    const ch = compileChart(lv);
    const T = ch.times.slice(1);
    const mids = lv.actions.filter((a: any) => a.type === 'Midspin').length;
    out.push(`${n}: tiles ${T.length} (mid ${mids}) dur ${(T[T.length - 1] - T[0]).toFixed(0)}s tps ${((T.length - mids) / (T[T.length - 1] - T[0])).toFixed(1)} meta ${JSON.stringify(lv.meta?.pgu ?? lv.meta?.difficulty)}`);
  }
  fs.writeFileSync(U + 'htps.txt', out.join('\n'));
});
