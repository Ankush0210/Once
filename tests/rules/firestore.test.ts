import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, query, setDoc, setLogLevel, where, type Firestore } from 'firebase/firestore';
import { createEnv } from './env';

// TESTING.md §7, cases 1–12. Cast: alice owns listings, bob bought the paid one, carol is a stranger.
const ALICE = 'alice';
const BOB = 'bob';
const CAROL = 'carol';
const ADMIN = 'admin1';

let env: RulesTestEnvironment;

const anon = (): Firestore => env.unauthenticatedContext().firestore() as unknown as Firestore;
const as = (uid: string): Firestore => env.authenticatedContext(uid).firestore() as unknown as Firestore;
const read = (db: Firestore, path: string) => getDoc(doc(db, path));

function listing(status: string, amount: number) {
  return { ownerUid: ALICE, title: `${status} ${amount}`, status, price: { amount, currency: 'USD' } };
}

beforeAll(async () => {
  setLogLevel('silent'); // denied writes are expected; keep the SDK from logging each one
  env = await createEnv();
});

afterAll(async () => {
  await env.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    const seed: Record<string, Record<string, unknown>> = {
      [`users/${ALICE}`]: { displayName: 'Alice', roles: [] },
      [`users/${BOB}`]: { displayName: 'Bob', roles: [] },
      [`users/${CAROL}`]: { displayName: 'Carol' },
      [`users/${ADMIN}`]: { displayName: 'Admin', roles: ['admin'] },
      'listings/free': listing('published', 0),
      'listings/paid': listing('published', 500),
      'listings/unlisted': listing('unlisted', 0),
      'listings/removed': listing('removed', 0),
      'listings/free/versions/1.0.0': { contentHash: 'h-free' },
      'listings/paid/versions/1.0.0': { contentHash: 'h-paid' },
      'listings/free/reviews/bob': { rating: 5, text: 'Nice' },
      'listings/free/daily/20261128': { runs: 3, success: 3 },
      [`entitlements/${BOB}_paid`]: { uid: BOB, recipeId: 'paid', orderId: 'o1' },
      'orders/o1': { buyerUid: BOB, sellerUid: ALICE, recipeId: 'paid', amount: 500, currency: 'USD', mode: 'test', status: 'paid' },
      [`runMarks/${BOB}_free`]: { count: 1 },
      'reports/r1': { recipeId: 'free', uid: BOB, reason: 'spam', status: 'open' },
      'demo/state': { layout: 'v1' },
    };
    for (const [path, data] of Object.entries(seed)) await setDoc(doc(db, path), data);
  });
});

describe('listings', () => {
  it('1: anyone reads a published listing', async () => {
    await assertSucceeds(read(anon(), 'listings/free'));
    await assertSucceeds(read(as(CAROL), 'listings/paid'));
  });

  it('2: unlisted and removed listings are hidden except from owner and admin', async () => {
    for (const path of ['listings/unlisted', 'listings/removed']) {
      await assertFails(read(anon(), path));
      await assertFails(read(as(CAROL), path));
      await assertSucceeds(read(as(ALICE), path));
      await assertSucceeds(read(as(ADMIN), path));
    }
  });
});

describe('versions', () => {
  it('3: free listing version is readable signed out', async () => {
    await assertSucceeds(read(anon(), 'listings/free/versions/1.0.0'));
  });

  it('4: paid version is denied without an entitlement', async () => {
    await assertFails(read(anon(), 'listings/paid/versions/1.0.0'));
    await assertFails(read(as(CAROL), 'listings/paid/versions/1.0.0'));
  });

  it('5: paid version is readable with an entitlement', async () => {
    await assertSucceeds(read(as(BOB), 'listings/paid/versions/1.0.0'));
  });

  it('6: paid version is readable by its owner (and admin)', async () => {
    await assertSucceeds(read(as(ALICE), 'listings/paid/versions/1.0.0'));
    await assertSucceeds(read(as(ADMIN), 'listings/paid/versions/1.0.0'));
  });
});

