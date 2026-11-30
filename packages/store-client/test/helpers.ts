import priceStockAlert from '../../spec/test/fixtures/price-stock-alert.json';
import shopReorder from '../../spec/test/fixtures/shop-reorder.json';
import type { Recipe, TestReport } from '@once/spec';

export const H = 'a'.repeat(64);
export const H2 = 'b'.repeat(64);
export const RECIPES = { priceStockAlert: priceStockAlert as unknown as Recipe, shopReorder: shopReorder as unknown as Recipe };

/** A listing doc as functions write it (timestamps are Firestore Timestamp-like). */
export function listingDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ownerUid: 'alice', authorName: 'Demo creator', title: 'Price and stock alert',
    description: 'Tells you when the price drops.', kind: 'watch', category: 'shopping', tags: ['price'],
    trigger: { type: 'manual' }, permissions: ['net.fetch'], sites: [], price: { amount: 0, currency: 'USD' },
    status: 'published', latestVersion: '1.0.0', firstPublishedAt: { toMillis: () => 1000 }, updatedAt: { toMillis: () => 2000 },
    firstHash: H, latestHash: H, structureHash: H2,
    stats: { installs: 1, activeUsers7d: 1, runs7d: 3, success7d: 3, L0_7d: 2, L1_7d: 1, L2_7d: 0, reports: 0 },
    rating: { count: 0, sum: 0 }, rankScore: 0.5, trending7d: 3, searchTokens: ['price', 'stock', 'alert'],
    ...over,
  };
}

export function versionDoc(recipe: Recipe = RECIPES.priceStockAlert): Record<string, unknown> {
  return {
    recipe, contentHash: H, changelog: 'First version', permissions: recipe.permissions, createdAt: { toMillis: () => 1000 },
    testReport: { contentHash: H, n: 10, pass: 9, passRate: 0.9, levels: { L0: 5, L1: 4, L2: 1 } },
  };
}

export function testReport(recipe: Recipe = RECIPES.priceStockAlert): TestReport {
  return {
    id: recipe.id, version: recipe.version, n: 1, levels: { L0: 1, L1: 0, L2: 0 }, pass: 1, medianMs: { L0: 5 },
    cases: [{ id: 'c1', pass: true, levels: { fetch: 'code' }, failedChecks: [], ms: 5 }], contentHash: H,
  };
}
