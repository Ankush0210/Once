// E2E-06 (B5): shop-reorder dry run on Demo Shop v1 with the dom driver. Every target is found from the saved setup
// (L0), the run walks to checkout, and the commit is reported as "would click Place order", never clicked.
import { expect, test } from './fixtures/extension';
import { demoState, fillCart, resetDemo } from './fixtures/demo';
import { installAndSetUpShop } from './fixtures/shop';
import { shopDryRun } from './fixtures/shop-run';

test('E2E-06 shop-reorder dry run on Demo Shop v1: all targets L0; would click Place order', async ({ ext, panel, context, downloads }) => {
  await resetDemo(context, { layout: 'v1' });
  await fillCart(context);                              // checkout shows "Place order" only with items in the cart
  await installAndSetUpShop(ext, panel);
  await shopDryRun(ext, panel, context);
  expect(downloads).toEqual([]);
  expect((await demoState(context)).orders).toEqual([]);
});
