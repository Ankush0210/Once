// Seeded store data for tests: the two spec fixture recipes as listings, plus a paid one.
import { RecipeSchema, type Recipe } from '@once/spec';
import { EMPTY_STATS, type Listing, type Review, type UserProfile, type Version } from '@once/store-client';
import shopJson from '../../../packages/spec/test/fixtures/shop-reorder.json';
import priceJson from '../../../packages/spec/test/fixtures/price-stock-alert.json';

// The fixture's placeholder host doesn't validate; tests use the local demo shop (allowLocalhost).
export const shopRecipe: Recipe = RecipeSchema.parse({ ...shopJson, sites: ['http://localhost:5174/demo/shop/*'] });
export const priceRecipe: Recipe = RecipeSchema.parse(priceJson);

const hash = (c: string) => c.repeat(64);
const DAY = 86_400_000;
export const NOW = Date.UTC(2026, 10, 28);

function listingFor(r: Recipe, over: Partial<Listing> = {}): Listing {
  return {
    id: r.id, ownerUid: 'u-maker', authorName: 'Team Once', title: r.title, description: r.description,
    kind: r.kind, category: r.category, tags: [], trigger: r.trigger, permissions: r.permissions, sites: r.sites ?? [],
    price: { amount: 0, currency: 'USD' }, status: 'published', latestVersion: r.version,
    firstPublishedAt: NOW - 10 * DAY, updatedAt: NOW - DAY, firstHash: hash('a'), latestHash: hash('b'), structureHash: hash('c'),
    stats: { ...EMPTY_STATS, installs: 42 }, rating: { count: 2, sum: 9 }, rankScore: 0.5, trending7d: 3, searchTokens: [],
    ...over,
  };
}

export const shopListing = listingFor(shopRecipe, {
  tags: ['reorder'], setupCost: { L2Calls: 1 }, parent: { id: 'base-reorder', version: '1.0.0' },
  badge: { levelShare: { L0: 0.9, L1: 0.1, L2: 0 }, passRate: 0.92, measuredAt: NOW - 2 * DAY, model: 'gemini-nano', n: 12 },
});
export const priceListing = listingFor(priceRecipe, {
  tags: ['price', 'stock'], rankScore: 0.9,
  badge: { levelShare: { L0: 0.2, L1: 0.7, L2: 0.1 }, passRate: 0.8, measuredAt: NOW - 3 * DAY, model: 'gemini-nano', n: 10, stale: true },
});
export const paidListing = listingFor({ ...priceRecipe, id: 'portal-statement', title: 'Monthly statement saver', description: 'Downloads your monthly statement.' }, {
  price: { amount: 299, currency: 'USD' }, ownerUid: 'u-other', authorName: 'Statement Co', rankScore: 0.1,
});

export const LISTINGS = [shopListing, priceListing, paidListing];

export const versionOf = (r: Recipe, changelog = 'First release'): Version => ({
  version: r.version, recipe: r, contentHash: hash('b'), changelog, permissions: r.permissions, createdAt: NOW - DAY,
  testReport: { contentHash: hash('b'), n: 12, pass: 11, passRate: 11 / 12, levels: { L0: 10, L1: 2, L2: 0 } },
});

export const REVIEWS: Review[] = [
  { uid: 'u-1', rating: 5, text: 'Saves me ten minutes a week.', createdAt: NOW - DAY, updatedAt: NOW - DAY, verifiedRuns: 4, reply: { text: 'Thanks!', at: NOW } },
  { uid: 'u-2', rating: 4, text: 'Works on the new layout too.', createdAt: NOW - DAY, updatedAt: NOW - DAY, verifiedRuns: 1 },
];

export const MAKER: UserProfile = {
  uid: 'u-maker', displayName: 'Team Once', createdAt: NOW - 30 * DAY, roles: [], trusted: true, sellerEligible: true,
  stats: { listings: 2, installs: 84, ratingAvg: 4.5 },
};
