import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb, type FakeDb } from './fake-firestore';
import { listingDoc, versionDoc, H } from './helpers';

vi.mock('firebase/firestore', async () => (await import('./fake-firestore')).firestoreModule);
const storageMock = vi.hoisted(() => ({ getDownloadURL: vi.fn(), ref: vi.fn((_s: unknown, path: string) => ({ path })) }));
vi.mock('firebase/storage', () => storageMock);

const {
  getDemoState, getListing, getListings, getRunMark, getUserProfile, getVersion, hasEntitlement, homeShelves, iconUrl,
  listByCategory, listByOwner, listDaily, listMyListings, listMyOrders, listNew, listReports, listReviews, listTop, listTrending,
  searchListings, getReview, toPlain,
} = await import('../src/reads');

let db: FakeDb;
let uid: string | null;
const ctx = () => ({ db, auth: { currentUser: uid ? { uid } : null } }) as never;

// Mirrors firestore.rules for the paths these tests touch.
function rules(path: string): boolean {
  const [col, id, sub] = path.split('/');
  if (col === 'listings' && id && !sub) return db.docs.get(path)?.status !== 'published' && db.docs.get(path)?.ownerUid !== uid;
  if (col === 'listings' && sub === 'versions') {
    const l = db.docs.get(`listings/${id}`) as { price: { amount: number }; ownerUid: string } | undefined;
    if (!l) return true;
    return !(l.price.amount === 0 || (uid && (l.ownerUid === uid || db.docs.has(`entitlements/${uid}_${id}`))));
  }
  if (col === 'entitlements') return !(uid && (db.docs.get(path) as { uid?: string } | undefined)?.uid === uid);
  return false;
}

beforeEach(() => {
  uid = null;
  db = fakeDb({
    'listings/free-one': listingDoc(),
    'listings/paid-one': listingDoc({ price: { amount: 500, currency: 'USD' }, title: 'Paid', rankScore: 0.9, searchTokens: ['price', 'paid'] }),
    'listings/hidden-one': listingDoc({ status: 'unlisted', rankScore: 1 }),
    'listings/act-one': listingDoc({ kind: 'act', category: 'work', rankScore: 0.7, trending7d: 9, firstPublishedAt: { toMillis: () => 5000 }, searchTokens: ['ticket'] }),
    'listings/free-one/versions/1.0.0': versionDoc(),
    'listings/paid-one/versions/1.0.0': versionDoc(),
    'listings/free-one/reviews/bob': { rating: 5, text: 'Nice', createdAt: { toMillis: () => 1 }, updatedAt: { toMillis: () => 3 }, verifiedRuns: 2 },
    'listings/free-one/reviews/carol': { rating: 4, text: 'Ok', createdAt: { toMillis: () => 1 }, updatedAt: { toMillis: () => 9 }, verifiedRuns: 1 },
    'listings/free-one/daily/20261127': { runs: 1, success: 1, L0: 1, L1: 0, L2: 0, installs: 0 },
    'listings/free-one/daily/20261128': { runs: 2, success: 2, L0: 1, L1: 1, L2: 0, installs: 1 },
    'users/alice': { displayName: 'Alice', createdAt: { toMillis: () => 1 }, roles: [], trusted: false, sellerEligible: true, stats: { listings: 2, installs: 3, ratingAvg: 4.5 } },
    'runMarks/bob_free-one': { count: 2, lastAt: { toMillis: () => 7 } },
    'entitlements/bob_paid-one': { uid: 'bob', recipeId: 'paid-one', orderId: 'o1', createdAt: { toMillis: () => 1 } },
    'orders/o1': { buyerUid: 'bob', sellerUid: 'alice', recipeId: 'paid-one', amount: 500, currency: 'USD', mode: 'test', status: 'paid', createdAt: { toMillis: () => 1 } },
    'orders/o2': { buyerUid: 'bob', sellerUid: 'alice', recipeId: 'paid-one', amount: 500, currency: 'USD', mode: 'test', status: 'paid', createdAt: { toMillis: () => 5 } },
    'reports/r1': { recipeId: 'free-one', uid: 'bob', reason: 'spam', text: '', status: 'open', createdAt: { toMillis: () => 1 } },
    'demo/state': { layout: 'v2', resultsPosted: true, price: 19.99, inStock: false },
  });
  db.deny = rules;
});

describe('toPlain', () => {
  it('converts Timestamps deeply', () => {
    expect(toPlain({ a: { toMillis: () => 5 }, b: [{ c: { toMillis: () => 6 } }], d: 'x' })).toEqual({ a: 5, b: [{ c: 6 }], d: 'x' });
  });
});

