// Screenshots of /hybrid.html for design review: the marketing site and the app at #/app.
//   node apps/web/scripts/hybrid-shots.mjs <roundName>
// Needs the dev server on :5173 (pnpm --filter @once/web dev). The app views use the DEV-ONLY fixture (?fixture=1):
// scripted Gemini Nano and cloud replies plus seeded installs and activity, since headless Chromium has neither
// model; every run that names a model is tagged SIMULATED there. The site is shot in a fresh browser (empty ledger),
// which is what a first-time visitor sees, plus once with the fixture ledger (site-ledger-filled) to show the counters.
// The design is dark only by intent (hybrid.html sets data-theme="dark"), so each view is captured once per size.
// Writes .build/shots/<roundName>/<view>-<width>.png and prints the files written.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const round = process.argv[2] ?? 'latest';
const outDir = path.join(repoRoot, '.build', 'shots', round);
const BASE = process.env.ONCE_URL ?? 'http://localhost:5173/hybrid.html';
const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];

mkdirSync(outDir, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function openSite(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('#s-hero-h').waitFor();
  await wait(600);
}

async function openApp(page) {
  await page.goto(`${BASE}?fixture=1#/app`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[role=tab]');
  await wait(800);
}

async function tab(page, name) {
  await page.getByRole('tab', { name }).click();
  await wait(300);
}

async function openPriceSetup(page) {
  await tab(page, 'Store');
  await page.getByRole('button', { name: /^(Install|Add a second) Price drop alert$/ }).click();
  await page.getByLabel('Alert me below').fill('25'); // the same $25 the site's price tag and the fixture use
}

/** Each view: [how to open, what to do, full page? (or a selector to capture just that element)]. */
const VIEWS = {
  'site-hero': [openSite, async () => {}, false],
  'site-full': [openSite, async (page) => {
    // Bring every section into view once, so scroll reveals have fired before the full-page capture.
    const h = await page.evaluate(() => document.body.scrollHeight);
    for (let y = 0; y < h; y += 600) { await page.evaluate((v) => window.scrollTo(0, v), y); await wait(60); }
    await wait(2600);
  }, true],
  'site-ledger-filled': [async (page) => {
    await page.goto(`${BASE}?fixture=1`, { waitUntil: 'networkidle' });
    await page.locator('#s-hero-h').waitFor();
    await wait(600);
  }, async () => {}, '#ledger'],
  'app-store': [openApp, async (page) => { await tab(page, 'Store'); }, true],
  'app-setup-form': [openApp, async (page) => { await openPriceSetup(page); await wait(400); }, false],
  'app-setup-consent': [openApp, async (page) => {
    await openPriceSetup(page);
    await page.getByRole('button', { name: 'Install and set up' }).click();
    await page.getByRole('heading', { name: 'Send this list to Gemini in the cloud?' }).waitFor();
    // On a phone the sheet's Allow sits where "Install and set up" was: move the pointer off so no hover state shows.
    await page.mouse.move(0, 0);
    await wait(500);
  }, false],
  'app-my-automations': [openApp, async (page) => { await tab(page, /^My automations/); }, true],
  'app-activity': [openApp, async (page) => { await tab(page, 'Activity'); }, true],
  'app-create': [openApp, async (page) => {
    await tab(page, 'Create with cloud');
    await page.getByRole('button', { name: /^Run on Nano \(/ }).click();
    await page.locator('.o-summary', { hasText: 'runs' }).waitFor({ timeout: 15_000 });
    await wait(400);
  }, true],
  'app-demo-drawer': [openApp, async (page) => {
    await tab(page, 'Store');
    await page.getByRole('button', { name: 'Demo controls' }).click();
    await page.locator('.o-demo-sheet form').waitFor({ timeout: 5000 }).catch(() => {});
    await wait(400);
  }, false],
};

const only = process.argv[3]; // optional: a view-name prefix, to re-shoot just those
const written = [];
const failed = [];
const browser = await chromium.launch();
try {
  for (const size of SIZES) {
    for (const [view, [open, act, fullPage]] of Object.entries(VIEWS)) {
      if (only && !view.startsWith(only)) continue;
      const file = path.join(outDir, `${view}-${size.width}.png`);
      // A fresh context per view: the site must see an empty ledger, and the fixture rewrites storage anyway.
      // Motion stays on for the site so the counter and log render as a viewer sees them; app views reduce it.
      const site = view.startsWith('site-');
      const context = await browser.newContext({ viewport: size, colorScheme: 'dark', deviceScaleFactor: 1, reducedMotion: site ? 'no-preference' : 'reduce' });
      const page = await context.newPage();
      try {
        await open(page);
        await act(page);
        if (typeof fullPage === 'string') {
          // An element capture scrolls the page under the sticky top bar; unstick it so it does not cover the section.
          await page.addStyleTag({ content: '.s-bar { position: static !important; }' });
          await page.locator(fullPage).scrollIntoViewIfNeeded();
          await wait(300);
          await page.locator(fullPage).screenshot({ path: file, animations: 'disabled' });
        } else {
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
          await wait(150);
          await page.screenshot({ path: file, fullPage, animations: 'disabled' });
        }
        written.push(file);
      } catch (e) {
        failed.push(`${view}-${size.width}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}

console.log(`Wrote ${written.length} screenshots (dark only, by design):`);
for (const f of written) console.log(f);
if (failed.length) {
  console.error(`\n${failed.length} failed:`);
  for (const f of failed) console.error(f);
  process.exitCode = 1;
}
