import { loadPlaywright } from '../lib.mjs';
const { chromium } = loadPlaywright();
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1450, height: 600 } });
await p.goto('file://' + process.argv[2]); await p.screenshot({ path: process.argv[3] }); await b.close();
