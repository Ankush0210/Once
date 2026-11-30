import { chromium } from '@playwright/test';
const out = process.argv[2]; const w = Number(process.argv[3]); const h = Number(process.argv[4]);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: w, height: h } });
await p.goto('http://localhost:5173/proto/poster.html?still=1', { waitUntil: 'networkidle' });
const ids = ['top','idea','store','app','heal','ledger','create'];
for (const id of ids) { await p.evaluate((i) => document.getElementById(i).scrollIntoView(), id); await new Promise(r=>setTimeout(r,700)); await p.screenshot({ path: out + '/' + w + '-' + id + '.png' }); }
await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await new Promise(r=>setTimeout(r,500)); await p.screenshot({ path: out + '/' + w + '-foot.png' });
await b.close();
