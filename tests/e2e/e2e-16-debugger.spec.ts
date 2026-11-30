// E2E-16 (D11): the Studio step debugger on the real Demo Shop. A breakpoint before the add-to-cart step pauses the
// run with the target highlighted on the page; Step runs that one step (found with the stored locator, no model);
// Continue finishes as a dry run. On the v2 layout the stored locator misses and the on-device pick finds nothing,
// so the run stops there; "Re-locate with Nano" finds the renamed button, highlights it and saves it to the creator
// binding, and Retry finishes the run. The commit is recorded, never clicked.
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures/extension';
import { demoState, fillCart, resetDemo } from './fixtures/demo';
import { PICK } from './fixtures/fake-ai';
import { installAndSetUpShop, SHOP_PICKS } from './fixtures/shop';
import { openStudio, putDraft } from './fixtures/studio';
import { recipe } from './fixtures/recipes';

const ID = 'e2e-debug';
const SHOP = 'http://localhost:5174/demo/shop';

type Locators = Record<string, { locator: Record<string, unknown> }>;

/** Open the kettle page, add it to the cart, go to checkout, place the order (a commit). */
function debugRecipe() {
  const shop = recipe('shop-reorder');
  return {
    ...shop, id: ID, title: 'Buy a kettle', description: 'Adds the kettle to the cart and stops at checkout.',
    inputs: shop.inputs.filter((i) => i.key === 'shopUrl'),
    targets: { addToCart: shop.targets!.addToCart!, placeOrder: shop.targets!.placeOrder! },
    setup: { bindings: [{ id: 'shop', purpose: 'Find the shopping buttons', page: '{{inputs.shopUrl}}', kind: 'targets', targets: ['addToCart', 'placeOrder'] }] },
    steps: [
      { id: 'open', kind: 'act.open', with: { url: '{{inputs.shopUrl}}/product/kettle' } },
      { id: 'add', kind: 'act.click', target: 'addToCart' },
      { id: 'checkout', kind: 'act.navigate', with: { url: '{{inputs.shopUrl}}/checkout' } },
      { id: 'order', kind: 'act.click', target: 'placeOrder' },
    ],
  };
}

const highlight = (tab: Page) => tab.locator('once-overlay[data-name="highlight"]');

/** Starts the debugger and returns the shop tab its first step opens. */
async function start(context: BrowserContext, panel: Page, button: 'Run to breakpoint' | 'Step from start'): Promise<Page> {
  const opened = context.waitForEvent('page', { predicate: (p) => p.url().startsWith(SHOP) || p.url() === 'about:blank' });
  await panel.getByRole('button', { name: button }).click();
  const tab = await opened;
  await tab.waitForURL(`${SHOP}/**`);
  return tab;
}

