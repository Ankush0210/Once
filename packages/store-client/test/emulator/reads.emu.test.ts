// Every read against the real Firestore emulator and the repo's firestore.rules (TESTING §5, card C13).
// Run with: pnpm --filter @once/store-client test:emu. iconUrl needs a published icon: callables.emu.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import type { Firestore } from 'firebase/firestore';
import {
  getDemoState, getListing, getListings, getReview, getRunMark, getUserProfile, getVersion, hasEntitlement, homeShelves,
  listByCategory, listByOwner, listDaily, listMyOrders, listNew, listReports, listReviews, listTop, listTrending, listVersions,
  searchListings, type StoreCtx,
} from '../../src/reads';
import { listingTokens } from '../../src/tokenize';
import { listingDoc, versionDoc } from '../helpers';
import { at, requireEmulators, rulesEnv, seed } from './env';

let env: RulesTestEnvironment;

const ctx = (uid?: string): StoreCtx => ({
  db: (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore() as unknown as Firestore,
  auth: { currentUser: uid ? { uid } : null } as never,
});
/** searchTokens as the functions' onListingWrite trigger computes them, so the trigger leaves the seed alone. */
function listing(over: Record<string, unknown> = {}): Record<string, unknown> {
  const l = listingDoc(over) as { title: string; description: string; tags: string[] };
  return { ...l, searchTokens: listingTokens(l) };
}
const ids = (r: { ok: boolean; value?: unknown }) => (r.ok ? (r.value as { id: string }[]).map((l) => l.id) : r);

describe('store-client reads on the emulator (rules enforced)', () => {
  beforeAll(async () => {
    requireEmulators();
    env = await rulesEnv();
  });
  afterAll(async () => { await env?.cleanup(); });

  beforeEach(async () => {
    await env.clearFirestore();
    await seed(env, {
      'users/alice': { displayName: 'Alice', createdAt: at(1), roles: [] },
      'users/admin1': { displayName: 'Admin', createdAt: at(1), roles: ['admin'] },
      'listings/free-one': listing(),
      'listings/paid-one': listing({
        title: 'Paid price watcher', tags: ['paid'], price: { amount: 500, currency: 'USD' }, rankScore: 0.9, category: 'money',
        firstPublishedAt: at(3000), trending7d: 1,
      }),
      'listings/bobs-one': listing({
        ownerUid: 'bob', title: 'Mail to ticket', description: 'Turns an email into a ticket.', tags: ['mail'],
        rankScore: 0.1, trending7d: 9, firstPublishedAt: at(2000),
      }),
      'listings/hidden-one': listing({ status: 'unlisted', rankScore: 1, trending7d: 99, firstPublishedAt: at(9000) }),
      'listings/free-one/versions/1.0.0': versionDoc(),
      'listings/free-one/versions/1.1.0': { ...versionDoc(), changelog: 'Reads the sale price too', createdAt: at(2000) },
      'listings/paid-one/versions/1.0.0': versionDoc(),
      'listings/free-one/reviews/bob': { rating: 5, text: 'Nice', createdAt: at(1), updatedAt: at(2), verifiedRuns: 1 },
      'listings/free-one/daily/20261128': { runs: 2, success: 2, L0: 1, L1: 1, L2: 0, installs: 1 },
      'entitlements/bob_paid-one': { uid: 'bob', recipeId: 'paid-one', orderId: 'o1', createdAt: at(1) },
      'orders/o1': { buyerUid: 'bob', sellerUid: 'alice', recipeId: 'paid-one', amount: 500, currency: 'USD', mode: 'test', status: 'paid', createdAt: at(1) },
      'runMarks/bob_free-one': { count: 1, lastAt: at(3) },
      'reports/r1': { recipeId: 'free-one', uid: 'bob', reason: 'spam', text: '', status: 'open', createdAt: at(1) },
      'demo/state': { layout: 'v1', resultsPosted: false, price: 24.5, inStock: true },
    });
  });

  it('getListing: published listings, hidden ones NOT_FOUND except for the owner', async () => {
    expect(await getListing(ctx(), 'free-one')).toMatchObject({ ok: true, value: { id: 'free-one', firstPublishedAt: 1000 } });
    expect(await getListing(ctx('carol'), 'hidden-one')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await getListing(ctx(), 'no-such-one')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect((await getListing(ctx('alice'), 'hidden-one')).ok).toBe(true);
  });

  it('getListings keeps the order and leaves out missing and hidden listings, even for the owner', async () => {
    expect(ids(await getListings(ctx(), ['paid-one', 'no-such-one', 'hidden-one', 'free-one']))).toEqual(['paid-one', 'free-one']);
    expect(ids(await getListings(ctx('alice'), ['hidden-one', 'free-one']))).toEqual(['free-one']);
  });

  it('shelves: top, by category, trending, new, by owner and the home page (published only)', async () => {
    expect(ids(await listTop(ctx()))).toEqual(['paid-one', 'free-one', 'bobs-one']);
    expect(ids(await listTop(ctx(), { limit: 1 }))).toEqual(['paid-one']);
    expect(ids(await listByCategory(ctx(), 'shopping'))).toEqual(['free-one', 'bobs-one']);
    expect(ids(await listByCategory(ctx(), 'money'))).toEqual(['paid-one']);
    expect(ids(await listTrending(ctx()))).toEqual(['bobs-one', 'free-one', 'paid-one']);
    expect(ids(await listNew(ctx(), 2))).toEqual(['paid-one', 'bobs-one']);
    expect(ids(await listByOwner(ctx(), 'alice'))).toEqual(['paid-one', 'free-one']);
    expect(ids(await listByOwner(ctx('alice'), 'alice'))).toEqual(['paid-one', 'free-one']);

    const home = await homeShelves(ctx(), ['free-one', 'hidden-one'], 2);
    expect(home.ok && {
      featured: home.value.featured.map((l) => l.id), top: home.value.top.map((l) => l.id),
      trending: home.value.trending.map((l) => l.id), newest: home.value.newest.map((l) => l.id),
    }).toEqual({ featured: ['free-one'], top: ['paid-one', 'free-one'], trending: ['bobs-one', 'free-one'], newest: ['paid-one', 'bobs-one'] });
  });

  it('searchListings: token query re-ranked by hits; empty text falls back to the top shelf', async () => {
    expect(ids(await searchListings(ctx(), 'paid price'))).toEqual(['paid-one', 'free-one']);
    expect(ids(await searchListings(ctx(), 'mail'))).toEqual(['bobs-one']);
    expect(ids(await searchListings(ctx(), '  '))).toEqual(['paid-one', 'free-one', 'bobs-one']);
  });

  it('listVersions: version history newest first, under the same rule as getVersion', async () => {
    const free = await listVersions(ctx(), 'free-one');
    expect(free.ok && free.value.map((v) => [v.version, v.changelog])).toEqual([['1.1.0', 'Reads the sale price too'], ['1.0.0', 'First version']]);
    expect(await listVersions(ctx('carol'), 'paid-one')).toMatchObject({ ok: false, error: { code: 'NOT_ENTITLED' } });
    expect(await listVersions(ctx('bob'), 'paid-one')).toMatchObject({ ok: true, value: [{ version: '1.0.0' }] });
    expect(await listVersions(ctx('alice'), 'paid-one')).toMatchObject({ ok: true });
  });

  it('getVersion: a paid version fails without entitlement with a typed error', async () => {
    expect(await getVersion(ctx(), 'paid-one')).toMatchObject({ ok: false, error: { code: 'NOT_ENTITLED' } });
    expect(await getVersion(ctx('carol'), 'paid-one')).toMatchObject({ ok: false, error: { code: 'NOT_ENTITLED', detail: { signedIn: true } } });
    expect(await getVersion(ctx('bob'), 'paid-one')).toMatchObject({ ok: true, value: { version: '1.0.0' } });
    expect(await getVersion(ctx('alice'), 'paid-one')).toMatchObject({ ok: true });
    expect(await getVersion(ctx(), 'free-one')).toMatchObject({ ok: true, value: { createdAt: 1000 } });
    expect(await getVersion(ctx(), 'free-one', '9.9.9')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('entitlements, run marks and orders for the signed-in user', async () => {
    expect(await hasEntitlement(ctx('bob'), 'paid-one')).toEqual({ ok: true, value: true });
    expect(await hasEntitlement(ctx('carol'), 'paid-one')).toEqual({ ok: true, value: false });
    expect(await hasEntitlement(ctx(), 'paid-one')).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    expect(await getRunMark(ctx('bob'), 'free-one')).toEqual({ ok: true, value: { count: 1, lastAt: 3 } });
    expect(await getRunMark(ctx('carol'), 'free-one')).toMatchObject({ ok: false });
    expect(ids(await listMyOrders(ctx('bob')))).toEqual(['o1']);
    expect(ids(await listMyOrders(ctx('alice'), 'seller'))).toEqual(['o1']);
    expect(ids(await listMyOrders(ctx('carol')))).toEqual([]);
  });

  it('reviews: list and one review are public', async () => {
    expect(await listReviews(ctx(), 'free-one')).toMatchObject({ ok: true, value: [{ uid: 'bob', rating: 5, updatedAt: 2 }] });
    expect(await getReview(ctx(), 'free-one', 'bob')).toMatchObject({ ok: true, value: { uid: 'bob', text: 'Nice', verifiedRuns: 1 } });
    expect(await getReview(ctx(), 'free-one', 'carol')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('getUserProfile: public, with schema defaults filled in', async () => {
    expect(await getUserProfile(ctx(), 'alice')).toEqual({
      ok: true,
      value: { uid: 'alice', displayName: 'Alice', createdAt: 1, roles: [], trusted: false, sellerEligible: false, stats: { listings: 0, installs: 0, ratingAvg: 0 } },
    });
    expect(await getUserProfile(ctx(), 'nobody')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('daily owner-only, reports admin-only, demo state public', async () => {
    expect(await listDaily(ctx('alice'), 'free-one', 3, Date.UTC(2026, 10, 29))).toMatchObject({ ok: true, value: [{ date: '20261128', runs: 2 }] });
    expect(await listDaily(ctx('carol'), 'free-one')).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await listReports(ctx('admin1'))).toMatchObject({ ok: true, value: [{ id: 'r1' }] });
    expect(await listReports(ctx('alice'))).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await getDemoState(ctx())).toEqual({ ok: true, value: { layout: 'v1', resultsPosted: false, price: 24.5, inStock: true } });
  });
});