describe('client writes', () => {
  const writes: [string, Record<string, unknown>][] = [
    ['listings/free', listing('published', 0)],
    ['listings/new', listing('published', 0)],
    ['listings/free/versions/2.0.0', { contentHash: 'x' }],
    ['listings/free/reviews/carol', { rating: 1, text: 'x' }],
    ['listings/free/daily/20261129', { runs: 999 }],
    ['orders/o2', { buyerUid: CAROL, sellerUid: ALICE, recipeId: 'paid' }],
    [`entitlements/${CAROL}_paid`, { uid: CAROL, recipeId: 'paid' }],
    [`users/${CAROL}`, { displayName: 'Carol', roles: ['admin'] }],
    [`runMarks/${CAROL}_free`, { count: 100 }],
    ['reports/r2', { recipeId: 'free', uid: CAROL }],
    ['demo/state', { layout: 'v2' }],
  ];

  it('7: every client write is denied, for owners and admins too', async () => {
    for (const db of [anon(), as(CAROL), as(ALICE), as(ADMIN)]) {
      for (const [path, data] of writes) await assertFails(setDoc(doc(db, path), data));
    }
  });
});

describe('entitlements and orders', () => {
  it("8: a user cannot read someone else's entitlement or order", async () => {
    await assertFails(read(as(CAROL), `entitlements/${BOB}_paid`));
    await assertFails(read(as(CAROL), 'orders/o1'));
    await assertFails(read(anon(), 'orders/o1'));
  });

  it('9: buyer and seller read their order; buyer reads own entitlement', async () => {
    await assertSucceeds(read(as(BOB), 'orders/o1'));
    await assertSucceeds(read(as(ALICE), 'orders/o1'));
    await assertSucceeds(read(as(BOB), `entitlements/${BOB}_paid`));
  });
});

describe('owner and admin data', () => {
  it('10: owner reads daily stats; other users do not', async () => {
    await assertSucceeds(read(as(ALICE), 'listings/free/daily/20261128'));
    await assertFails(read(as(CAROL), 'listings/free/daily/20261128'));
    await assertFails(read(anon(), 'listings/free/daily/20261128'));
  });

  it('11: runMarks are readable only by their uid', async () => {
    await assertSucceeds(read(as(BOB), `runMarks/${BOB}_free`));
    await assertFails(read(as(CAROL), `runMarks/${BOB}_free`));
    await assertFails(read(as('bo'), `runMarks/${BOB}_free`));
    await assertFails(read(anon(), `runMarks/${BOB}_free`));
  });

  it('12: reports are readable by admins only', async () => {
    await assertSucceeds(read(as(ADMIN), 'reports/r1'));
    await assertFails(read(as(ALICE), 'reports/r1'));
    await assertFails(read(as(CAROL), 'reports/r1'));
    await assertFails(read(anon(), 'reports/r1'));
  });
});

// The Creator tab (store-client listMyListings, listMyOrders 'seller'). Earnings are summed from these
// orders on the client; there is no earnings doc, so nothing new to read or write.
describe('creator tab queries', () => {
  const listingsOf = (db: Firestore, uid: string) => getDocs(query(collection(db, 'listings'), where('ownerUid', '==', uid)));
  const salesOf = (db: Firestore, uid: string) => getDocs(query(collection(db, 'orders'), where('sellerUid', '==', uid)));

  it('the owner lists every listing of theirs, unlisted and removed too; others and anonymous users cannot', async () => {
    const mine = await assertSucceeds(listingsOf(as(ALICE), ALICE));
    expect(mine.docs.map((d) => d.id).sort()).toEqual(['free', 'paid', 'removed', 'unlisted']);
    await assertFails(listingsOf(as(CAROL), ALICE));
    await assertFails(listingsOf(anon(), ALICE));
  });

  it("a seller lists their own sales; another user's sales are denied, signed in or not", async () => {
    const sales = await assertSucceeds(salesOf(as(ALICE), ALICE));
    expect(sales.docs.map((d) => d.id)).toEqual(['o1']);
    await assertFails(salesOf(as(CAROL), ALICE));
    await assertFails(salesOf(as(BOB), ALICE));
    await assertFails(salesOf(anon(), ALICE));
  });

  it('install marks have no client read, so installs are counted only from the listing', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore() as unknown as Firestore, `installMarks/${BOB}_free`), { uid: BOB, recipeId: 'free' });
    });
    await assertFails(read(as(BOB), `installMarks/${BOB}_free`));
    await assertFails(read(as(ALICE), `installMarks/${BOB}_free`));
    await assertFails(setDoc(doc(as(ALICE), `installMarks/${CAROL}_free`), { uid: CAROL, recipeId: 'free' }));
  });
});

describe('public reads', () => {
  it('reviews, user profiles and demo state are public', async () => {
    await assertSucceeds(read(anon(), 'listings/free/reviews/bob'));
    await assertSucceeds(read(anon(), `users/${ALICE}`));
    await assertSucceeds(read(anon(), 'demo/state'));
  });
});
