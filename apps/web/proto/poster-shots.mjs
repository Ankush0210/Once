// Screenshots of the poster prototype: node apps/web/proto/poster-shots.mjs
// Writes .build/shots/proto-poster/{hero,desktop,mobile}.png. Uses ?still=1 so every animated part is in its end state.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../../.build/shots/proto-poster');
mkdirSync(out, { recursive: true });
const URL_ = (process.env.POSTER_URL ?? 'http://localhost:5173/proto/poster.html') + (process.argv[2] === 'anim' ? '' : '?still=1');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
async function shoot(size, file, full) {
  const page = await browser.newPage({ viewport: size });
  await page.goto(URL_, { waitUntil: 'networkidle' });
  if (full) {
    const h = await page.evaluate(() => document.body.scrollHeight);
    for (let y = 0; y < h; y += size.height / 2) { await page.evaluate((v) => window.scrollTo(0, v), y); await wait(120); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await wait(1500);
  } else {
    await wait(1200);
  }
  await page.screenshot({ path: path.join(out, file), fullPage: full });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  console.log(file, 'horizontal overflow px:', overflow);
  await page.close();
}
await shoot({ width: 1440, height: 900 }, 'hero.png', false);
await shoot({ width: 1440, height: 900 }, 'desktop.png', true);
await shoot({ width: 390, height: 844 }, 'mobile.png', true);
await browser.close();