describe('listings', () => {
  it('reads a published listing with ms timestamps and the doc id', async () => {
    const r = await getListing(ctx(), 'free-one');
    expect(r.ok && r.value).toMatchObject({ id: 'free-one', firstPublishedAt: 1000, updatedAt: 2000, kind: 'watch' });
  });

  it('NOT_FOUND for a missing or hidden listing (rules deny both)', async () => {
    expect(await getListing(ctx(), 'nope-nope')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await getListing(ctx(), 'hidden-one')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    uid = 'alice'; // owner
    expect((await getListing(ctx(), 'hidden-one')).ok).toBe(true);
  });

  it('INTERNAL for a malformed doc, and lists skip it', async () => {
    db.docs.set('listings/bad-one', { status: 'published', title: 1, rankScore: 5 });
    expect(await getListing(ctx(), 'bad-one')).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await listTop(ctx());
    expect(r.ok && r.value.map((l) => l.id)).toEqual(['paid-one', 'act-one', 'free-one']);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('top shelf: published only, rankScore desc, matching the index fields', async () => {
    const r = await listTop(ctx(), { limit: 2 });
    expect(r.ok && r.value.map((l) => l.id)).toEqual(['paid-one', 'act-one']);
    expect(db.queries.at(-1)).toEqual({ path: 'listings', cs: [
      { type: 'where', field: 'status', op: '==', value: 'published' },
      { type: 'orderBy', field: 'rankScore', dir: 'desc' },
      { type: 'limit', n: 2 },
    ] });
  });

  it('by category and kind', async () => {
    const r = await listByCategory(ctx(), 'work', { kind: 'act' });
    expect(r.ok && r.value.map((l) => l.id)).toEqual(['act-one']);
    expect(db.queries.at(-1)?.cs.slice(1, 3)).toEqual([
      { type: 'where', field: 'category', op: '==', value: 'work' },
      { type: 'where', field: 'kind', op: '==', value: 'act' },
    ]);
  });

  it('trending, new and by owner', async () => {
    const t = await listTrending(ctx(), 1);
    expect(t.ok && t.value[0]?.id).toBe('act-one');
    const n = await listNew(ctx(), 1);
    expect(n.ok && n.value[0]?.id).toBe('act-one');
    const o = await listByOwner(ctx(), 'alice');
    expect(o.ok && o.value).toHaveLength(3);
    expect(db.queries.at(-1)?.cs[1]).toEqual({ type: 'where', field: 'ownerUid', op: '==', value: 'alice' });
  });

  it('my listings: needs sign-in, every status, newest update first, one owner filter only', async () => {
    expect(await listMyListings(ctx())).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    db.docs.set('listings/act-one', { ...(db.docs.get('listings/act-one') as object), updatedAt: { toMillis: () => 9000 } });
    db.docs.set('listings/bob-one', listingDoc({ ownerUid: 'bob' }));
    uid = 'alice';
    const r = await listMyListings(ctx());
    expect(r.ok && r.value.map((l) => l.id)).toEqual(['act-one', 'free-one', 'paid-one', 'hidden-one']);
    expect(r.ok && r.value.find((l) => l.id === 'hidden-one')?.status).toBe('unlisted');
    // No status filter and no orderBy: the rules allow the owner's query and it needs no composite index.
    expect(db.queries.at(-1)?.cs).toEqual([{ type: 'where', field: 'ownerUid', op: '==', value: 'alice' }]);
  });

  it('getListings keeps order and drops hidden or missing', async () => {
    const r = await getListings(ctx(), ['act-one', 'hidden-one', 'missing-x', 'free-one']);
    expect(r.ok && r.value.map((l) => l.id)).toEqual(['act-one', 'free-one']);
  });

  it('home shelves', async () => {
    const r = await homeShelves(ctx(), ['free-one'], 2);
    expect(r.ok && {
      featured: r.value.featured.map((l) => l.id), top: r.value.top.map((l) => l.id),
      trending: r.value.trending.length, newest: r.value.newest.length,
    }).toEqual({ featured: ['free-one'], top: ['paid-one', 'act-one'], trending: 2, newest: 2 });
  });

  it('home shelves fail with the first query error', async () => {
    db.deny = (p) => p === 'listings';
    expect(await homeShelves(ctx(), [])).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
  });
});

describe('search', () => {
  it('queries array-contains-any with query tokens and re-ranks by hits', async () => {
    const r = await searchListings(ctx(), 'Paid prices alerts');
    expect(r.ok && r.value.map((l) => l.id)).toEqual(['paid-one', 'free-one']); // 2 hits each → rankScore
    expect(db.queries.at(-1)?.cs).toContainEqual({ type: 'where', field: 'searchTokens', op: 'array-contains-any', value: ['paid', 'price', 'alert'] });
    const r2 = await searchListings(ctx(), 'stock alert price');
    expect(r2.ok && r2.value.map((l) => l.id)).toEqual(['free-one', 'paid-one']); // 3 hits beat higher rankScore
  });

  it('category filter and empty query fall back to the top shelf', async () => {
    const r = await searchListings(ctx(), 'ticket', { category: 'work' });
    expect(r.ok && r.value.map((l) => l.id)).toEqual(['act-one']);
    const r2 = await searchListings(ctx(), '  the  ');
    expect(r2.ok && r2.value).toHaveLength(3);
    expect(db.queries.at(-1)?.cs.some((c) => c.type === 'where' && c.field === 'searchTokens')).toBe(false);
  });
});

describe('versions and entitlements', () => {
  it('free version: latest by default, explicit version too', async () => {
    const r = await getVersion(ctx(), 'free-one');
    expect(r.ok && r.value).toMatchObject({ version: '1.0.0', contentHash: H, createdAt: 1000 });
    expect((await getVersion(ctx(), 'free-one', '1.0.0')).ok).toBe(true);
    expect(await getVersion(ctx(), 'free-one', '9.9.9')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('paid version without entitlement fails with NOT_ENTITLED (typed)', async () => {
    const anon = await getVersion(ctx(), 'paid-one');
    expect(anon).toMatchObject({ ok: false, error: { code: 'NOT_ENTITLED', detail: { recipeId: 'paid-one', price: { amount: 500 }, signedIn: false } } });
    uid = 'carol';
    expect(await getVersion(ctx(), 'paid-one', '1.0.0')).toMatchObject({ ok: false, error: { code: 'NOT_ENTITLED', detail: { signedIn: true } } });
  });

  it('paid version with entitlement or as owner succeeds', async () => {
    uid = 'bob';
    expect((await getVersion(ctx(), 'paid-one')).ok).toBe(true);
    uid = 'alice';
    expect((await getVersion(ctx(), 'paid-one')).ok).toBe(true);
  });

  it('hasEntitlement: needs sign-in; a missing doc reads as false', async () => {
    expect(await hasEntitlement(ctx(), 'paid-one')).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    uid = 'bob';
    expect(await hasEntitlement(ctx(), 'paid-one')).toEqual({ ok: true, value: true });
    uid = 'carol';
    expect(await hasEntitlement(ctx(), 'paid-one')).toEqual({ ok: true, value: false });
  });
});

describe('reviews, run marks, stats, users', () => {
  it('reviews newest first, one by uid', async () => {
    const r = await listReviews(ctx(), 'free-one');
    expect(r.ok && r.value.map((x) => x.uid)).toEqual(['carol', 'bob']);
    expect(await getReview(ctx(), 'free-one', 'bob')).toMatchObject({ ok: true, value: { rating: 5, updatedAt: 3 } });
  });

  it('run mark for the signed-in user', async () => {
    expect(await getRunMark(ctx(), 'free-one')).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    uid = 'bob';
    expect(await getRunMark(ctx(), 'free-one')).toEqual({ ok: true, value: { count: 2, lastAt: 7 } });
    uid = 'carol';
    expect(await getRunMark(ctx(), 'free-one')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('daily counters newest first', async () => {
    const now = Date.UTC(2026, 10, 28, 12);
    const r = await listDaily(ctx(), 'free-one', 1, now);
    expect(r.ok && r.value).toEqual([{ date: '20261128', runs: 2, success: 2, L0: 1, L1: 1, L2: 0, installs: 1 }]);
    expect(db.queries.at(-1)?.cs).toEqual([{ type: 'where', field: '__id__', op: '>=', value: '20261128' }]);
    const two = await listDaily(ctx(), 'free-one', 2, now);
    expect(two.ok && two.value.map((d) => d.date)).toEqual(['20261128', '20261127']);
  });

  it('user profile with defaults', async () => {
    expect(await getUserProfile(ctx(), 'alice')).toMatchObject({ ok: true, value: { uid: 'alice', sellerEligible: true, roles: [] } });
  });
});

describe('orders, reports, demo, icons', () => {
  it('my orders: needs sign-in, newest first', async () => {
    expect((await listMyOrders(ctx())).ok).toBe(false);
    uid = 'bob';
    const r = await listMyOrders(ctx());
    expect(r.ok && r.value.map((o) => o.id)).toEqual(['o2', 'o1']);
    uid = 'alice';
    const s = await listMyOrders(ctx(), 'seller');
    expect(s.ok && s.value).toHaveLength(2);
    expect(db.queries.at(-1)?.cs[0]).toEqual({ type: 'where', field: 'sellerUid', op: '==', value: 'alice' });
  });

  it('reports by status', async () => {
    const r = await listReports(ctx());
    expect(r.ok && r.value).toEqual([{ id: 'r1', recipeId: 'free-one', uid: 'bob', reason: 'spam', text: '', status: 'open', createdAt: 1 }]);
    db.deny = (p) => p === 'reports';
    expect(await listReports(ctx())).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
  });

  it('demo state', async () => {
    expect(await getDemoState(ctx())).toEqual({ ok: true, value: { layout: 'v2', resultsPosted: true, price: 19.99, inStock: false } });
  });

  it('icon url, NOT_FOUND when missing', async () => {
    storageMock.getDownloadURL.mockResolvedValueOnce('http://127.0.0.1:9199/icon');
    expect(await iconUrl({ storage: {} } as never, 'free-one')).toEqual({ ok: true, value: 'http://127.0.0.1:9199/icon' });
    expect(storageMock.ref).toHaveBeenLastCalledWith({}, 'icons/free-one.png');
    storageMock.getDownloadURL.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'storage/object-not-found' }));
    expect(await iconUrl({ storage: {} } as never, 'x-y-z')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

