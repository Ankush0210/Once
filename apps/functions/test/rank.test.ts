// Card C10: the LLD §14.4 formula with hand-computed values, the flags and the 7-day sums.
import { describe, expect, it } from 'vitest';
import { EMPTY_STATS } from '@once/store-client/types';
import { isSellerEligible, isTrusted, rankScore, sevenDay, trending } from '../src/rank';

const DAY = 86_400_000;
const NOW = 1_764_000_000_000;

describe('rankScore', () => {
  it('matches a hand-computed listing', () => {
    // success .75*.3=.225 · local 80/100*.2=.16 · bayes (5*3.5+25)/10=4.25 → .85*.2=.17
    // retention 33/99*.1=.03333 · popularity log10(100)/4=.5*.1=.05 · recency e^-1*.1=.036788 · reports 0
    const stats = { ...EMPTY_STATS, installs: 99, activeUsers7d: 33, runs7d: 40, success7d: 30, L0_7d: 60, L1_7d: 20, L2_7d: 20 };
    expect(rankScore({ stats, rating: { count: 5, sum: 25 }, updatedAt: NOW - 30 * DAY }, NOW)).toBeCloseTo(0.6751212, 6);
  });

  it('gives a brand-new empty listing only the prior rating and recency', () => {
    // bayes 3.5/5*.2=.14 + recency 1*.1 = .24
    expect(rankScore({ stats: EMPTY_STATS, rating: { count: 0, sum: 0 }, updatedAt: NOW }, NOW)).toBeCloseTo(0.24, 9);
  });

  it('caps the report penalty at 0.5 and popularity and retention at 1', () => {
    // installs 10, reports 20: .14 + .1 + log10(11)/4*.1 (.0260348) - .5
    expect(rankScore({ stats: { ...EMPTY_STATS, installs: 10, reports: 20 }, rating: { count: 0, sum: 0 }, updatedAt: NOW }, NOW))
      .toBeCloseTo(-0.2339652, 6);
    // installs 20000 (popularity capped at 1 → .1), activeUsers 30000 (retention capped at 1 → .1)
    const big = { ...EMPTY_STATS, installs: 20_000, activeUsers7d: 30_000 };
    expect(rankScore({ stats: big, rating: { count: 0, sum: 0 }, updatedAt: NOW }, NOW)).toBeCloseTo(0.44, 9);
  });

  it('does not reward an updatedAt in the future', () => {
    expect(rankScore({ stats: EMPTY_STATS, rating: { count: 0, sum: 0 }, updatedAt: NOW + 5 * DAY }, NOW)).toBeCloseTo(0.24, 9);
  });
});

describe('trending', () => {
  it('is runs7d times the success share', () => {
    expect(trending({ runs7d: 40, success7d: 30 })).toBe(30);
    expect(trending({ runs7d: 0, success7d: 0 })).toBe(0);
  });
});

describe('flags', () => {
  const trusted = { listings: 2, installs: 50, ratingAvg: 4.0, reports: 0 };

  it('trusted needs ≥ 2 listings, ≥ 50 installs, rating ≥ 4.0 and reportRate < 2%', () => {
    expect(isTrusted(trusted)).toBe(true);
    expect(isTrusted({ ...trusted, listings: 1 })).toBe(false);
    expect(isTrusted({ ...trusted, installs: 49 })).toBe(false);
    expect(isTrusted({ ...trusted, ratingAvg: 3.99 })).toBe(false);
    expect(isTrusted({ ...trusted, installs: 100, reports: 1 })).toBe(true); // 1%
    expect(isTrusted({ ...trusted, installs: 100, reports: 2 })).toBe(false); // 2%
  });

  it('sellerEligible needs Google and a free listing with enough verified runs at passRate ≥ 0.8', () => {
    expect(isSellerEligible(true, [{ verifiedRuns: 5, passRate: 0.8 }], 5)).toBe(true);
    expect(isSellerEligible(false, [{ verifiedRuns: 5, passRate: 0.8 }], 5)).toBe(false);
    expect(isSellerEligible(true, [{ verifiedRuns: 4, passRate: 1 }], 5)).toBe(false);
    expect(isSellerEligible(true, [{ verifiedRuns: 9, passRate: 0.79 }], 5)).toBe(false);
    expect(isSellerEligible(true, [], 5)).toBe(false);
  });
});

describe('sevenDay', () => {
  it('sums daily docs and ignores missing days and junk', () => {
    const days = [{ runs: 3, success: 2, L0: 4, L1: 1, L2: 1 }, undefined, { runs: 1, success: 1, L0: 1, L1: 0, L2: 'x' }];
    expect(sevenDay(days)).toEqual({ runs7d: 4, success7d: 3, L0_7d: 5, L1_7d: 1, L2_7d: 1 });
  });
});
