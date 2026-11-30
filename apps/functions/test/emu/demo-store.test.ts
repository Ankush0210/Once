// demoStore on the emulator: a local creator can sell without hours of real verified runs, the grant
// survives a ranking pass, and rankNow ranks a fresh install the scheduler would only rank an hour later.
import { beforeEach, describe, expect, it } from 'vitest';
import { UserProfileSchema } from '@once/store-client/types';
import { fixture, publishRequest } from '../helpers';
import { adminDb, anonymousUser, call, clearFirestore, emulatorsUp, googleUser, plain } from './env';
import { getDoc, seedListing } from './seed';

describe.skipIf(!emulatorsUp)('demoStore on the emulator', () => {
  beforeEach(clearFirestore);

  it('grants selling to the Google caller only, creating a full profile, and a paid publish then works', async () => {
    const anon = await anonymousUser();
    expect(await call('demoStore', { action: 'grantSeller' }, { user: anon })).toMatchObject({ ok: false, code: 'GOOGLE_REQUIRED' });
    expect(await call('demoStore', { action: 'grantSeller', uid: anon.uid }, { user: anon })).toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' });

    const creator = await googleUser('Demo creator 9');
    const recipe = fixture('price-stock-alert');
    const paid = { ...(await publishRequest(recipe)).listing, price: { amount: 299, currency: 'USD' as const } };
    expect(await call('publishRecipe', await publishRequest(recipe, { listing: paid }), { user: creator })).toMatchObject({ code: 'SELLER_NOT_ELIGIBLE' });

    expect(await call('demoStore', { action: 'grantSeller' }, { user: creator })).toEqual({ ok: true, result: { ok: true } });
    const profile = await adminDb().doc(`users/${creator.uid}`).get();
    expect(UserProfileSchema.parse({ uid: creator.uid, ...(plain(profile.data()) as object) }))
      .toMatchObject({ displayName: 'Demo creator 9', sellerEligible: true, demoSeller: true, stats: { listings: 0, installs: 0 } });

    expect(await call('publishRecipe', await publishRequest(recipe, { listing: paid }), { user: creator })).toMatchObject({ ok: true });
    expect(await getDoc(`users/${creator.uid}`)).toMatchObject({ displayName: 'Demo creator 9', sellerEligible: true, stats: { listings: 1 } });
  });

  it('rankNow ranks every listing, keeps a demo grant, and still clears a seller flag nobody granted', async () => {
    const creator = await googleUser('Demo creator');
    expect(await call('demoStore', { action: 'grantSeller' }, { user: creator })).toMatchObject({ ok: true });
    await seedListing('fresh-watch', { owner: creator.uid, extra: { updatedAt: new Date(), stats: { installs: 3, activeUsers7d: 0, runs7d: 0, success7d: 0, L0_7d: 0, L1_7d: 0, L2_7d: 0, reports: 0 } } });
    await adminDb().doc('users/stale-seller').set({ displayName: 'x', createdAt: new Date(), roles: [], trusted: false, sellerEligible: true });

    const user = await anonymousUser();
    expect(await call('demoStore', { action: 'rankNow' }, { user })).toEqual({ ok: true, result: { ok: true } });
    expect((await getDoc('listings/fresh-watch'))?.rankScore).toBeGreaterThan(0.24); // popularity from 3 installs
    expect(await getDoc(`users/${creator.uid}`)).toMatchObject({ sellerEligible: true, demoSeller: true, stats: { listings: 1, installs: 3 } });
    expect(await getDoc('users/stale-seller')).toMatchObject({ sellerEligible: false });
  });
});
