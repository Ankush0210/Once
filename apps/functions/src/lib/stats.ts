// Shared counter writes for `listings/{id}` stats and `listings/{id}/daily/{yyyymmdd}`.
import { dayKey, entitlementId } from '@once/store-client/types';
import { fail } from './errors';
import { FieldValue, type Firestore } from './admin';

const DAILY_FIELDS = ['runs', 'success', 'L0', 'L1', 'L2', 'installs'] as const;
export type DailyField = (typeof DAILY_FIELDS)[number];

export const dailyRef = (store: Firestore, recipeId: string, at = Date.now()) =>
  store.collection('listings').doc(recipeId).collection('daily').doc(dayKey(at));

/** Increments for a daily doc. Every field is written (0 when absent) so the doc always parses. */
export const dailyIncrements = (by: Partial<Record<DailyField, number>>) =>
  Object.fromEntries(DAILY_FIELDS.map((f) => [f, FieldValue.increment(by[f] ?? 0)]));

/**
 * Loads a listing the caller may use: published (or their own), and for a paid listing the caller is the
 * owner or holds an entitlement. Throws NOT_FOUND / NOT_ENTITLED.
 */
export async function usableListing(store: Firestore, uid: string, recipeId: string) {
  const listing = await store.collection('listings').doc(recipeId).get();
  const owner = listing.get('ownerUid') as string | undefined;
  if (!listing.exists || (listing.get('status') !== 'published' && owner !== uid)) {
    fail('NOT_FOUND', `No published listing "${recipeId}".`);
  }
  if (((listing.get('price.amount') as number | undefined) ?? 0) > 0 && owner !== uid) {
    const ent = await store.collection('entitlements').doc(entitlementId(uid, recipeId)).get();
    if (!ent.exists) fail('NOT_ENTITLED', 'This is a paid listing: buy it (test mode) first.');
  }
  return listing;
}
