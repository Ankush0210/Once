// Card C7 done-when on the emulator: no runMark → denied, anonymous → denied, a second review updates
// (no double count), a non-owner reply → denied.
import { beforeEach, describe, expect, it } from 'vitest';
import { ReviewSchema } from '@once/store-client/types';
import { adminDb, anonymousUser, call, clearFirestore, emulatorsUp, googleUser, plain, type TestUser } from './env';
import { getDoc, seedListing, seedRunMark, seedUser } from './seed';

const ID = 'page-watcher';
const review = (rating: number, text = 'Works well for me.') => ({ recipeId: ID, rating, text });

describe.skipIf(!emulatorsUp)('submitReview and replyReview on the emulator', () => {
  let owner: TestUser;
  let reviewer: TestUser;
  beforeEach(async () => {
    await clearFirestore();
    [owner, reviewer] = await Promise.all([googleUser('Owner'), googleUser('Reviewer')]);
    await seedListing(ID, { owner: owner.uid });
  });

  it('denies a review without a verified run', async () => {
    expect(await call('submitReview', review(5), { user: reviewer })).toMatchObject({ ok: false, status: 'FAILED_PRECONDITION', code: 'NO_VERIFIED_RUN' });
    expect((await adminDb().doc(`listings/${ID}/reviews/${reviewer.uid}`).get()).exists).toBe(false);
  });

  it('denies anonymous accounts', async () => {
    const anon = await anonymousUser();
    await seedRunMark(anon.uid, ID);
    expect(await call('submitReview', review(5), { user: anon })).toMatchObject({ ok: false, code: 'GOOGLE_REQUIRED' });
  });

  it('denies the owner reviewing their own listing, and unknown or unpublished listings', async () => {
    await seedRunMark(owner.uid, ID);
    expect(await call('submitReview', review(5), { user: owner })).toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });
    await seedListing('gone-recipe', { owner: owner.uid, status: 'removed' });
    await seedRunMark(reviewer.uid, 'gone-recipe');
    expect(await call('submitReview', { ...review(4), recipeId: 'gone-recipe' }, { user: reviewer })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('upserts one review per uid and updates the aggregate without double counting', async () => {
    await seedRunMark(reviewer.uid, ID, 3);
    expect(await call('submitReview', review(4), { user: reviewer })).toEqual({ ok: true, result: { ok: true } });
    expect(await getDoc(`listings/${ID}`)).toMatchObject({ rating: { count: 1, sum: 4 } });
    const first = await getDoc(`listings/${ID}/reviews/${reviewer.uid}`);

    expect(await call('submitReview', review(2, 'Broke after the update.'), { user: reviewer })).toMatchObject({ ok: true });
    expect(await getDoc(`listings/${ID}`)).toMatchObject({ rating: { count: 1, sum: 2 } });
    const second = await getDoc(`listings/${ID}/reviews/${reviewer.uid}`);
    expect(ReviewSchema.parse({ uid: reviewer.uid, ...(plain(second) as object) })).toMatchObject({ rating: 2, text: 'Broke after the update.', verifiedRuns: 3 });
    expect(second?.createdAt).toEqual(first?.createdAt);

    const other = await googleUser('Second reviewer');
    await seedRunMark(other.uid, ID);
    expect(await call('submitReview', review(5), { user: other })).toMatchObject({ ok: true });
    expect(await getDoc(`listings/${ID}`)).toMatchObject({ rating: { count: 2, sum: 7 } });
  });

  it('rejects bad ratings and banned accounts', async () => {
    await seedRunMark(reviewer.uid, ID);
    expect(await call('submitReview', review(6), { user: reviewer })).toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' });
    await seedUser(reviewer.uid, { banned: true });
    expect(await call('submitReview', review(5), { user: reviewer })).toMatchObject({ ok: false, code: 'BANNED' });
  });

  it('lets only the owner reply', async () => {
    await seedRunMark(reviewer.uid, ID);
    await call('submitReview', review(3), { user: reviewer });
    const reply = { recipeId: ID, reviewerUid: reviewer.uid, text: 'Thanks, fixed in 1.0.1.' };

    expect(await call('replyReview', reply, { user: reviewer })).toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });
    expect(await call('replyReview', reply, { user: await anonymousUser() })).toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });
    expect(await call('replyReview', { ...reply, reviewerUid: 'nobody' }, { user: owner })).toMatchObject({ ok: false, code: 'NOT_FOUND' });

    expect(await call('replyReview', reply, { user: owner })).toEqual({ ok: true, result: { ok: true } });
    const parsed = ReviewSchema.parse({ uid: reviewer.uid, ...(plain(await getDoc(`listings/${ID}/reviews/${reviewer.uid}`)) as object) });
    expect(parsed.reply?.text).toBe('Thanks, fixed in 1.0.1.');
  });
});
