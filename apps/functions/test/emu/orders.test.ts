// Card C8 done-when on the emulator: createTestOrder is idempotent, always `mode: 'test'`, refuses free
// listings, and through the real firestore.rules the paid version becomes readable after purchase.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { setLogLevel } from 'firebase/firestore';
import { EntitlementSchema, entitlementId, OrderSchema } from '@once/store-client/types';
import { adminDb, anonymousUser, call, clearFirestore, emulatorsUp, googleUser, plain, type TestUser } from './env';
import { clientRead, getDoc, rulesEnv, seedListing } from './seed';

const PAID = 'paid-alert';

describe.skipIf(!emulatorsUp)('createTestOrder on the emulator', () => {
  let rules: RulesTestEnvironment;
  let seller: TestUser;
  let buyer: TestUser;
  beforeAll(async () => {
    setLogLevel('silent');
    rules = await rulesEnv();
  });
  afterAll(() => rules?.cleanup());
  beforeEach(async () => {
    await clearFirestore();
    [seller, buyer] = await Promise.all([googleUser('Seller'), googleUser('Buyer')]);
    await seedListing(PAID, { owner: seller.uid, price: 299 });
  });

  it('writes a test-mode order and the entitlement', async () => {
    const r = await call('createTestOrder', { recipeId: PAID }, { user: buyer });
    expect(r).toMatchObject({ ok: true, result: { created: true } });
    const orderId = r.ok ? (r.result as { orderId: string }).orderId : '';

    const order = OrderSchema.parse({ id: orderId, ...(plain(await getDoc(`orders/${orderId}`)) as object) });
    expect(order).toMatchObject({ buyerUid: buyer.uid, sellerUid: seller.uid, recipeId: PAID, amount: 299, currency: 'USD', mode: 'test', status: 'paid' });
    const ent = EntitlementSchema.parse(plain(await getDoc(`entitlements/${entitlementId(buyer.uid, PAID)}`)));
    expect(ent).toMatchObject({ uid: buyer.uid, recipeId: PAID, orderId });
  });

  it('is idempotent per (uid, recipeId)', async () => {
    const first = await call('createTestOrder', { recipeId: PAID }, { user: buyer });
    const again = await call('createTestOrder', { recipeId: PAID }, { user: buyer });
    expect(again).toEqual({ ok: true, result: { orderId: first.ok && (first.result as { orderId: string }).orderId, created: false } });
    expect((await adminDb().collection('orders').get()).size).toBe(1);
  });

  it('refuses free listings, own listings, unpublished listings and anonymous accounts', async () => {
    await seedListing('free-one', { owner: seller.uid });
    await seedListing('hidden-paid', { owner: seller.uid, price: 299, status: 'unlisted' });
    expect(await call('createTestOrder', { recipeId: 'free-one' }, { user: buyer })).toMatchObject({ ok: false, code: 'NOT_FOR_SALE' });
    expect(await call('createTestOrder', { recipeId: PAID }, { user: seller })).toMatchObject({ ok: false, code: 'NOT_FOR_SALE' });
    expect(await call('createTestOrder', { recipeId: 'hidden-paid' }, { user: buyer })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await call('createTestOrder', { recipeId: PAID }, { user: await anonymousUser() })).toMatchObject({ ok: false, code: 'GOOGLE_REQUIRED' });
    expect((await adminDb().collection('orders').get()).size).toBe(0);
  });

  it('makes the paid version readable to the buyer (rules), and only to the buyer', async () => {
    const version = (uid: string) => clientRead(rules, `listings/${PAID}/versions/1.0.0`, uid);
    await assertFails(version(buyer.uid));
    expect(await call('createTestOrder', { recipeId: PAID }, { user: buyer })).toMatchObject({ ok: true });
    await assertSucceeds(version(buyer.uid));
    await assertFails(version('someone-else'));
    // The buyer can also read their entitlement.
    await assertSucceeds(clientRead(rules, `entitlements/${entitlementId(buyer.uid, PAID)}`, buyer.uid));
  });
});
