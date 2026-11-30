// Cards C10 and C11 on the emulator: the onListingWrite trigger, one rankAll pass over seeded stats, and
// the weekly re-test pass (fake Gemini and the local fallback).
import { beforeEach, describe, expect, it } from 'vitest';
import { ok } from '@once/spec';
import { dayKey, EMPTY_STATS } from '@once/store-client/types';
import { rankAll, rankScore } from '../../src/rank';
import { LOCAL_FALLBACK_NOTE, retestAll } from '../../src/retest';
import type { GeminiClient } from '../../src/lib/gemini';
import { fixture } from '../helpers';
import { adminDb, clearFirestore, emulatorsUp } from './env';
import { eventually, getDoc, seedListing, seedRunMark, seedUser } from './seed';

const DAY = 86_400_000;

describe.skipIf(!emulatorsUp)('onListingWrite on the emulator', () => {
  beforeEach(clearFirestore);

  it('builds searchTokens on create and rebuilds them when the title changes', async () => {
    await seedListing('kettle-watch', { owner: 'o1', extra: { title: 'Kettle price watch', description: 'Checks the kettle.', tags: ['Deals'] } });
    expect(await eventually(async () => (await getDoc('listings/kettle-watch'))?.searchTokens as string[] | undefined))
      .toEqual(['kettle', 'price', 'watch', 'check', 'deal']);
    await adminDb().doc('listings/kettle-watch').update({ title: 'Teapot watch' });
    expect(await eventually(async () => {
      const t = (await getDoc('listings/kettle-watch'))?.searchTokens as string[] | undefined;
      return t?.includes('teapot') ? t : undefined;
    })).toEqual(['teapot', 'watch', 'check', 'kettle', 'deal']);
  });
});

describe.skipIf(!emulatorsUp)('rankAll on the emulator', () => {
  beforeEach(clearFirestore);

  it('rebuilds 7-day stats, scores, trending and creator flags', async () => {
    const now = Date.now();
    const db = adminDb();
    const updatedAt = new Date(now - 30 * DAY);
    await seedUser('creator', { trusted: false });
    await seedUser('gone-creator', { trusted: true, sellerEligible: true, stats: { listings: 1, installs: 80, ratingAvg: 5 } });
    await seedListing('alpha', { owner: 'creator', extra: { updatedAt, stats: { ...EMPTY_STATS, installs: 40 }, rating: { count: 4, sum: 18 }, badge: { passRate: 0.9 } } });
    await seedListing('beta', { owner: 'creator', extra: { updatedAt, stats: { ...EMPTY_STATS, installs: 20 }, rating: { count: 2, sum: 8 } } });
    await seedListing('gone', { owner: 'gone-creator', status: 'removed', extra: { updatedAt } });
    await db.doc(`listings/alpha/daily/${dayKey(now)}`).set({ runs: 6, success: 5, L0: 4, L1: 1, L2: 1, installs: 0 });
    await db.doc(`listings/alpha/daily/${dayKey(now - 3 * DAY)}`).set({ runs: 4, success: 3, L0: 2, L1: 1, L2: 1, installs: 0 });
    await db.doc(`listings/alpha/daily/${dayKey(now - 9 * DAY)}`).set({ runs: 100, success: 100, L0: 0, L1: 0, L2: 100, installs: 0 });
    for (let i = 0; i < 5; i++) await seedRunMark(`runner-${i}`, 'alpha', 1, new Date(now - DAY));
    await seedRunMark('old-runner', 'alpha', 3, new Date(now - 10 * DAY));
    await seedRunMark('creator', 'alpha', 50, new Date(now)); // the owner's own runs verify nothing

    const google = new Set(['creator']);
    expect(await rankAll(db, now, { minVerifiedRuns: 8, isGoogle: async (uid) => google.has(uid) })).toEqual({ listings: 3, users: 2 });

    const alpha = await getDoc('listings/alpha');
    const stats = { ...EMPTY_STATS, installs: 40, activeUsers7d: 6, runs7d: 10, success7d: 8, L0_7d: 6, L1_7d: 2, L2_7d: 2 };
    expect(alpha?.stats).toEqual(stats);
    expect(alpha?.trending7d).toBe(8);
    expect(alpha?.rankScore).toBeCloseTo(rankScore({ stats, rating: { count: 4, sum: 18 }, updatedAt: updatedAt.getTime() }, now), 9);
    expect((await getDoc('listings/beta'))?.stats).toMatchObject({ runs7d: 0, activeUsers7d: 0 });

    // 60 installs, rating 26/6 = 4.33, but 2 listings → trusted; verified runs 5 + 3 = 8 ≥ 8 → seller.
    expect(await getDoc('users/creator')).toMatchObject({ trusted: true, sellerEligible: true, stats: { listings: 2, installs: 60 } });
    expect((await getDoc('users/creator'))?.stats.ratingAvg).toBeCloseTo(26 / 6, 9);
    // No published listing left → flags cleared.
    expect(await getDoc('users/gone-creator')).toMatchObject({ trusted: false, sellerEligible: false, stats: { listings: 0 } });

    google.clear();
    await rankAll(db, now, { minVerifiedRuns: 8, isGoogle: async () => false });
    expect(await getDoc('users/creator')).toMatchObject({ sellerEligible: false });
  });
});

describe.skipIf(!emulatorsUp)('retestAll on the emulator', () => {
  beforeEach(clearFirestore);

  const seedData = async (id: string, rank: number, kind = 'watch') => {
    const recipe = { ...fixture('price-stock-alert'), id };
    await seedListing(id, {
      owner: 'creator', kind, extra: { rankScore: rank, badge: { passRate: 1, n: 2 } },
      version: {
        recipe,
        testCases: [12.5, 30].map((p, i) => ({ id: `c${i}`, name: `Case ${i}`, kind: 'data', source: { text: `Kettle. Now ${p}. In stock.` } })),
      },
    });
  };

  it('flips badge.stale when the fresh pass rate drops, skipping act listings', async () => {
    await seedData('good-watch', 0.9);
    await seedData('act-one', 0.8, 'act');
    let calls = 0;
    const wrong: GeminiClient = { model: 'fake-gemini', generateJson: async () => { calls += 1; return ok({ json: { price: 999, inStock: true }, raw: '', ms: 1 }); } };
    expect(await retestAll(adminDb(), wrong)).toEqual({ checked: 1, stale: 1 });
    expect(calls).toBe(2);
    expect(await getDoc('listings/good-watch')).toMatchObject({ badge: { stale: true, passRate: 1 }, retest: { source: 'gemini', passRate: 0 } });
    expect((await getDoc('listings/act-one'))?.retest).toBeUndefined();
  });

  it('without Gemini only re-validates and labels the result', async () => {
    await seedData('good-watch', 0.9);
    expect(await retestAll(adminDb(), undefined)).toEqual({ checked: 1, stale: 0 });
    const listing = await getDoc('listings/good-watch');
    expect(listing?.retest).toMatchObject({ source: 'local fallback', note: LOCAL_FALLBACK_NOTE, valid: true });
    expect(listing?.badge.stale).toBeUndefined();
  });
});