test('E2E-16 debugger: breakpoint on addToCart, Step, highlight visible, v2 → re-locate with Nano', async ({ ext, panel, context, downloads }) => {
  test.setTimeout(180_000);
  await resetDemo(context);
  await fillCart(context);                        // checkout shows "Place order" only with items in the cart
  // Creator bindings as the real setup flow saves them on v1 (the two targets this recipe uses).
  await installAndSetUpShop(ext, panel);
  const shop = (await ext.get<Record<string, { locators: Locators }>>('bindings:shop-reorder'))!.shop!;
  await ext.removeInstalled('shop-reorder');
  const locators = { addToCart: shop.locators.addToCart!, placeOrder: shop.locators.placeOrder! };
  await putDraft(ext, ID, { recipe: debugRecipe(), bindings: { shop: { ...shop, recipeId: ID, locators } } });
  await ext.set({ ledger: [] });

  // ---- v1: no model may be called (any call would fail).
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });
  await openStudio(ext, panel, `/studio/${ID}/debug`);
  const status = panel.getByTestId('debug-status');
  await expect(status).toHaveText('Not started.');
  await expect(panel.getByLabel('Dry run (commit steps are recorded, not performed)')).toBeChecked();
  await panel.getByLabel('Break before add').check();

  const tab = await start(context, panel, 'Run to breakpoint');
  await expect(status).toHaveText('Paused before add.');
  await expect(panel.locator('li[data-step="add"]')).toHaveAttribute('aria-current', 'step');
  // The paused step's target is highlighted on the page, found with the stored locator.
  await expect(highlight(tab).locator('.box')).toBeVisible();
  await expect(highlight(tab).locator('.label')).toHaveText('add: addToCart');
  expect(await tab.getByTestId('add-to-cart').boundingBox()).not.toBeNull();

  // Step: only "add" runs, then the run pauses before the next step.
  await panel.getByRole('button', { name: 'Step', exact: true }).click();
  await expect(status).toHaveText('Paused before checkout.');
  const addPanel = panel.getByRole('region', { name: 'Step add' });
  await panel.locator('li[data-step="add"]').getByRole('button').click();
  await expect(addPanel).toContainText(/Located “Add to cart” \(L0, score/);
  await expect(panel.locator('li[data-step="add"]')).toContainText('No model');
  await expect(tab.getByText(/added/i).first()).toBeVisible();

  // Continue: the rest runs; the commit is recorded as a dry run.
  await panel.getByRole('button', { name: 'Continue' }).click();
  await expect(status).toHaveText(/^Finished/);
  await panel.locator('li[data-step="order"]').getByRole('button').click();
  await expect(panel.getByRole('region', { name: 'Step order' })).toContainText(/would click/i);
  expect(await ext.fakeCalls()).toEqual([]);
  expect((await demoState(context)).orders).toEqual([]);
  await tab.close();

  // ---- v2: the stored locator misses and the run's own on-device pick finds nothing, so the step fails.
  await resetDemo(context, { layout: 'v2' });
  await ext.fakeAi({
    L1: { rules: [{ match: PICK, json: { picks: [{ key: 'addToCart', cid: 'none' }] }, times: 1 }, { match: PICK, pick: SHOP_PICKS }] },
    L2: { available: false, rules: [] },
  });
  await openStudio(ext, panel, `/studio/${ID}/debug`);
  const tab2 = await start(context, panel, 'Run to breakpoint');
  await expect(status).toHaveText(/^Stopped at add: /);
  const actions = panel.getByRole('group', { name: 'Failed step actions' });
  await expect(actions).toBeVisible();

  // Re-locate with Nano: finds the renamed button, highlights it and saves the new locator for the creator.
  await actions.getByRole('button', { name: 'Re-locate with Nano' }).click();
  await expect(panel.getByTestId('debug-note')).toHaveText('Found "Add to basket" with Nano. Retry to continue.');
  await expect(highlight(tab2).locator('.label')).toHaveText('addToCart (found with Nano)');
  const saved = await ext.get<Record<string, { locators: Locators }>>(`creatorBindings:${ID}`);
  expect(saved!.shop!.locators.addToCart!.locator).not.toEqual(locators.addToCart.locator);
  expect(saved!.shop!.locators.placeOrder!.locator).toEqual(locators.placeOrder.locator);

  // Retry continues from the failed step and finishes; Place order is re-located on device and only recorded.
  await actions.getByRole('button', { name: 'Retry' }).click();
  await expect(status).toHaveText(/^Finished/, { timeout: 30_000 });
  await panel.locator('li[data-step="order"]').getByRole('button').click();
  await expect(panel.getByRole('region', { name: 'Step order' })).toContainText(/would click/i);

  const calls = await ext.fakeCalls();
  expect(calls.length).toBeGreaterThanOrEqual(2);
  expect(calls.every((c) => c.level === 'L1')).toBe(true);
  expect(calls.some((c) => c.text.includes('Previously it looked like'))).toBe(true);
  expect((await demoState(context)).orders).toEqual([]);
  expect(downloads).toEqual([]);
  expect(await ext.notifications()).toEqual([]);
  await resetDemo(context);
});
