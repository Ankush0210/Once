// E2E-19 (E2): the store home renders the seeded listings in its shelves: featured (Remote Config defaults locally),
// trending (by the seeded 7-day activity), new and "no model most days" (seeded badges with at least half of the
// measured runs at L0), plus browse by kind and categories. Every card shows its badge's level share. Browsing runs
// nothing.
import { expect, storeReady, test } from './fixtures/extension';
import { expectNoRuns, expectNoSideEffects } from './fixtures/effects';
import { listIds, listing, type ListingDoc } from './fixtures/store';

/** Home shelf size and the "no model most days" threshold (apps/extension store Home.tsx, search-filters.ts). */
const SHELF_SIZE = 12;
const NO_MODEL_MIN = 0.5;

interface Ranked extends ListingDoc { rankScore: number; trending7d: number; badge?: ListingDoc['badge'] & { levelShare?: { L0: number; L1: number; L2: number } } }

const noModelShare = (l: Ranked) => {
  const s = l.badge?.levelShare;
  const total = s ? s.L0 + s.L1 + s.L2 : 0;
  return s && total > 0 ? s.L0 / total : 0;
};
const shareText = (s: { L0: number; L1: number; L2: number }) => {
  const total = s.L0 + s.L1 + s.L2;
  const p = (n: number) => `${Math.round((n / total) * 100)}%`;
  return `No model ${p(s.L0)} · On device ${p(s.L1)} · Cloud ${p(s.L2)}`;
};

const FEATURED = ['shop-reorder', 'price-stock-alert', 'page-watcher', 'bill-to-calendar', 'mail-to-ticket', 'polite-reply'];

test('E2E-19 store home shelves render seeded listings', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  const published: Record<string, string> = {};
  const docs: (Ranked & { id: string })[] = [];
  for (const id of await listIds('listings')) {
    const l = (await listing(id)) as Ranked | undefined;
    if (l?.status !== 'published') continue;
    published[id] = l.title;
    docs.push({ ...l, id });
  }
  for (const id of FEATURED) expect(published[id], `${id} is seeded`).toBeDefined();

  await panel.goto(ext.url('/store'));
  await expect(panel.getByRole('heading', { level: 1, name: 'Store' })).toBeVisible();
  const shelf = (id: string) => panel.locator(`section[data-shelf="${id}"]`);
  const titles = async (id: string) => (await shelf(id).locator('.once-listing__title').allTextContents()).map((t) => t.trim());

  // Featured: the Remote Config default ids, in order, each a card with a link to its listing page.
  await expect(shelf('featured').getByRole('heading', { name: 'Featured' })).toBeVisible();
  expect(await titles('featured')).toEqual(FEATURED.map((id) => published[id]));
  await expect(shelf('featured').getByRole('link', { name: published['shop-reorder']! })).toHaveAttribute('href', '#/store/l/shop-reorder');

  // New: seeded listings only, up to the shelf size.
  const newest = await titles('new');
  expect(newest.length).toBeGreaterThan(0);
  expect(newest.length).toBeLessThanOrEqual(12);
  for (const t of newest) expect(Object.values(published)).toContain(t);

  // Trending: by trending7d (seeded 7-day activity, distinct per listing), highest first, up to the shelf size.
  const byTrending = [...docs].sort((a, b) => b.trending7d - a.trending7d).slice(0, SHELF_SIZE);
  expect(byTrending[0]!.trending7d, 'seeded activity gives trending scores').toBeGreaterThan(0);
  expect(new Set(byTrending.map((l) => l.trending7d)).size, 'trending scores are distinct').toBe(byTrending.length);
  await expect(shelf('trending').getByRole('heading', { name: 'Trending this week' })).toBeVisible();
  expect(await titles('trending')).toEqual(byTrending.map((l) => l.title));

  // "No model most days": among the top-ranked listings, exactly those whose seeded badge has L0 >= half.
  const top = [...docs].sort((a, b) => b.rankScore - a.rankScore).slice(0, SHELF_SIZE);
  const noModel = top.filter((l) => noModelShare(l) >= NO_MODEL_MIN);
  expect(noModel.length, 'some seeded badge is mostly L0').toBeGreaterThan(0);
  expect(top.some((l) => l.badge?.levelShare && noModelShare(l) < NO_MODEL_MIN), 'some seeded badge is not').toBe(true);
  await expect(shelf('nomodel').getByRole('heading', { name: 'Runs with no model most days' })).toBeVisible();
  expect((await titles('nomodel')).sort()).toEqual(noModel.map((l) => l.title).sort());

  // Every card carries its kind and price, and its seeded badge's measured level share.
  const first = shelf('featured').locator('article.once-listing').first();
  await expect(first).toContainText(/Act|Watch|Transform/);
  await expect(first).toContainText(/Free|\$/);
  for (const l of noModel) {
    const card = shelf('nomodel').locator('article.once-listing').filter({ has: panel.getByRole('link', { name: l.title, exact: true }) });
    await expect(card).toContainText(shareText(l.badge!.levelShare!));
  }

  // Browse by kind and by category link to search.
  await expect(shelf('kinds').getByRole('link', { name: /Watch/ })).toHaveAttribute('href', '#/store/search?kind=watch');
  await expect(shelf('categories').getByRole('link', { name: 'Shopping' })).toHaveAttribute('href', '#/store/search?category=shopping');

  // A card opens its listing page.
  await shelf('featured').getByRole('link', { name: published['price-stock-alert']! }).click();
  await expect(panel.getByRole('heading', { level: 1, name: published['price-stock-alert']! })).toBeVisible();

  await expectNoRuns(ext);
  await expectNoSideEffects(ext, context, downloads);
});
