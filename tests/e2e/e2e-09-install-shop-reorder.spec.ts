// E2E-09 (E6): install shop-reorder from the store: permissions (sites) → settings → configure the five shop targets
// at L1 → dry run with its summary (the commit is skipped) → finish. No order is placed.
import { expect, storeReady, test } from './fixtures/extension';
import { demoState, fillCart, resetDemo } from './fixtures/demo';
import { shopPicks } from './fixtures/shop';

test('E2E-09 install shop-reorder → configure → dry run summary → enable', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  await resetDemo(context, { layout: 'v1' });
  await fillCart(context);
  await ext.fakeAi(shopPicks());

  await panel.goto(ext.url('/store/l/shop-reorder'));
  await panel.getByRole('link', { name: 'Install', exact: true }).click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Install Reorder my usual items' })).toBeVisible();
  await expect(panel.getByText('http://localhost:5174/demo/shop*')).toBeVisible();     // the site it may act on
  await panel.getByRole('button', { name: 'Allow and continue' }).click();

  await expect(panel.getByLabel('Shop address')).toHaveValue('http://localhost:5174/demo/shop');
  await panel.getByLabel('Items to reorder').fill('kettle');
  await panel.getByRole('button', { name: 'Continue' }).click();

  const row = panel.locator('li[data-binding="shop"][data-status]');
  await expect(row).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await expect(row).toContainText('On device');
  expect((await ext.fakeCalls()).every((c) => c.level === 'L1')).toBe(true);
  await panel.getByRole('button', { name: 'Continue' }).click();
  // The setup is saved when the step is left, asynchronously.
  await expect.poll(async () => {
    const binding = (await ext.get<Record<string, { locators?: Record<string, unknown> }>>('bindings:shop-reorder'))?.shop;
    return Object.keys(binding?.locators ?? {}).sort();
  }).toEqual(['addToCart', 'cart', 'firstResult', 'placeOrder', 'search']);

  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });
  const started = Date.now();
  await panel.getByRole('button', { name: 'Start dry run' }).click();
  const summary = panel.getByTestId('run-summary');
  await expect(summary).toContainText('Finished.', { timeout: 60_000 });
  await expect(summary).toContainText('1 action skipped because this was a dry run.');
  await panel.bringToFront();
  await expect(panel.locator('li[data-step="order"]')).toContainText(/would click.*Place order/i);
  const run = await ext.waitForRun('shop-reorder', { stepId: 'order', after: started });
  expect(run.find((e) => e.stepId === 'order')).toMatchObject({ risk: 'commit', dryRun: true, level: 'L0' });
  expect(run.filter((e) => e.located).every((e) => e.located!.level === 'L0')).toBe(true);

  await panel.getByRole('button', { name: 'Continue' }).click();
  await expect(panel.getByText('Runs: When you start it.')).toBeVisible();
  await panel.getByRole('button', { name: 'Finish' }).click();
  await expect(panel.getByText('Reorder my usual items is ready')).toBeVisible();
  expect((await ext.installed())['shop-reorder']).toMatchObject({ enabled: true, unattended: false, driver: 'dom', inputs: { items: ['kettle'] } });

  expect((await demoState(context)).orders).toEqual([]);
  expect(await ext.fakeCalls()).toEqual([]);
  expect(downloads).toEqual([]);
});
