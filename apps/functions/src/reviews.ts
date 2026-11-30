// submitReview and replyReview (card C7, LLD §14.3). One review per uid; the listing's rating aggregate
// changes in the same transaction, so an edited review never counts twice.
import { CALLABLES, runMarkId } from '@once/store-client/types';
import { db, FieldValue } from './lib/admin';
import { fail } from './lib/errors';
import { assertNotBanned, callable } from './lib/guards';

export const submitReview = callable(
  { name: 'submitReview', schema: CALLABLES.submitReview.request, auth: 'google' },
  async ({ data, caller }): Promise<{ ok: true }> => {
    const store = db();
    await assertNotBanned(store, caller.uid);
    const listingRef = store.collection('listings').doc(data.recipeId);
    const reviewRef = listingRef.collection('reviews').doc(caller.uid);
    const markRef = store.collection('runMarks').doc(runMarkId(caller.uid, data.recipeId));

    await store.runTransaction(async (tx) => {
      const [listing, review, mark] = await Promise.all([tx.get(listingRef), tx.get(reviewRef), tx.get(markRef)]);
      if (!listing.exists || listing.get('status') !== 'published') fail('NOT_FOUND', `No published listing "${data.recipeId}".`);
      // reportRun writes runMarks for owners too, so the owner check can't rely on the run gate.
      if (listing.get('ownerUid') === caller.uid) fail('PERMISSION_DENIED', "You can't review your own listing.");
      const runs = (mark.get('count') as number | undefined) ?? 0;
      if (runs < 1) fail('NO_VERIFIED_RUN', 'Run this recipe at least once before reviewing it.');

      const now = FieldValue.serverTimestamp();
      tx.set(reviewRef, {
        rating: data.rating,
        text: data.text,
        updatedAt: now,
        verifiedRuns: runs,
        ...(review.exists ? {} : { createdAt: now }),
      }, { merge: true });
      const old = review.get('rating') as number | undefined;
      tx.update(listingRef, old === undefined
        ? { 'rating.count': FieldValue.increment(1), 'rating.sum': FieldValue.increment(data.rating) }
        : { 'rating.sum': FieldValue.increment(data.rating - old) });
    });
    return { ok: true };
  },
);

export const replyReview = callable(
  { name: 'replyReview', schema: CALLABLES.replyReview.request },
  async ({ data, caller }): Promise<{ ok: true }> => {
    const store = db();
    await assertNotBanned(store, caller.uid);
    const listingRef = store.collection('listings').doc(data.recipeId);
    const reviewRef = listingRef.collection('reviews').doc(data.reviewerUid);
    const [listing, review] = await Promise.all([listingRef.get(), reviewRef.get()]);
    if (!listing.exists) fail('NOT_FOUND', `No listing "${data.recipeId}".`);
    if (listing.get('ownerUid') !== caller.uid) fail('PERMISSION_DENIED', 'Only the creator can reply to reviews.');
    if (!review.exists) fail('NOT_FOUND', 'That review does not exist.');
    await reviewRef.update({ reply: { text: data.text, at: FieldValue.serverTimestamp() } });
    return { ok: true };
  },
);
