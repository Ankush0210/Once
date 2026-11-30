// T3 accessibility (TESTING §11): axe on every side panel page (store, install, library, activity, inbox, studio
// tabs, dashboard) with 0 serious or critical issues; the keyboard-only install path (search → listing → install →
// consent → dry run → enable) with a visible focus ring on every control it lands on; level and risk badges carry
// text; dialogs trap focus and close with Esc. Nothing here may run a recipe the person didn't start or place an
// order.
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { expect, storeReady, test, type Ext } from './fixtures/extension';
import { demoState, fillCart, resetDemo } from './fixtures/demo';
import { deviceOnly } from './fixtures/fake-ai';
import { shopPicks } from './fixtures/shop';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** Serious and critical axe violations on the page as it is now, one line each. */
async function axeIssues(page: Page): Promise<string[]> {
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(r.passes.length, `axe checked ${page.url()}`).toBeGreaterThan(5);
  if (process.env.E2E_AXE_DEBUG) console.log(page.url(), r.passes.length, r.violations.map((v) => `${v.impact}:${v.id}`).join(' '));
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .flatMap((v) => v.nodes.map((n) => `${v.impact} ${v.id}: ${n.target.join(' ')} (${v.help})`));
}

/** Opens a panel route and waits until its heading and data have rendered. */
async function open(ext: Ext, page: Page, hash: string, heading?: RegExp | string): Promise<void> {
  await page.goto(ext.url(hash));
  await expect(page.locator('h1').first()).toBeVisible();
  if (heading) await expect(page.getByRole('heading', { level: 1, name: heading }).first()).toBeVisible();
  await expect(page.locator('.once-skeleton, [aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
}

/** A few things to show: a finished run in Activity, an open approval and a sign-in item in the Inbox. */
async function seedPanel(ext: Ext, panel: Page): Promise<void> {
  const polite = 'Hi! Just checking in on the report. Could you send it by Friday? Thank you so much.';
  await ext.fakeAi(deviceOnly([{ match: 'Rewrite the draft as a polite reply', json: { text: polite, before: 'rude' } }]));
  await panel.goto(ext.url('/library/polite-reply'));
  await panel.getByLabel('Your draft').fill('Send the report by Friday. Third time asking.');
  await panel.getByRole('button', { name: 'Run now' }).click();
  await panel.getByRole('alertdialog').getByRole('button', { name: 'Yes, do it' }).click();
  await expect(panel.getByTestId('run-summary').first()).toContainText('Finished.');
  const now = Date.now();
  await ext.set({
    inbox: [
      { id: 'i_a11y_approval', at: now, status: 'open', kind: 'approval', recipeId: 'shop-reorder', runId: 'r_a11y', title: 'Approve: click "Place order"', body: 'Reorder my usual items stopped before it would click "Place order".', expiresAt: now + 3_600_000, data: { type: 'resume_run', runId: 'r_a11y' } },
      { id: 'i_a11y_signin', at: now, status: 'open', kind: 'sign_in', recipeId: 'portal-statement', title: 'Please sign in to localhost:5174', body: 'Monthly statement saver needs you to sign in.' },
    ],
  });
}

test('T3 axe: 0 serious or critical issues on every side panel page', async ({ ext, panel, context, downloads }) => {
  test.setTimeout(180_000);
  await seedPanel(ext, panel);
  const pages: [string, RegExp | string | undefined][] = [
    ['/library', undefined], ['/library/polite-reply', 'Polite reply'], ['/library/price-stock-alert', undefined],
    ['/activity', undefined], ['/inbox', undefined], ['/settings', undefined], ['/studio', undefined], ['/dashboard', undefined],
  ];
  if (storeReady()) {
    pages.push(
      ['/store', 'Store'], ['/store/search?q=price', undefined], ['/store/l/shop-reorder', undefined],
      ['/store/l/receipt-to-expense', undefined], ['/store/buy/receipt-to-expense', undefined], ['/install/shop-reorder', undefined],
    );
  }
  const issues: Record<string, string[]> = {};
  for (const [hash, heading] of pages) {
    await open(ext, panel, hash, heading);
    const found = await axeIssues(panel);
    if (found.length) issues[hash] = found;
  }

  // The Studio tabs, on a fresh draft.
  await panel.goto(ext.url('/studio'));
  await panel.getByRole('button', { name: 'Describe it' }).click();
  await expect(panel).toHaveURL(/#\/studio\/my-recipe\/build$/);
  await panel.getByLabel('What should the recipe do?').fill('Every morning, check the product page and tell me when the price drops below $20.');
  for (const tab of ['build', 'edit', 'json', 'tests', 'debug', 'publish']) {
    await open(ext, panel, `/studio/my-recipe/${tab}`);
    const found = await axeIssues(panel);
    if (found.length) issues[`/studio/my-recipe/${tab}`] = found;
  }

  expect(issues, 'serious or critical axe issues by page').toEqual({});
  expect((await demoState(context)).orders).toEqual([]);
  expect(downloads).toEqual([]);
});

test('T3 level and risk badges always carry text', async ({ ext, panel }) => {
  await seedPanel(ext, panel);
  await open(ext, panel, '/activity');
  const badges = panel.locator('.once-badge');
  await expect(badges.first()).toBeVisible();
  for (const text of await badges.allTextContents()) expect(text.trim(), 'a badge with no text').not.toBe('');
  await expect(panel.getByText('On device').first()).toBeVisible();
});

test('T3 dialogs trap focus and close with Esc', async ({ ext, panel }) => {
  await ext.fakeAi(deviceOnly([{ match: 'Rewrite the draft as a polite reply', json: { text: 'Hi! Could you send the report by Friday? Thanks.', before: 'rude' } }]));
  await panel.goto(ext.url('/library/polite-reply'));
  await panel.getByLabel('Your draft').fill('Send the report by Friday.');
  await panel.getByRole('button', { name: 'Run now' }).click();
  const dialog = panel.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  const inDialog = () => dialog.evaluate((d) => d.contains(document.activeElement));
  await expect.poll(inDialog, { message: 'focus moves into the dialog' }).toBe(true);
  for (let i = 0; i < 8; i++) {
    await panel.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
    expect(await inDialog(), `focus stays in the dialog after ${i + 1} presses`).toBe(true);
  }
  await panel.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByTestId('run-summary').first()).toContainText(/Stopped|Failed/);
  const run = await ext.waitForRun('polite-reply', { stepId: 'copy' });
  expect(run.find((e) => e.stepId === 'copy')!.reason).toMatch(/declined|cancel/i);
});

// ---- Keyboard only ----------------------------------------------------------------------------------------------

/** Presses Tab until `target` has focus (at most `max` times), checking each landing spot shows a focus ring. */
async function tabTo(page: Page, target: Locator, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) {
      await expectFocusRing(page);
      return;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target.toString()}`);
}

/** The focused element draws a visible indicator (outline or box shadow). */
async function expectFocusRing(page: Page): Promise<void> {
  const ring = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { ok: false, what: 'nothing focused' };
    const s = getComputedStyle(el);
    const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
    const shadow = s.boxShadow !== 'none' && s.boxShadow !== '';
    return { ok: outline || shadow, what: `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 40)}"` };
  });
  expect(ring.ok, `visible focus on ${ring.what}`).toBe(true);
}

