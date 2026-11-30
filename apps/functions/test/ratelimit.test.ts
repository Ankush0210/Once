import { describe, expect, it } from 'vitest';
import { hitRateLimit, RATE_LIMITS, rateLimitDocId } from '../src/lib/ratelimit';
import { storeCodeOf } from '../src/lib/errors';
import { fakeDb } from './fake-db';

const HOUR = 3_600_000;
const limit = { max: 3, windowMs: HOUR };

describe('hitRateLimit', () => {
  it('allows max calls per window, then RATE_LIMITED', async () => {
    const { db, docs } = fakeDb();
    const now = 10 * HOUR + 5;
    for (let i = 0; i < 3; i++) await hitRateLimit(db, 'u1', 'fn', limit, now);
    expect(docs.get(`ratelimits/${rateLimitDocId('u1', 'fn', limit, now)}`)).toMatchObject({ count: 3 });
    const e = await hitRateLimit(db, 'u1', 'fn', limit, now).catch((x: unknown) => x);
    expect(storeCodeOf(e)).toBe('RATE_LIMITED');
    expect((e as { code: string }).code).toBe('resource-exhausted');
  });

  it('counts per uid, per function and per window', async () => {
    const { db } = fakeDb();
    const now = 10 * HOUR;
    for (let i = 0; i < 3; i++) await hitRateLimit(db, 'u1', 'fn', limit, now);
    await expect(hitRateLimit(db, 'u2', 'fn', limit, now)).resolves.toBeUndefined();
    await expect(hitRateLimit(db, 'u1', 'other', limit, now)).resolves.toBeUndefined();
    await expect(hitRateLimit(db, 'u1', 'fn', limit, now + HOUR)).resolves.toBeUndefined();
  });

  it('uses ratelimits/{uid}_{fn}_{window} ids', () => {
    expect(rateLimitDocId('abc', 'reportRun', { max: 1, windowMs: HOUR }, 3 * HOUR + 1)).toBe('abc_reportRun_3');
  });

  it('has the LLD §14.3 limits', () => {
    expect(RATE_LIMITS.publishRecipe).toEqual({ max: 10, windowMs: HOUR });
    expect(RATE_LIMITS.recordInstall).toEqual({ max: 50, windowMs: 24 * HOUR });
    expect(RATE_LIMITS.reportRun).toEqual({ max: 500, windowMs: 24 * HOUR });
    expect(RATE_LIMITS.submitReview).toEqual({ max: 20, windowMs: 24 * HOUR });
    expect(RATE_LIMITS.reportListing).toEqual({ max: 10, windowMs: 24 * HOUR });
  });
});
