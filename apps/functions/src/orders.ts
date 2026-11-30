// createTestOrder (card C8, LLD §14.3). Test mode only: no payment is taken, the order is always
// `mode: 'test'`. Idempotent per (uid, recipeId): the entitlement doc is the lock.
import { CALLABLES, entitlementId, type CreateTestOrderResponse } from '@once/store-client/types';
import { db, FieldValue } from './lib/admin';
import { fail } from './lib/errors';
import { assertNotBanned, callable } from './lib/guards';

export const createTestOrder = callable(
  { name: 'createTestOrder', schema: CALLABLES.createTestOrder.request, auth: 'google' },
  async ({ data, caller }): Promise<CreateTestOrderResponse> => {
    const store = db();
    await assertNotBanned(store, caller.uid);
    const listingRef = store.collection('listings').doc(data.recipeId);
    const entRef = store.collection('entitlements').doc(entitlementId(caller.uid, data.recipeId));

    return store.runTransaction(async (tx) => {
      const [listing, ent] = await Promise.all([tx.get(listingRef), tx.get(entRef)]);
      if (!listing.exists || listing.get('status') !== 'published') fail('NOT_FOUND', `No published listing "${data.recipeId}".`);
      const amount = (listing.get('price.amount') as number | undefined) ?? 0;
      if (amount <= 0) fail('NOT_FOR_SALE', 'This listing is free: install it directly.');
      const seller = listing.get('ownerUid') as string;
      if (seller === caller.uid) fail('NOT_FOR_SALE', 'You already own this listing.');
      if (ent.exists) return { orderId: ent.get('orderId') as string, created: false };

      const orderRef = store.collection('orders').doc();
      const now = FieldValue.serverTimestamp();
      tx.set(orderRef, {
        buyerUid: caller.uid, sellerUid: seller, recipeId: data.recipeId, amount, currency: 'USD',
        mode: 'test', status: 'paid', createdAt: now,
      });
      tx.set(entRef, { uid: caller.uid, recipeId: data.recipeId, orderId: orderRef.id, createdAt: now });
      return { orderId: orderRef.id, created: true };
    });
  },
);
