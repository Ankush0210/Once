// The demo apps (F1) on http://localhost:5174: their state lives in the demo origin's localStorage (orders, tickets,
// cart) and the fetch-based demo pages' state in the dev server (/demo-pages/__state).
import { expect, type BrowserContext } from '@playwright/test';
import { DEMO } from './paths';

export { DEMO };

/** Demo app state (localStorage on the demo origin). */
export async function demoState(context: BrowserContext): Promise<{ orders: unknown[]; tickets: unknown[]; cart: unknown[] }> {
  const page = await context.newPage();
  try {
    await page.goto(`${DEMO.control}`);
    return await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('demo.state') ?? '{}') as { orders?: unknown[]; tickets?: unknown[]; cart?: unknown[] };
      return { orders: s.orders ?? [], tickets: s.tickets ?? [], cart: s.cart ?? [] };
    });
  } finally {
    await page.close();
  }
}

/** Resets the demo apps (data and v1 layout) and the fetch-based demo pages. */
export async function resetDemo(context: BrowserContext, o: { layout?: 'v1' | 'v2'; requireSignIn?: boolean } = {}): Promise<void> {
  const page = await context.newPage();
  try {
    await page.goto(`${DEMO.control}?reset=1&layout=${o.layout ?? 'v1'}&requireSignIn=${o.requireSignIn ? 1 : 0}`);
    await page.waitForLoadState('networkidle');
    await page.request.post(`${DEMO.pages}/__state`, { data: { reset: true } });
    if (o.layout === 'v2') await page.request.post(`${DEMO.pages}/__state`, { data: { layout: 'v2' } });
  } finally {
    await page.close();
  }
}

export async function setDemoPages(context: BrowserContext, patch: Record<string, unknown>): Promise<void> {
  const r = await context.request.post(`${DEMO.pages}/__state`, { data: patch });
  expect(r.ok(), await r.text()).toBe(true);
}


/** Puts one product in the Demo Shop cart, as a person would (checkout only shows "Place order" with items). */
export async function fillCart(context: BrowserContext, product = 'coffee'): Promise<void> {
  const page = await context.newPage();
  try {
    await page.goto(`${DEMO.shop}/product/${product}`);
    await page.getByRole('button', { name: /Add to (cart|basket)/ }).click();
    await expect(page.getByText(/added/i).first()).toBeVisible();
  } finally {
    await page.close();
  }
}
