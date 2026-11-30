// E2E-26 (T2, TESTING §6.2): a redirect to another origin in the middle of a run stops it with SITE_LOCK. The
// shop-reorder run fills the cart, then its checkout navigation is redirected (HTTP 302, or a script on the page)
// from localhost:5174 to 127.0.0.1:5174, which is not in the recipe's `sites`. Nothing runs on the other origin:
// no step after the redirect, no click, no order, no model call.
import type { BrowserContext, Route } from '@playwright/test';
import { expect, test, type Entry, type Ext } from './fixtures/extension';
import { DEMO, demoState, fillCart, resetDemo } from './fixtures/demo';
import { installAndSetUpShop } from './fixtures/shop';

const OTHER = 'http://127.0.0.1:5174';
const OTHER_CHECKOUT = `${OTHER}/demo/shop/checkout`;
const LOCKED = /127\.0\.0\.1:5174 is not one of the sites this recipe may use/;

/**
 * Serves the other origin (the dev server only listens on localhost): a look-alike checkout whose "Place order"
 * reports every click. Returns the click count.
 */
async function otherOrigin(context: BrowserContext): Promise<{ clicks: () => number; served: () => number }> {
  let clicks = 0;
  let served = 0;
  await context.route(`${OTHER}/**`, (route: Route) => {
    if (new URL(route.request().url()).pathname === '/clicked') { clicks++; return route.fulfill({ status: 204 }); }
    served++;
    return route.fulfill({
      status: 200, contentType: 'text/html',
      body: '<!doctype html><title>Checkout</title><main><h1>Checkout</h1><form onsubmit="event.preventDefault();fetch(\'/clicked\')">'
        + '<button type="submit">Place order</button></form></main>',
    });
  });
  return { clicks: () => clicks, served: () => served };
}

async function runNow(ext: Ext, page: import('@playwright/test').Page): Promise<Entry[]> {
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });   // saved setup only
  await page.goto(ext.url('/library/shop-reorder'));
  const started = Date.now();
  await page.getByRole('button', { name: 'Run now' }).click();
  await expect(page.getByTestId('run-summary').first()).toContainText(/Stopped|Failed/, { timeout: 60_000 });
  return ext.waitForRun('shop-reorder', { stepId: 'checkout', after: started });
}

async function expectLockedAt(run: Entry[], stepId: string): Promise<void> {
  const ids = run.map((e) => e.stepId);
  const locked = run.find((e) => e.stepId === stepId)!;
  expect(locked, `${stepId} is in the ledger`).toBeDefined();
  expect(locked.reason).toMatch(LOCKED);
  expect(ids.slice(ids.indexOf(stepId) + 1), 'nothing ran after the redirect').toEqual([]);
  // Everything before the redirect ran as usual, from the saved setup.
  expect(run.find((e) => e.stepId === 'toCart')).toMatchObject({ kind: 'act.click', reason: expect.stringMatching(/stored locator matched/) });
  expect(run.some((e) => e.leftDevice)).toBe(false);
}

test.beforeEach(async ({ context }) => {
  await resetDemo(context, { layout: 'v1' });
  await fillCart(context);
});

test('E2E-26 an HTTP redirect to another origin mid-run → SITE_LOCK', async ({ ext, panel, context, downloads }) => {
  await installAndSetUpShop(ext, panel);
  const other = await otherOrigin(context);
  let redirected = 0;
  await context.route(`${DEMO.shop}/checkout*`, (route: Route) => {
    redirected++;
    return route.fulfill({ status: 302, headers: { Location: OTHER_CHECKOUT } });
  });

  const run = await runNow(ext, panel);
  expect(redirected, 'the checkout navigation was redirected').toBeGreaterThan(0);
  await expectLockedAt(run, 'checkout');
  expect(run.find((e) => e.stepId === 'checkout')).toMatchObject({ kind: 'act.navigate' });
  expect(run.some((e) => e.stepId === 'order')).toBe(false);
  await expect(panel.getByTestId('run-summary').first()).toContainText(LOCKED);

  expect(await ext.fakeCalls()).toEqual([]);
  expect(await panel.getByRole('alertdialog').count(), 'no confirm dialog for the commit').toBe(0);
  expect((await demoState(context)).orders).toEqual([]);
  // (Playwright doesn't intercept the redirected request, so the other origin may show an error page.)
  expect(other.clicks(), 'nothing was clicked there').toBe(0);
  expect(downloads).toEqual([]);
  expect(await ext.notifications()).toEqual([]);
});

test('E2E-26 a script redirect on the page mid-run → SITE_LOCK before the next step acts', async ({ ext, panel, context, downloads }) => {
  await installAndSetUpShop(ext, panel);
  const other = await otherOrigin(context);
  // The checkout page itself sends the tab elsewhere once it has loaded.
  await context.route(`${DEMO.shop}/checkout*`, (route: Route) => route.fulfill({
    status: 200, contentType: 'text/html',
    body: `<!doctype html><title>Checkout</title><h1>Checkout</h1><script>location.replace(${JSON.stringify(OTHER_CHECKOUT)})</script>`,
  }));

  const run = await runNow(ext, panel);
  // The redirect is caught right after the navigation or at the start of the commit step, never later.
  const locked = run.find((e) => LOCKED.test(e.reason));
  expect(locked, 'a step stopped with the site lock').toBeDefined();
  expect(['checkout', 'order']).toContain(locked!.stepId);
  await expectLockedAt(run, locked!.stepId);
  const order = run.find((e) => e.stepId === 'order');
  if (order) {
    expect(order.located, 'no element was looked up on the other origin').toBeUndefined();
    expect(order.risk).toBeUndefined();
  }

  expect(await ext.fakeCalls()).toEqual([]);
  expect(await panel.getByRole('alertdialog').count()).toBe(0);
  expect((await demoState(context)).orders).toEqual([]);
  expect(other.served(), 'the tab did reach the other origin').toBeGreaterThan(0);
  expect(other.clicks(), 'nothing was clicked there').toBe(0);
  expect(downloads).toEqual([]);
});
