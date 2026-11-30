// Contract tests: store-client ↔ functions types (TESTING §2).
import { describe, expect, it } from 'vitest';
import {
  CALLABLES, dayKey, entitlementId, httpsCodeFor, iconPath, ListingSchema, PublishRecipeRequestSchema, ReportRunRequestSchema,
  STORE_ERROR_CODES, StoreErrorDetailsSchema, SubmitReviewRequestSchema, VersionSchema,
} from '../src/types';
import { listingDoc, RECIPES, testReport, versionDoc } from './helpers';
import { toPlain } from '../src/reads';

describe('callable registry', () => {
  it('lists every callable in LLD §14.3', () => {
    expect(Object.keys(CALLABLES).sort()).toEqual([
      'adminAction', 'createTestOrder', 'demoControl', 'demoStore', 'getIconUploadUrl', 'publishRecipe', 'recordInstall',
      'replyReview', 'reportListing', 'reportRun', 'submitReview',
    ]);
  });

  it('demoStore takes one known action and nothing else', () => {
    const req = CALLABLES.demoStore.request;
    expect(req.safeParse({ action: 'grantSeller' }).success).toBe(true);
    expect(req.safeParse({ action: 'rankNow' }).success).toBe(true);
    expect(req.safeParse({ action: 'makeAdmin' }).success).toBe(false);
    expect(req.safeParse({ action: 'grantSeller', uid: 'someone-else' }).success).toBe(false);
  });

  it('a publish response may say which moderation reviewed the listing', () => {
    const base = { id: 'abc', version: '1.0.0', contentHash: 'a'.repeat(64), firstPublishedAt: 1 };
    const res = CALLABLES.publishRecipe.response;
    expect(res.safeParse(base).success).toBe(true);
    expect(res.parse({ ...base, moderation: { source: 'gemini', model: 'm' } }).moderation).toEqual({ source: 'gemini', model: 'm' });
    expect(res.safeParse({ ...base, moderation: { source: 'someone' } }).success).toBe(false);
  });

  it('accepts both LLD example recipes in a publish request', () => {
    for (const recipe of Object.values(RECIPES)) {
      const r = PublishRecipeRequestSchema.safeParse({
        recipe,
        listing: { title: recipe.title, description: recipe.description.slice(0, 400), category: recipe.category, tags: [], price: { amount: 0, currency: 'USD' }, changelog: '' },
        testReport: testReport(recipe),
      });
      expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    }
  });

  it('rejects unknown publish fields, bad prices and too many tags', () => {
    const base = {
      recipe: RECIPES.priceStockAlert,
      listing: { title: 't', description: 'd', category: 'shopping', tags: [], price: { amount: 0, currency: 'USD' }, changelog: '' },
      testReport: testReport(),
    };
    expect(PublishRecipeRequestSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(PublishRecipeRequestSchema.safeParse({ ...base, listing: { ...base.listing, price: { amount: 1.5, currency: 'USD' } } }).success).toBe(false);
    expect(PublishRecipeRequestSchema.safeParse({ ...base, listing: { ...base.listing, price: { amount: 100, currency: 'EUR' } } }).success).toBe(false);
    expect(PublishRecipeRequestSchema.safeParse({ ...base, listing: { ...base.listing, tags: ['a', 'b', 'c', 'd', 'e', 'f'] } }).success).toBe(false);
  });

  it('reportRun is counts only', () => {
    const run = { recipeId: 'abc', version: '1.0.0', ok: true, levels: { L0: 1, L1: 0, L2: 0 }, ms: 10 };
    expect(ReportRunRequestSchema.safeParse(run).success).toBe(true);
    for (const extra of [{ text: 'page text' }, { outputs: {} }, { error: 'x' }, { url: 'https://x' }]) {
      expect(ReportRunRequestSchema.safeParse({ ...run, ...extra }).success).toBe(false);
    }
    expect(ReportRunRequestSchema.safeParse({ ...run, levels: { L0: -1, L1: 0, L2: 0 } }).success).toBe(false);
  });

  it('reviews: rating 1..5 integer, text ≤ 1000', () => {
    expect(SubmitReviewRequestSchema.safeParse({ recipeId: 'abc', rating: 5, text: 'x'.repeat(1000) }).success).toBe(true);
    expect(SubmitReviewRequestSchema.safeParse({ recipeId: 'abc', rating: 0, text: '' }).success).toBe(false);
    expect(SubmitReviewRequestSchema.safeParse({ recipeId: 'abc', rating: 4.5, text: '' }).success).toBe(false);
    expect(SubmitReviewRequestSchema.safeParse({ recipeId: 'abc', rating: 5, text: 'x'.repeat(1001) }).success).toBe(false);
  });
});

describe('documents', () => {
  it('listing and version docs parse after Timestamp conversion', () => {
    expect(ListingSchema.safeParse({ ...(toPlain(listingDoc()) as object), id: 'abc' }).success).toBe(true);
    expect(VersionSchema.safeParse({ ...(toPlain(versionDoc(RECIPES.shopReorder)) as object), version: '1.0.0' }).success).toBe(true);
  });

  it('listing defaults for counters a fresh doc may lack', () => {
    const { stats: _s, rating: _r, rankScore: _k, trending7d: _t, searchTokens: _q, ...fresh } = toPlain(listingDoc()) as Record<string, unknown>;
    const r = ListingSchema.parse({ ...fresh, id: 'abc' });
    expect(r).toMatchObject({ rating: { count: 0, sum: 0 }, rankScore: 0, trending7d: 0, searchTokens: [], stats: { installs: 0 } });
  });
});

describe('errors and ids', () => {
  it('every StoreErrorCode has a callable code and round-trips through details', () => {
    const valid = ['invalid-argument', 'unauthenticated', 'permission-denied', 'not-found', 'already-exists', 'resource-exhausted', 'failed-precondition', 'unavailable', 'internal'];
    for (const code of STORE_ERROR_CODES) {
      expect(valid).toContain(httpsCodeFor(code));
      expect(StoreErrorDetailsSchema.parse({ code }).code).toBe(code);
    }
    expect(httpsCodeFor('NOT_ENTITLED')).toBe('permission-denied');
    expect(httpsCodeFor('DUPLICATE')).toBe('already-exists');
    expect(httpsCodeFor('RATE_LIMITED')).toBe('resource-exhausted');
  });

  it('id helpers match the Firestore layout', () => {
    expect(entitlementId('bob', 'shop-reorder')).toBe('bob_shop-reorder');
    expect(dayKey(Date.UTC(2026, 10, 28, 23, 59))).toBe('20261128');
    expect(iconPath('shop-reorder')).toBe('icons/shop-reorder.png');
  });
});
