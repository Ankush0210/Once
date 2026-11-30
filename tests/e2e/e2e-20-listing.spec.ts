// E2E-20 (E4): every listing section renders for shop-reorder (steps with level and risk, sites, permissions in
// plain words, measured badge, versions, provenance with the short hash, reviews) and Remix opens the Studio with a
// draft whose parent is the listing version. Nothing runs.
import { expect, storeReady, test } from './fixtures/extension';
import { expectNoRuns, expectNoSideEffects } from './fixtures/effects';
import { listing } from './fixtures/store';

test('E2E-20 listing page sections for shop-reorder; Remix opens Studio', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  const doc = (await listing('shop-reorder'))!;
  expect(doc.status).toBe('published');

  await panel.goto(ext.url('/store/l/shop-reorder'));
  await expect(panel.getByRole('heading', { level: 1, name: 'Reorder my usual items' })).toBeVisible();
  await expect(panel.getByText(`by ${doc.authorName}`, { exact: false })).toBeVisible();
  const section = (s: string) => panel.locator(`section[data-section="${s}"]`);
  for (const s of ['what', 'where', 'permissions', 'measured', 'versions', 'provenance', 'reviews']) await expect(section(s)).toBeVisible();

  // Steps with level and risk; the commit step ("Place order") is marked as asking first.
  const diagram = section('what').getByRole('img');
  await expect(diagram).toHaveAttribute('aria-label', /steps\. 1\. /);
  const label = (await diagram.getAttribute('aria-label'))!;
  expect(label).toMatch(/order[^;]*Asks first/i);

  await expect(section('where')).toContainText('When you run it');
  await expect(section('where')).toContainText('http://localhost:5174/demo/shop*');
  await expect(section('permissions').locator('li').first()).toBeVisible();
  await expect(section('measured')).toContainText(/Passed \d+% of \d+ tests/);
  await expect(section('versions')).toContainText(`Latest: ${doc.latestVersion}`);
  await expect(section('versions')).toContainText(/Tested on \d+ cases/);
  await expect(section('provenance').locator('code')).toHaveText(doc.latestHash.slice(0, 12));
  await expect(section('provenance')).toContainText('Original: not a remix.');
  await expect(section('reviews')).toContainText('No reviews yet.');
  await expect(panel.getByRole('link', { name: 'Install', exact: true })).toHaveAttribute('href', '#/install/shop-reorder');
  await expect(panel.getByRole('button', { name: 'Report' })).toBeVisible();

  // Remix: a new draft with parent = this listing version, opened in the Studio.
  await panel.getByRole('button', { name: 'Remix in Studio' }).click();
  await expect(panel).toHaveURL(/#\/studio\/shop-reorder-remix\/build$/);
  await expect(panel.getByRole('navigation', { name: 'Studio' })).toBeVisible();
  const drafts = await ext.get<Record<string, { recipe: { id: string; version: string; steps: unknown[] }; parent?: { id: string; version: string } }>>('drafts');
  const draft = drafts?.['shop-reorder-remix'];
  expect(draft?.parent).toEqual({ id: 'shop-reorder', version: doc.latestVersion });
  expect(draft?.recipe).toMatchObject({ id: 'shop-reorder-remix', version: '0.1.0' });
  expect(draft!.recipe.steps.length).toBeGreaterThan(0);
  await panel.goto(ext.url('/studio'));
  await expect(panel.locator('li[data-draft="shop-reorder-remix"]')).toContainText(`Remix of shop-reorder ${doc.latestVersion}`);

  await expectNoRuns(ext);
  await expectNoSideEffects(ext, context, downloads);
});
