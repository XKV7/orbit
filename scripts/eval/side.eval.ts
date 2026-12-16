import { it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { autoChart, setPatternMode } from '../../src/core/autochart';
import { compileChart } from '../../src/core/chart';
import { setLaneTune } from '../../src/core/laneplan';
import { convertAdofai } from '../../src/levels/adofai';
const D = process.env.ORBIT_DATA ?? '/tmp/orbit-data';
const S = D + '/hm';
function pick(dir: string): string {
  const all: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.adofai')) all.push(p); } };
  walk(dir);
  const good = all.filter((p) => !/backup|TUFPLAY|Non_DLC/i.test(p));
  return (good.length ? good : all).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
}
const KEEP = ['SetSpeed', 'Twirl', 'Midspin', 'Pause'];
function svg(lv: any, from: number, to: number, label: string) {
  const ch = compileChart({ ...lv, actions: lv.actions.filter((a: any) => KEEP.includes(a.type)) });
  const t = ch.tiles.filter((q) => q.time >= from && q.time < to);
  if (!t.length) return '';
  const minX = Math.min(...t.map((q) => q.x)) - 100, maxX = Math.max(...t.map((q) => q.x)) + 100, minY = Math.min(...t.map((q) => q.y)) - 100, maxY = Math.max(...t.map((q) => q.y)) + 100;
  const sc = Math.min(450 / (maxX - minX), 560 / (maxY - minY));
  const P = (q: any) => `${((q.x - minX) * sc).toFixed(1)},${((q.y - minY) * sc).toFixed(1)}`;
  const tw = t.filter((q) => q.twirl).map((q) => `<circle cx="${P(q).split(',')[0]}" cy="${P(q).split(',')[1]}" r="3" fill="#6cf"/>`).join('');
  const sp = t.filter((q) => q.speed).map((q) => `<circle cx="${P(q).split(',')[0]}" cy="${P(q).split(',')[1]}" r="4" fill="none" stroke="#f55"/>`).join('');
  const all = ch.tiles.length; const ntw = ch.tiles.filter((q:any)=>q.twirl).length, nsp = ch.tiles.filter((q:any)=>q.speed).length;
  const hist: Record<string, number> = {}; for (const q of ch.tiles as any[]) { const k = Math.round(q.theta / 15) * 15; hist[k] = (hist[k] ?? 0) + 1; }
  const top = Object.entries(hist).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k}:${Math.round(v * 100 / all)}`).join(' ');
  label += ` [${top}]`;
  if (process.env.SEQ && label.startsWith('lane')) fs.writeFileSync(D + '/seq.txt', t.slice(0, 90).map((q: any) => (q.twirl ? '*' : '') + Math.round(q.theta) + (q.dir === 'CW' ? 'r' : 'l')).join(' '));
  label += ` tw/100=${(ntw*100/all).toFixed(0)} sp/100=${(nsp*100/all).toFixed(1)}`;
  return `<div style="display:inline-block;margin:3px;border:1px solid #333;color:#ccc;font:12px sans-serif">${label} (${t.length} tiles)<br><svg width="460" height="570"><polyline fill="none" stroke="#e9b36b" stroke-width="1.5" points="${t.map(P).join(' ')}"/>${tw}${sp}</svg></div>`;
}
it('side', () => {
  const [song, pgu, from, to] = (process.env.SIDE ?? 'm1,15,40,70').split(',');
  const buf = fs.readFileSync(`${S}/pcm/${song}.f32`);
  const pcm = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  const HF = process.env.HUMAN ?? pick(S + '/x/' + song); const H = HF.endsWith('.json') ? JSON.parse(fs.readFileSync(HF, 'utf8')) : convertAdofai(fs.readFileSync(HF, 'utf8')).level;
  let html = '<html><body style="background:#111;margin:0">' + svg(H, +from, +to, 'human ' + song);
  setPatternMode('off'); html += svg(autoChart(pcm, 22050, { pgu: +pgu, effects: false })!.level, +from, +to, 'old PGU ' + pgu);
  if (process.env.LT) { const [a, b, c, d, e] = process.env.LT.split(',').map(Number); setLaneTune({ turn90: a, twirl: b, band: c, stair: d, hard: e }); }
  setPatternMode('force'); html += svg(autoChart(pcm, 22050, { pgu: +pgu, effects: false })!.level, +from, +to, 'lane PGU ' + pgu);
  setPatternMode('auto');
  fs.writeFileSync(D + '/side.html', html + '<div style="color:#ccc;font:12px sans-serif">blue dot = twirl, red ring = speed change</div></body></html>');
});
