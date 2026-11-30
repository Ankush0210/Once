// The hybrid Once page's store seam over @once/store-client (mocked here; the emulator suites cover the real calls).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@once/spec';
import type { OnceFirebase } from '@once/store-client';
import { MAKER, paidListing, priceRecipe, shopListing, shopRecipe, versionOf } from './fixtures';

const sc = vi.hoisted(() => ({
  onUserChanged: vi.fn(), ensureSignedIn: vi.fn(), getListing: vi.fn(), getVersion: vi.fn(), hasEntitlement: vi.fn(),
  getUserProfile: vi.fn(), signInLocalGoogle: vi.fn(), createTestOrder: vi.fn(), publishRecipe: vi.fn(), searchListings: vi.fn(),
  recordInstall: vi.fn(), reportRun: vi.fn(), creatorSummary: vi.fn(), demoStore: vi.fn(), signOut: vi.fn(),
}));
vi.mock('@once/store-client', async (orig) => ({ ...(await orig<object>()), ...sc }));
const api = vi.hoisted(() => ({ popupSignIn: vi.fn() }));
vi.mock('../src/api', () => api);

const { createHybridStore } = await import('../src/hybrid/store/firebase');
const { storeError } = await import('@once/store-client');

const google = { uid: 'u-maker', displayName: null, email: 'maker@example.com', isAnonymous: false, providerData: [{ providerId: 'google.com' }] };
const anon = { uid: 'u-anon', displayName: null, isAnonymous: true, providerData: [] };
let currentUser: unknown;
const fb = (over: Partial<OnceFirebase> = {}) =>
  ({ auth: { get currentUser() { return currentUser; } }, emulators: true, local: true, ...over }) as unknown as OnceFirebase;
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  currentUser = null;
  sc.ensureSignedIn.mockResolvedValue(ok(anon));
  sc.getUserProfile.mockResolvedValue(ok(MAKER));
});

