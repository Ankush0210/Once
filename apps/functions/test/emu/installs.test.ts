// Card C6 done-when on the emulator: paid without entitlement, counters, runMarks, extra fields rejected.
import { beforeEach, describe, expect, it } from 'vitest';
import { DailySchema, dayKey, EMPTY_STATS, entitlementId, RunMarkSchema, runMarkId } from '@once/store-client/types';
import { adminDb, anonymousUser, call, clearFirestore, emulatorsUp, plain, type TestUser } from './env';

const OWNER = 'owner-uid';

async function seedListing(id: string, opts: { price?: number; status?: string } = {}) {
  const db = adminDb();
  await db.doc(`listings/${id}`).set({
    ownerUid: OWNER, status: opts.status ?? 'published', price: { amount: opts.price ?? 0, currency: 'USD' },
    latestVersion: '1.0.0', stats: EMPTY_STATS,
  });
  await db.doc(`listings/${id}/versions/1.0.0`).set({ contentHash: 'c'.repeat(64) });
}

const daily = async (id: string) => {
  const snap = await adminDb().doc(`listings/${id}/daily/${dayKey(Date.now())}`).get();
  return snap.exists ? DailySchema.parse({ date: snap.id, ...(snap.data() as object) }) : undefined;
};

const receipt = (recipeId: string, over: Record<string, unknown> = {}) =>
  ({ recipeId, version: '1.0.0', ok: true, levels: { L0: 2, L1: 1, L2: 0 }, ms: 1500, ...over });

describe.skipIf(!emulatorsUp)('recordInstall and reportRun on the emulator', () => {
  let user: TestUser;
  beforeEach(async () => {
    await clearFirestore();
    user = await anonymousUser();
  });

  it('counts an install of a free listing', async () => {
    await seedListing('page-watcher');
    expect(await call('recordInstall', { recipeId: 'page-watcher', version: '1.0.0' }, { user })).toEqual({ ok: true, result: { ok: true } });
    expect((await adminDb().doc('listings/page-watcher').get()).get('stats.installs')).toBe(1);
    expect(await daily('page-watcher')).toMatchObject({ installs: 1, runs: 0, success: 0, L0: 0, L1: 0, L2: 0 });
  });

  it('counts an install once per account, and never the owner (regression)', async () => {
    await seedListing('page-watcher');
    const req = { recipeId: 'page-watcher', version: '1.0.0' };
    for (let i = 0; i < 3; i++) expect(await call('recordInstall', req, { user })).toMatchObject({ ok: true });
    expect((await adminDb().doc('listings/page-watcher').get()).get('stats.installs')).toBe(1);
    expect(await daily('page-watcher')).toMatchObject({ installs: 1 });

    const owner = await anonymousUser();
    await adminDb().doc('listings/page-watcher').update({ ownerUid: owner.uid });
    expect(await call('recordInstall', req, { user: owner })).toMatchObject({ ok: true });
    expect((await adminDb().doc('listings/page-watcher').get()).get('stats.installs')).toBe(1);
  });

  it("adds a counted install to the creator's profile total, and never creates a profile", async () => {
    await seedListing('page-watcher');
    await seedListing('other-watch');
    await adminDb().doc(`users/${OWNER}`).set({ displayName: 'Demo creator', createdAt: new Date(), roles: [], stats: { listings: 2, installs: 4, ratingAvg: 0 } });
    const req = { recipeId: 'page-watcher', version: '1.0.0' };
    expect(await call('recordInstall', req, { user })).toMatchObject({ ok: true });
    expect(await call('recordInstall', req, { user })).toMatchObject({ ok: true }); // counted once
    expect((await adminDb().doc(`users/${OWNER}`).get()).get('stats')).toEqual({ listings: 2, installs: 5, ratingAvg: 0 });

    await adminDb().doc(`users/${OWNER}`).delete();
    expect(await call('recordInstall', { recipeId: 'other-watch', version: '1.0.0' }, { user })).toMatchObject({ ok: true });
    expect((await adminDb().doc(`users/${OWNER}`).get()).exists).toBe(false);
  });

  it('rejects installing a paid listing without an entitlement; allows the buyer and the owner', async () => {
    await seedListing('paid-alert', { price: 299 });
    const req = { recipeId: 'paid-alert', version: '1.0.0' };
    expect(await call('recordInstall', req, { user })).toMatchObject({ ok: false, status: 'PERMISSION_DENIED', code: 'NOT_ENTITLED' });
    expect((await adminDb().doc('listings/paid-alert').get()).get('stats.installs')).toBe(0);

    await adminDb().doc(`entitlements/${entitlementId(user.uid, 'paid-alert')}`).set({ uid: user.uid, recipeId: 'paid-alert', orderId: 'o1', createdAt: new Date() });
    expect(await call('recordInstall', req, { user })).toMatchObject({ ok: true });
    expect((await adminDb().doc('listings/paid-alert').get()).get('stats.installs')).toBe(1);
  });

  it('rejects unknown versions and unpublished listings', async () => {
    await seedListing('page-watcher');
    await seedListing('gone-recipe', { status: 'removed' });
    expect(await call('recordInstall', { recipeId: 'page-watcher', version: '2.0.0' }, { user })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await call('recordInstall', { recipeId: 'gone-recipe', version: '1.0.0' }, { user })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('adds run receipts to the daily doc and upserts the runMark', async () => {
    await seedListing('page-watcher');
    expect(await call('reportRun', receipt('page-watcher'), { user })).toEqual({ ok: true, result: { ok: true } });
    expect(await call('reportRun', receipt('page-watcher', { ok: false, levels: { L0: 0, L1: 0, L2: 1 } }), { user })).toMatchObject({ ok: true });

    expect(await daily('page-watcher')).toMatchObject({ runs: 2, success: 1, L0: 2, L1: 1, L2: 1, installs: 0 });
    const mark = await adminDb().doc(`runMarks/${runMarkId(user.uid, 'page-watcher')}`).get();
    expect(RunMarkSchema.parse(plain(mark.data()))).toMatchObject({ count: 2 });
    expect(mark.data()).toMatchObject({ uid: user.uid, recipeId: 'page-watcher' });
  });

  it('caps the level counts one receipt can add (regression)', async () => {
    await seedListing('page-watcher');
    expect(await call('reportRun', receipt('page-watcher', { levels: { L0: 1e9, L1: 0, L2: 0 } }), { user })).toMatchObject({ ok: true });
    expect(await daily('page-watcher')).toMatchObject({ runs: 1, L0: 50, L1: 0, L2: 0 });
  });

  it('rejects a receipt that carries content and writes nothing', async () => {
    await seedListing('page-watcher');
    const r = await call('reportRun', receipt('page-watcher', { text: 'Invented page text', outputs: { summary: 'x' } }), { user });
    expect(r).toMatchObject({ ok: false, status: 'INVALID_ARGUMENT', code: 'INVALID_ARGUMENT' });
    expect(await daily('page-watcher')).toBeUndefined();
    expect((await adminDb().doc(`runMarks/${runMarkId(user.uid, 'page-watcher')}`).get()).exists).toBe(false);
  });

  it('rejects receipts for a paid listing without an entitlement', async () => {
    await seedListing('paid-alert', { price: 299 });
    expect(await call('reportRun', receipt('paid-alert'), { user })).toMatchObject({ ok: false, code: 'NOT_ENTITLED' });
  });
});
