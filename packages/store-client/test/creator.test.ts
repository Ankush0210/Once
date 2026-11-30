import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb, ts, type FakeDb } from './fake-firestore';
import { listingDoc } from './helpers';

vi.mock('firebase/firestore', async () => (await import('./fake-firestore')).firestoreModule);
vi.mock('firebase/storage', () => ({ getDownloadURL: vi.fn(), ref: vi.fn() }));

const { creatorSummary, SALES_NOTE } = await import('../src/creator');

let db: FakeDb;
let uid: string | null;
const ctx = () => ({ db, auth: { currentUser: uid ? { uid } : null } }) as never;
const NOW = Date.UTC(2026, 10, 30, 12);
const order = (recipeId: string, amount: number, sellerUid = 'alice', at = 1) =>
  ({ buyerUid: 'bob', sellerUid, recipeId, amount, currency: 'USD', mode: 'test', status: 'paid', createdAt: ts(at) });
const day = (runs: number) => ({ runs, success: runs, L0: runs, L1: 0, L2: 0, installs: 0 });

beforeEach(() => {
  uid = 'alice';
  db = fakeDb({
    'listings/free-one': listingDoc({ updatedAt: ts(3000), stats: { installs: 4, activeUsers7d: 1, runs7d: 99, success7d: 1, L0_7d: 0, L1_7d: 0, L2_7d: 0, reports: 0 } }),
    'listings/paid-one': listingDoc({ title: 'Paid', price: { amount: 500, currency: 'USD' }, updatedAt: ts(2000), stats: { installs: 2, activeUsers7d: 0, runs7d: 7, success7d: 0, L0_7d: 0, L1_7d: 0, L2_7d: 0, reports: 0 } }),
    'listings/draft-one': listingDoc({ status: 'unlisted', updatedAt: ts(1000) }),
    'listings/bob-one': listingDoc({ ownerUid: 'bob' }),
    // Inside the 7-day window: 2026-11-24 … 2026-11-30.
    'listings/free-one/daily/20261130': day(2),
    'listings/free-one/daily/20261125': day(3),
    'listings/free-one/daily/20261120': day(50),
    'orders/o1': order('paid-one', 500),
    'orders/o2': order('paid-one', 500, 'alice', 5),
    'orders/o3': order('bob-one', 900, 'bob'),
  });
  // Mirrors firestore.rules: daily docs are owner-only; orders readable by the seller (the query filters by seller).
  db.deny = (path) => {
    const [col, id, sub] = path.split('/');
    return col === 'listings' && sub === 'daily' && (db.docs.get(`listings/${id}`) as { ownerUid?: string } | undefined)?.ownerUid !== uid;
  };
});

describe('creatorSummary', () => {
  it('says sales are gross, test mode, with no fee and no money moved', () => {
    expect(SALES_NOTE).toMatch(/No platform fee/);
    expect(SALES_NOTE).toMatch(/no money moves \(test mode\)/);
  });

  it('needs a signed-in user', async () => {
    uid = null;
    expect(await creatorSummary(ctx(), NOW)).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
  });

  it('joins my listings (every status), my test-mode sales and the last 7 days of runs', async () => {
    const r = await creatorSummary(ctx(), NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.listings).toEqual([
      { id: 'free-one', title: 'Price and stock alert', status: 'published', price: { amount: 0, currency: 'USD' }, rating: { count: 0, sum: 0 }, installs: 4, runs7d: 5, orders: 0, grossCents: 0 },
      { id: 'paid-one', title: 'Paid', status: 'published', price: { amount: 500, currency: 'USD' }, rating: { count: 0, sum: 0 }, installs: 2, runs7d: 0, orders: 2, grossCents: 1000 },
      { id: 'draft-one', title: 'Price and stock alert', status: 'unlisted', price: { amount: 0, currency: 'USD' }, rating: { count: 0, sum: 0 }, installs: 1, runs7d: 0, orders: 0, grossCents: 0 },
    ]);
    expect(r.value.totals).toEqual({ installs: 7, runs7d: 5, orders: 2, grossCents: 1000 });
    expect(r.value.mode).toBe('test');
  });

  it('an empty creator gets zero totals, not an error', async () => {
    uid = 'carol';
    expect(await creatorSummary(ctx(), NOW)).toEqual({ ok: true, value: { listings: [], totals: { installs: 0, runs7d: 0, orders: 0, grossCents: 0 }, mode: 'test' } });
  });

  it('a listing whose daily counters cannot be read falls back to its stored 7-day count', async () => {
    const deny = db.deny;
    db.deny = (p) => p.startsWith('listings/paid-one/daily') || deny(p);
    const r = await creatorSummary(ctx(), NOW);
    expect(r.ok && r.value.listings.find((l) => l.id === 'paid-one')?.runs7d).toBe(7);
  });

  it('a failed listing or order read is returned as the error', async () => {
    db.deny = (p) => p === 'orders';
    expect(await creatorSummary(ctx(), NOW)).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    db.deny = (p) => p === 'listings';
    expect(await creatorSummary(ctx(), NOW)).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
  });
});
