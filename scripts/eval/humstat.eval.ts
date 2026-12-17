// TUF 사람 맵 대량 수치: $ORBIT_DATA/tuf2/levels.json + lv/<id>.adofai.gz → tuf2/hstat.jsonl (이어서 돌리면 한 것은 건너뜀)
import { it } from 'vitest';
import * as fs from 'node:fs';
import * as zlib from 'node:zlib';
import { convertAdofai } from '../../src/levels/adofai';
import { hMetrics } from './hmetrics';
const D = (process.env.ORBIT_DATA ?? '/tmp/orbit-data') + '/tuf2';
it('humstat', () => {
  const levels = JSON.parse(fs.readFileSync(D + '/levels.json', 'utf8'));
  const out = D + '/hstat.jsonl';
  const done = new Set<number>();
  if (fs.existsSync(out)) for (const l of fs.readFileSync(out, 'utf8').split('\n')) if (l) done.add(JSON.parse(l).id);
  let k = 0;
  for (const l of levels) {
    if (done.has(l.id)) continue;
    const f = `${D}/lv/${l.id}.adofai.gz`;
    if (!fs.existsSync(f)) continue;
    let rec: any = { id: l.id, pgu: l.pgu, songId: l.songId };
    try {
      const txt = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8');
      const lv = convertAdofai(txt).level;
      const m = hMetrics(lv, l.bpm);
      rec = m ? { ...rec, bpm: lv.settings.bpm, ...m } : { ...rec, err: 'short' };
    } catch (e) {
      rec.err = String(e).slice(0, 100);
    }
    fs.appendFileSync(out, JSON.stringify(rec) + '\n');
    if (++k % 200 === 0) console.log('done', k);
  }
});
