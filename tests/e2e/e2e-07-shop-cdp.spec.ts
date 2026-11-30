// E2E-07 (B6): the E2E-06 dry run with the cdp driver (chrome.debugger input events instead of in-page clicks),
// chosen in the Library for a variant that declares act.driver.cdp.
import { expect, test } from './fixtures/extension';
import { demoState, fillCart, resetDemo } from './fixtures/demo';
import { installAndSetUpShop } from './fixtures/shop';
import { shopDryRun } from './fixtures/shop-run';

test('E2E-07 shop-reorder dry run with the cdp driver', async ({ ext, panel, context, downloads }) => {
  await resetDemo(context, { layout: 'v1' });
  await fillCart(context);
  await installAndSetUpShop(ext, panel, { permissions: ['act.driver.cdp'] });

  await panel.goto(ext.url('/library/shop-reorder'));
  await panel.getByLabel('Chrome automation mode (shows a banner while it runs)').click();   // controlled: checks once saved
  await expect.poll(async () => (await ext.installed())['shop-reorder']?.driver).toBe('cdp');
  await expect(panel.getByLabel('Chrome automation mode (shows a banner while it runs)')).toBeChecked();

  await ext.spyDebugger();
  const before = (await demoState(context)).cart.length;
  await shopDryRun(ext, panel, context);

  // The clicks and typing went through chrome.debugger input events.
  const cdp = await ext.debuggerCalls();
  expect(cdp).toContain('attach');
  expect(cdp.filter((m) => m === 'Input.dispatchMouseEvent').length).toBeGreaterThanOrEqual(2);
  expect(cdp.some((m) => m === 'Input.insertText' || m === 'Input.dispatchKeyEvent')).toBe(true);
  const after = await demoState(context);
  expect(after.cart.length).toBeGreaterThan(before);                 // the kettle was added for real
  expect(after.orders).toEqual([]);                                   // the commit was not
  expect(downloads).toEqual([]);
});
