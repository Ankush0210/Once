// E2E-19b (E3): searching "price" finds the price alert; the price filter keeps free listings and hides it when
// "paid" is chosen. Filters live in the URL. Searching runs nothing.
import { expect, storeReady, test } from './fixtures/extension';
import { expectNoRuns, expectNoSideEffects } from './fixtures/effects';

test('E2E-19b search "price" finds the alert; free filter works', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  await panel.goto(ext.url('/store'));
  await panel.getByRole('searchbox', { name: 'Search automations' }).fill('price');
  await panel.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(panel).toHaveURL(/#\/store\/search\?q=price$/);

  const results = panel.locator('#results');
  const titles = () => results.locator('.once-listing__title').allTextContents();
  await expect(results.getByRole('link', { name: 'Price and stock alert' })).toBeVisible();
  const all = await titles();

  // Free: the alert (free) stays; nothing paid is shown.
  await panel.getByLabel('Price', { exact: true }).selectOption('free');
  await expect(panel).toHaveURL(/price=free/);
  await expect(results.getByRole('link', { name: 'Price and stock alert' })).toBeVisible();
  const free = await titles();
  expect(free.length).toBeGreaterThan(0);
  expect(free.length).toBeLessThanOrEqual(all.length);
  for (const card of await results.locator('article.once-listing').all()) await expect(card).toContainText('Free');

  // Paid: the free alert disappears.
  await panel.getByLabel('Price', { exact: true }).selectOption('paid');
  await expect(panel).toHaveURL(/price=paid/);
  await expect(results.getByRole('link', { name: 'Price and stock alert' })).toHaveCount(0);

  // Without words, the paid filter shows the one paid seeded listing; the state survives a reload.
  await panel.goto(ext.url('/store/search?price=paid'));
  await expect(results.getByRole('link', { name: 'Receipt to expense' })).toBeVisible();
  await panel.reload();
  await expect(panel.getByLabel('Price', { exact: true })).toHaveValue('paid');
  await expect(results.getByRole('link', { name: 'Receipt to expense' })).toBeVisible();
  await panel.goto(ext.url('/store/search?price=free'));
  await expect(results.locator('#result-count')).toHaveText(/\d+ results?/);
  await expect(results.getByRole('link', { name: 'Receipt to expense' })).toHaveCount(0);
  await expect(results.getByRole('link', { name: 'Price and stock alert' })).toBeVisible();

  await expectNoRuns(ext);
  await expectNoSideEffects(ext, context, downloads);
});