async function press(page: Page, target: Locator, key = 'Enter'): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.press(key);
}

test('T3 keyboard only: search → listing → install → consent → dry run → enable', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  test.setTimeout(150_000);
  await resetDemo(context, { layout: 'v1' });
  await fillCart(context);
  await ext.fakeAi(shopPicks());

  await panel.goto(ext.url('/store'));
  await expect(panel.getByRole('heading', { level: 1, name: 'Store' })).toBeVisible();
  await panel.locator('body').focus();

  // Search.
  const search = panel.getByRole('searchbox').first();
  await tabTo(panel, search);
  await panel.keyboard.type('reorder');
  await panel.keyboard.press('Enter');
  await expect(panel).toHaveURL(/#\/store\/search\?/);

  // Listing.
  const result = panel.getByRole('link', { name: 'Reorder my usual items' }).first();
  await expect(result).toBeVisible();
  await press(panel, result);
  await expect(panel.getByRole('heading', { level: 1, name: 'Reorder my usual items' })).toBeVisible();

  // Install, and the permission consent.
  await press(panel, panel.getByRole('link', { name: 'Install', exact: true }));
  await expect(panel.getByRole('heading', { level: 1, name: 'Install Reorder my usual items' })).toBeVisible();
  await press(panel, panel.getByRole('button', { name: 'Allow and continue' }));

  // Settings.
  const items = panel.getByLabel('Items to reorder');
  await expect(items).toBeVisible();
  await tabTo(panel, items);
  await panel.keyboard.type('kettle');
  await press(panel, panel.getByRole('button', { name: 'Continue' }));

  // Set up (on-device picks), then the dry run.
  await expect(panel.locator('li[data-binding="shop"][data-status]')).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await press(panel, panel.getByRole('button', { name: 'Continue' }));
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });
  const started = Date.now();
  await press(panel, panel.getByRole('button', { name: 'Start dry run' }));
  await expect(panel.getByTestId('run-summary')).toContainText('Finished.', { timeout: 60_000 });
  await panel.bringToFront();
  await expect(panel.getByTestId('run-summary')).toContainText('1 action skipped because this was a dry run.');

  // Enable.
  await press(panel, panel.getByRole('button', { name: 'Continue' }));
  await press(panel, panel.getByRole('button', { name: 'Finish' }));
  await expect(panel.getByText('Reorder my usual items is ready')).toBeVisible();
  expect((await ext.installed())['shop-reorder']).toMatchObject({ enabled: true, inputs: { items: ['kettle'] } });

  // The dry run clicked nothing that commits.
  const run = await ext.waitForRun('shop-reorder', { stepId: 'order', after: started });
  expect(run.find((e) => e.stepId === 'order')).toMatchObject({ risk: 'commit', dryRun: true });
  expect((await demoState(context)).orders).toEqual([]);
  expect(downloads).toEqual([]);
  expect(await ext.fakeCalls()).toEqual([]);
});
