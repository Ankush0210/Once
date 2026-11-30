// Per-uid fixed-window rate limits (LLD §14.3), counted in Firestore docs `ratelimits/{uid}_{fn}_{window}`.
import type { Firestore } from 'firebase-admin/firestore';
import { fail } from './errors';

export interface RateLimit { max: number; windowMs: number }

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** LLD §14.3 where it gives a number; the others are our choice (deviation noted in the PR). */
export const RATE_LIMITS: Record<string, RateLimit | undefined> = {
  publishRecipe: { max: 10, windowMs: HOUR },
  recordInstall: { max: 50, windowMs: DAY },
  reportRun: { max: 500, windowMs: DAY },
  submitReview: { max: 20, windowMs: DAY },
  reportListing: { max: 10, windowMs: DAY },
  replyReview: { max: 50, windowMs: DAY },
  createTestOrder: { max: 20, windowMs: DAY },
  getIconUploadUrl: { max: 20, windowMs: HOUR },
  demoControl: { max: 300, windowMs: HOUR },
  demoStore: { max: 60, windowMs: HOUR }, // rankNow reads every listing
};

export const rateLimitDocId = (uid: string, fn: string, limit: RateLimit, now: number): string =>
  `${uid}_${fn}_${Math.floor(now / limit.windowMs)}`;

/** Counts one call; throws RATE_LIMITED once `max` calls were made in the current window. */
export async function hitRateLimit(db: Firestore, uid: string, fn: string, limit: RateLimit, now = Date.now()): Promise<void> {
  const ref = db.collection('ratelimits').doc(rateLimitDocId(uid, fn, limit, now));
  const allowed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const count = (snap.data()?.count as number | undefined) ?? 0;
    if (count >= limit.max) return false;
    // expiresAt lets a Firestore TTL policy clean old windows up.
    tx.set(ref, { count: count + 1, expiresAt: new Date((Math.floor(now / limit.windowMs) + 2) * limit.windowMs) });
    return true;
  });
  if (!allowed) fail('RATE_LIMITED', `Too many ${fn} calls. Try again later.`, { max: limit.max, windowMs: limit.windowMs });
}
