import { beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@once/spec';
import type { OnceFirebase } from '@once/store-client';
import { MAKER, paidListing, shopListing, versionOf, shopRecipe } from './fixtures';

const sc = vi.hoisted(() => ({
  onUserChanged: vi.fn(), ensureSignedIn: vi.fn(), loadRemoteConfig: vi.fn(), homeShelves: vi.fn(), getListing: vi.fn(),
  getVersion: vi.fn(), listVersions: vi.fn(), listReviews: vi.fn(), hasEntitlement: vi.fn(), iconUrl: vi.fn(), getUserProfile: vi.fn(),
  signInLocalGoogle: vi.fn(), createTestOrder: vi.fn(),
}));
vi.mock('@once/store-client', async (orig) => ({ ...(await orig<object>()), ...sc }));
vi.mock('firebase/auth', async (orig) => ({ ...(await orig<object>()), linkWithPopup: vi.fn(), signInWithPopup: vi.fn() }));

const { firebaseStoreApi } = await import('../src/api');
const { storeError } = await import('@once/store-client');

const fb = (over: Partial<OnceFirebase> = {}) =>
  ({ auth: { currentUser: { uid: 'u-buyer' } }, emulators: true, local: true, ...over }) as unknown as OnceFirebase;

beforeEach(() => {
  vi.clearAllMocks();
  sc.ensureSignedIn.mockResolvedValue(ok({}));
  sc.loadRemoteConfig.mockResolvedValue({ values: { featured_recipes: ['shop-reorder'] }, source: 'defaults' });
  sc.listReviews.mockResolvedValue(ok([]));
  sc.listVersions.mockResolvedValue(ok([]));
  sc.iconUrl.mockResolvedValue(err(storeError('NOT_FOUND', 'no icon')));
  sc.getUserProfile.mockResolvedValue(ok(MAKER));
});

describe('firebaseStoreApi', () => {
  it('signs in anonymously at start and loads home with Remote Config featured ids (once)', async () => {
    const api = firebaseStoreApi(fb());
    sc.homeShelves.mockResolvedValue(ok({ featured: [], top: [], trending: [], newest: [] }));
    await api.home();
    await api.home();
    expect(sc.ensureSignedIn).toHaveBeenCalledTimes(1);
    expect(sc.homeShelves).toHaveBeenCalledWith(expect.anything(), ['shop-reorder']);
    expect(sc.loadRemoteConfig).toHaveBeenCalledTimes(1);
  });

  it('marks a paid listing owned only with an entitlement, and passes NOT_ENTITLED through', async () => {
    const api = firebaseStoreApi(fb());
    sc.getListing.mockResolvedValue(ok(paidListing));
    sc.getVersion.mockResolvedValue(err(storeError('NOT_ENTITLED', 'Buy first')));
    sc.hasEntitlement.mockResolvedValue(ok(false));
    const r = await api.listing(paidListing.id);
    expect(r.ok && r.value.owned).toBe(false);
    expect(r.ok && !r.value.version.ok && r.value.version.error.code).toBe('NOT_ENTITLED');

    sc.hasEntitlement.mockResolvedValue(ok(true));
    sc.getVersion.mockResolvedValue(ok(versionOf(shopRecipe)));
    const owned = await api.listing(paidListing.id);
    expect(owned.ok && owned.value.owned).toBe(true);
  });

  it('does not check entitlements for free listings', async () => {
    const api = firebaseStoreApi(fb());
    sc.getListing.mockResolvedValue(ok(shopListing));
    sc.getVersion.mockResolvedValue(ok(versionOf(shopRecipe)));
    const r = await api.listing(shopListing.id);
    expect(sc.hasEntitlement).not.toHaveBeenCalled();
    expect(r.ok && r.value.owned).toBe(false);
    expect(sc.iconUrl).not.toHaveBeenCalled();
  });

  it('loads icons separately and gives null when there is none', async () => {
    const api = firebaseStoreApi(fb());
    expect(await api.icon('shop-reorder')).toBeNull();
    sc.iconUrl.mockResolvedValue(ok('http://icon'));
    expect(await api.icon('shop-reorder')).toBe('http://icon');
  });

  it('returns NOT_FOUND for a missing listing', async () => {
    const api = firebaseStoreApi(fb());
    sc.getListing.mockResolvedValue(err(storeError('NOT_FOUND', 'gone')));
    const r = await api.listing('missing');
    expect(!r.ok && r.error.code).toBe('NOT_FOUND');
  });

  it('uses local Google sign-in against the emulators and reads the admin role', async () => {
    const api = firebaseStoreApi(fb());
    const seen: unknown[] = [];
    api.onUser((u) => seen.push(u));
    sc.signInLocalGoogle.mockResolvedValue(ok({ uid: 'u-admin', displayName: 'Ada', isAnonymous: false, providerData: [{ providerId: 'google.com' }] }));
    sc.getUserProfile.mockResolvedValue(ok({ ...MAKER, uid: 'u-admin', roles: ['admin'] }));
    const r = await api.signIn('ada@example.com', 'Ada');
    expect(sc.signInLocalGoogle).toHaveBeenCalledWith(expect.anything(), 'ada@example.com', 'Ada');
    expect(r).toEqual({ ok: true, value: { uid: 'u-admin', name: 'Ada', google: true, admin: true } });
    expect(api.user()).toEqual(r.ok && r.value);
    expect(seen).toHaveLength(1);
  });

  it('exposes emulators separately from local (hybrid mode: real AI config, emulated data)', () => {
    const api = firebaseStoreApi(fb({ local: false, emulators: true, hybrid: true }));
    expect(api.local).toBe(false);
    expect(api.emulators).toBe(true);
  });

  it('refuses emulator sign-in without an email instead of making one shared blank account', async () => {
    const api = firebaseStoreApi(fb({ local: false, emulators: true, hybrid: true }));
    for (const email of [undefined, '', '   ']) {
      const r = await api.signIn(email);
      expect(!r.ok && r.error.code).toBe('INVALID_ARGUMENT');
    }
    expect(sc.signInLocalGoogle).not.toHaveBeenCalled();
  });

  it('buys through createTestOrder', async () => {
    const api = firebaseStoreApi(fb());
    sc.createTestOrder.mockResolvedValue(ok({ orderId: 'o1', created: true }));
    expect(await api.buy('portal-statement')).toEqual({ ok: true, value: { orderId: 'o1', created: true } });
    expect(sc.createTestOrder).toHaveBeenCalledWith(expect.anything(), { recipeId: 'portal-statement' });
  });
});
