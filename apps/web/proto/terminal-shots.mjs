// Screenshots of the terminal landing prototype (/proto/terminal.html). Needs the dev server on :5173.
//   node apps/web/proto/terminal-shots.mjs
// Writes .build/shots/proto-terminal/{hero,desktop,mobile}.png
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../../.build/shots/proto-terminal');
const URL = process.env.ONCE_URL ?? 'http://localhost:5173/proto/terminal.html';
mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
try {
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  await desk.goto(URL, { waitUntil: 'networkidle' });
  await wait(1200);
  await desk.screenshot({ path: path.join(out, 'hero.png') });
  await desk.goto(`${URL}?static=1`, { waitUntil: 'networkidle' });
  await wait(2000);
  await desk.screenshot({ path: path.join(out, 'desktop.png'), fullPage: true });
  if (process.env.SECTIONS) {
    for (const id of ['idea', 'store', 'heal', 'ledger', 'create']) await desk.locator(`#${id}`).screenshot({ path: path.join(out, `sec-${id}.png`) });
    await desk.locator('.tech').screenshot({ path: path.join(out, 'sec-tech.png') });
    await desk.locator('.final').screenshot({ path: path.join(out, 'sec-final.png') });
  }

  const mob = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' });
  await mob.goto(`${URL}?static=1`, { waitUntil: 'networkidle' });
  await wait(2000);
  const overflow = await mob.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await mob.screenshot({ path: path.join(out, 'mobile.png'), fullPage: true });
  await mob.screenshot({ path: path.join(out, 'mobile-hero.png') });
  console.log(JSON.stringify({ out, mobileHorizontalOverflow: overflow }));
} finally {
  await browser.close();
}