describe('createHybridStore', () => {
  it('follows the auth user with the profile name and seller flag', async () => {
    const store = createHybridStore(fb());
    const seen: unknown[] = [];
    store.onUser((u) => seen.push(u));
    const onAuth = sc.onUserChanged.mock.calls[0]![1] as (u: unknown) => void;
    currentUser = google;
    onAuth(google);
    await tick();
    expect(store.user()).toEqual({ uid: 'u-maker', name: 'Team Once', google: true, sellerEligible: true });
    currentUser = null;
    onAuth(null);
    expect(store.user()).toBeNull();
    expect(seen).toHaveLength(2);
  });

  it('emulator sign-in needs an email, then signs in local Google and refreshes the profile', async () => {
    const store = createHybridStore(fb());
    expect(await store.signIn('  ')).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    expect(sc.signInLocalGoogle).not.toHaveBeenCalled();
    sc.signInLocalGoogle.mockResolvedValue(ok(google));
    const r = await store.signIn('maker@example.com', 'Maker');
    expect(sc.signInLocalGoogle).toHaveBeenCalledWith(expect.anything(), 'maker@example.com', 'Maker');
    expect(r).toEqual({ ok: true, value: { uid: 'u-maker', name: 'Team Once', google: true, sellerEligible: true } });
    expect(store.user()?.sellerEligible).toBe(true);
  });

  it('uses the Google popup off the emulators, and a host sign-in when given one', async () => {
    api.popupSignIn.mockResolvedValue(ok(google));
    await createHybridStore(fb({ emulators: false })).signIn();
    expect(api.popupSignIn).toHaveBeenCalledOnce();
    const host = vi.fn().mockResolvedValue(ok(google));
    await createHybridStore(fb(), { signIn: host }).signIn('a@example.com', 'A');
    expect(host).toHaveBeenCalledWith(expect.anything(), 'a@example.com', 'A');
    expect(sc.signInLocalGoogle).not.toHaveBeenCalled();
  });

  it('listing: a paid one is owned with an entitlement or when it is mine; free ones skip the entitlement check', async () => {
    const store = createHybridStore(fb());
    currentUser = google;
    sc.getListing.mockResolvedValue(ok(paidListing));
    sc.getVersion.mockResolvedValue(err(storeError('NOT_ENTITLED', 'Buy first')));
    sc.hasEntitlement.mockResolvedValue(ok(false));
    const r = await store.listing(paidListing.id);
    expect(r.ok && { owned: r.value.owned, mine: r.value.mine, code: !r.value.version.ok && r.value.version.error.code })
      .toEqual({ owned: false, mine: false, code: 'NOT_ENTITLED' });
    expect(sc.getVersion).toHaveBeenCalledWith(expect.anything(), paidListing.id, paidListing.latestVersion);

    sc.hasEntitlement.mockResolvedValue(ok(true));
    expect((await store.listing(paidListing.id)).ok && (await store.listing(paidListing.id))).toMatchObject({ value: { owned: true } });

    sc.hasEntitlement.mockResolvedValue(ok(false));
    sc.getListing.mockResolvedValue(ok({ ...paidListing, ownerUid: 'u-maker' }));
    expect(await store.listing(paidListing.id)).toMatchObject({ ok: true, value: { owned: true, mine: true } });

    sc.hasEntitlement.mockClear();
    sc.getListing.mockResolvedValue(ok(shopListing));
    sc.getVersion.mockResolvedValue(ok(versionOf(shopRecipe)));
    expect(await store.listing(shopListing.id)).toMatchObject({ ok: true, value: { owned: false, mine: true } });
    expect(sc.hasEntitlement).not.toHaveBeenCalled();
  });

  it('passes a missing listing through', async () => {
    sc.getListing.mockResolvedValue(err(storeError('NOT_FOUND', 'gone')));
    expect(await createHybridStore(fb()).listing('x-y')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('install and run receipts sign in anonymously first; buy and publish do not', async () => {
    const store = createHybridStore(fb());
    sc.recordInstall.mockResolvedValue(ok({ ok: true }));
    sc.reportRun.mockResolvedValue(ok({ ok: true }));
    await store.recordInstall(priceRecipe.id, '1.0.0');
    expect(sc.recordInstall).toHaveBeenCalledWith(expect.anything(), { recipeId: priceRecipe.id, version: '1.0.0' });
    const receipt = { recipeId: priceRecipe.id, version: '1.0.0', ok: true, levels: { L0: 1, L1: 0, L2: 0 }, ms: 4 };
    await store.reportRun(receipt);
    expect(sc.reportRun).toHaveBeenCalledWith(expect.anything(), receipt);
    expect(sc.ensureSignedIn).toHaveBeenCalledTimes(2);

    sc.ensureSignedIn.mockResolvedValueOnce(err(storeError('UNAVAILABLE', 'auth down')));
    expect(await store.recordInstall(priceRecipe.id, '1.0.0')).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE' } });
    expect(sc.recordInstall).toHaveBeenCalledTimes(1);

    sc.createTestOrder.mockResolvedValue(ok({ orderId: 'o1', created: true }));
    await store.buy(paidListing.id);
    expect(sc.createTestOrder).toHaveBeenCalledWith(expect.anything(), { recipeId: paidListing.id });
    expect(sc.ensureSignedIn).toHaveBeenCalledTimes(3);
  });

  it('publish refreshes the profile on success; search and the creator summary pass through', async () => {
    const store = createHybridStore(fb());
    currentUser = google;
    sc.publishRecipe.mockResolvedValue(ok({ id: 'x-y', version: '1.0.0', contentHash: 'a'.repeat(64), firstPublishedAt: 1 }));
    const req = { recipe: priceRecipe } as never;
    expect((await store.publish(req)).ok).toBe(true);
    expect(sc.publishRecipe).toHaveBeenCalledWith(expect.anything(), req);
    expect(sc.getUserProfile).toHaveBeenCalledWith(expect.anything(), 'u-maker');
    expect(store.user()?.name).toBe('Team Once');

    sc.searchListings.mockResolvedValue(ok([shopListing]));
    expect(await store.search('reorder', { category: 'shopping' })).toEqual(ok([shopListing]));
    expect(sc.searchListings).toHaveBeenCalledWith(expect.anything(), 'reorder', { category: 'shopping' });
    const summary = { listings: [], totals: { installs: 0, runs7d: 0, orders: 0, grossCents: 0 }, mode: 'test' };
    sc.creatorSummary.mockResolvedValue(ok(summary));
    expect(await store.creatorSummary()).toEqual(ok(summary));
  });

  it('grantSeller calls the emulator-only demoStore and refreshes the seller flag; a refusal changes nothing', async () => {
    sc.getUserProfile.mockResolvedValue(ok({ ...MAKER, sellerEligible: false }));
    const store = createHybridStore(fb());
    currentUser = google;
    (sc.onUserChanged.mock.calls[0]![1] as (u: unknown) => void)(google);
    await tick();
    expect(store.user()?.sellerEligible).toBe(false);

    sc.demoStore.mockResolvedValueOnce(err(storeError('PERMISSION_DENIED', 'demoStore works only on the local emulators.')));
    expect(await store.grantSeller()).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(store.user()?.sellerEligible).toBe(false);

    sc.demoStore.mockResolvedValueOnce(ok({ ok: true }));
    sc.getUserProfile.mockResolvedValue(ok({ ...MAKER, sellerEligible: true }));
    expect(await store.grantSeller()).toEqual(ok({ ok: true }));
    expect(sc.demoStore).toHaveBeenLastCalledWith(expect.anything(), { action: 'grantSeller' });
    expect(store.user()?.sellerEligible).toBe(true);
  });
});
