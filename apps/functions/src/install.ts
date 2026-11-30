// recordInstall (card C6, LLD §14.3): entitlement check for paid listings, then the install counters.
// An install counts once per account and listing (marker `installMarks/{uid}_{recipeId}`), and the
// owner's own installs never count, so nobody can inflate installs (popularity, `trusted`) by repeating it.
// The creator's profile total moves with it, so it is current between hourly rankListings passes.
import { CALLABLES } from '@once/store-client/types';
import { db, FieldValue } from './lib/admin';
import { fail } from './lib/errors';
import { callable } from './lib/guards';
import { dailyIncrements, dailyRef, usableListing } from './lib/stats';

export const installMarkId = (uid: string, recipeId: string): string => `${uid}_${recipeId}`;

export const recordInstall = callable(
  { name: 'recordInstall', schema: CALLABLES.recordInstall.request },
  async ({ data, caller }): Promise<{ ok: true }> => {
    const store = db();
    const listing = await usableListing(store, caller.uid, data.recipeId);
    const version = await listing.ref.collection('versions').doc(data.version).get();
    if (!version.exists) fail('NOT_FOUND', `Version ${data.version} of "${data.recipeId}" does not exist.`);
    if (listing.get('ownerUid') === caller.uid) return { ok: true };

    const markRef = store.collection('installMarks').doc(installMarkId(caller.uid, data.recipeId));
    const ownerRef = store.collection('users').doc(listing.get('ownerUid') as string);
    await store.runTransaction(async (tx) => {
      const [mark, owner] = await Promise.all([tx.get(markRef), tx.get(ownerRef)]);
      if (mark.exists) return;
      // Only an existing profile: a partial one would not parse as a UserProfile.
      if (owner.exists) tx.update(ownerRef, { 'stats.installs': FieldValue.increment(1) });
      tx.set(markRef, { uid: caller.uid, recipeId: data.recipeId, version: data.version, at: FieldValue.serverTimestamp() });
      tx.update(listing.ref, { 'stats.installs': FieldValue.increment(1) });
      tx.set(dailyRef(store, data.recipeId), dailyIncrements({ installs: 1 }), { merge: true });
    });
    return { ok: true };
  },
);
