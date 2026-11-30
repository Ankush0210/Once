// E2E-12 (D6): a Studio draft autosaves and survives reloading the panel; a remix from the store becomes a draft
// whose parent is the listing version. Neither runs anything or calls a model.
import { expect, storeReady, test } from './fixtures/extension';
import { expectNoRuns, expectNoSideEffects } from './fixtures/effects';
import { listing } from './fixtures/store';

interface DraftJson { recipe: { id: string; title: string; version: string }; parent?: { id: string; version: string }; brief?: { description?: string }; source?: string }
const DESC = 'Every morning, check the product page and tell me when the price drops below $20.';

test('E2E-12 Studio draft persists across reloads; Remix sets parent', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store (for the remix)');
  const drafts = async () => (await ext.get<Record<string, DraftJson>>('drafts')) ?? {};

  // A new draft from a description: the brief autosaves.
  await panel.goto(ext.url('/studio'));
  await expect(panel.getByText('No drafts yet')).toBeVisible();
  await panel.getByRole('button', { name: 'Describe it' }).click();
  await expect(panel).toHaveURL(/#\/studio\/my-recipe\/build$/);
  const desc = panel.getByLabel('What should the recipe do?');
  await expect(desc).toBeFocused();
  await desc.fill(DESC);
  await expect.poll(async () => (await drafts())['my-recipe']?.brief?.description).toBe(DESC);
  expect((await drafts())['my-recipe']).toMatchObject({ source: 'describe', recipe: { id: 'my-recipe', title: 'Untitled recipe' } });

  // Reload: still there, in the Build tab and in the drafts list.
  await panel.reload();
  await expect(panel.getByLabel('What should the recipe do?')).toHaveValue(DESC);
  await panel.getByRole('link', { name: 'Drafts' }).click();
  const row = panel.locator('li[data-draft="my-recipe"]');
  await expect(row).toContainText('Untitled recipe');
  await expect(row).toContainText('transform · 1 steps');
  await panel.reload();
  await expect(panel.locator('li[data-draft="my-recipe"]')).toBeVisible();

  // Remix from the store: the copy gets a fresh id and version, and its parent is the listing version.
  const latest = (await listing('price-stock-alert'))!.latestVersion;
  await panel.getByRole('button', { name: 'Remix from the store' }).click();
  await panel.getByLabel('Listing id or store link').fill('http://localhost/#/store/l/price-stock-alert');
  await panel.getByRole('button', { name: 'Copy into a draft' }).click();
  await expect(panel).toHaveURL(/#\/studio\/price-stock-alert-remix\/edit$/);
  await expect(panel.getByText('Remix of Price and stock alert saved as a draft.')).toBeVisible();
  const remix = (await drafts())['price-stock-alert-remix'];
  expect(remix).toMatchObject({ parent: { id: 'price-stock-alert', version: latest }, recipe: { id: 'price-stock-alert-remix', version: '0.1.0', title: 'Price and stock alert' } });

  await panel.reload();
  await panel.goto(ext.url('/studio'));
  await expect(panel.locator('li[data-draft="price-stock-alert-remix"]')).toContainText(`Remix of price-stock-alert ${latest}`);
  await expect(panel.locator('li[data-draft="my-recipe"]')).toBeVisible();
  expect(Object.keys(await drafts()).sort()).toEqual(['my-recipe', 'price-stock-alert-remix']);

  await expectNoRuns(ext);
  await expectNoSideEffects(ext, context, downloads);
});
