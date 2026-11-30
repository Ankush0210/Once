// Card C9 done-when on the emulator: reportListing, adminAction for admin vs non-admin (an unpublished
// listing disappears from public reads through the real rules), and the icon upload size/type checks.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { setLogLevel } from 'firebase/firestore';
import { ICON_MAX_BYTES, iconPath, ReportSchema } from '@once/store-client/types';
import { fixture, publishRequest } from '../helpers';
import { adminDb, anonymousUser, call, clearFirestore, emulatorsUp, googleUser, plain, PROJECT_ID, type TestUser } from './env';
import { clientRead, getDoc, rulesEnv, seedListing, seedRunMark, seedUser } from './seed';

const ID = 'page-watcher';
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (bytes = 64) => Uint8Array.from({ length: bytes }, (_, i) => PNG_HEAD[i] ?? 0);

describe.skipIf(!emulatorsUp)('reportListing and adminAction on the emulator', () => {
  let rules: RulesTestEnvironment;
  let owner: TestUser;
  let admin: TestUser;
  let user: TestUser;
  beforeAll(async () => {
    setLogLevel('silent');
    rules = await rulesEnv();
  });
  afterAll(() => rules?.cleanup());
  beforeEach(async () => {
    await clearFirestore();
    [owner, admin, user] = await Promise.all([googleUser('Owner'), googleUser('Admin'), anonymousUser()]);
    await seedUser(admin.uid, { roles: ['admin'] });
    await seedListing(ID, { owner: owner.uid });
  });

  it('counts one open report per account', async () => {
    const report = { recipeId: ID, reason: 'broken', text: 'It never finds the price.' };
    const r = await call('reportListing', report, { user });
    expect(r).toMatchObject({ ok: true, result: { reportId: `${user.uid}_${ID}` } });
    expect(await call('reportListing', { ...report, reason: 'spam' }, { user })).toMatchObject({ ok: true });
    expect(await getDoc(`listings/${ID}`)).toMatchObject({ stats: { reports: 1 } });
    expect(ReportSchema.parse({ id: `${user.uid}_${ID}`, ...(plain(await getDoc(`reports/${user.uid}_${ID}`)) as object) }))
      .toMatchObject({ recipeId: ID, uid: user.uid, reason: 'spam', status: 'open' });

    await call('reportListing', report, { user: await anonymousUser() });
    expect(await getDoc(`listings/${ID}`)).toMatchObject({ stats: { reports: 2 } });
    expect(await call('reportListing', { ...report, recipeId: 'no-such-recipe' }, { user })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await call('reportListing', { ...report, reason: 'boring' }, { user })).toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' });
  });

  it('refuses admin actions from non-admins', async () => {
    for (const caller of [owner, await googleUser('Stranger')]) {
      expect(await call('adminAction', { action: 'unpublish', target: ID }, { user: caller })).toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });
    }
    expect(await call('adminAction', { action: 'unpublish', target: ID }, { user })).toMatchObject({ ok: false, code: 'GOOGLE_REQUIRED' });
    expect(await getDoc(`listings/${ID}`)).toMatchObject({ status: 'published' });
  });

  it('unpublish hides the listing from public reads; restore brings it back', async () => {
    await assertSucceeds(clientRead(rules, `listings/${ID}`));
    expect(await call('adminAction', { action: 'unpublish', target: ID }, { user: admin })).toEqual({ ok: true, result: { ok: true } });
    expect(await getDoc(`listings/${ID}`)).toMatchObject({ status: 'removed' });
    await assertFails(clientRead(rules, `listings/${ID}`));
    await assertFails(clientRead(rules, `listings/${ID}`, user.uid));
    await assertSucceeds(clientRead(rules, `listings/${ID}`, owner.uid)); // the owner still sees it
    // Removed listings refuse new installs, reviews and orders.
    expect(await call('recordInstall', { recipeId: ID, version: '1.0.0' }, { user })).toMatchObject({ ok: false, code: 'NOT_FOUND' });

    expect(await call('adminAction', { action: 'restore', target: ID }, { user: admin })).toMatchObject({ ok: true });
    await assertSucceeds(clientRead(rules, `listings/${ID}`));
    expect(await call('adminAction', { action: 'unpublish', target: 'no-such-recipe' }, { user: admin })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('ban blocks reviews and reports; unban lifts it; resolveReport closes a report', async () => {
    const reviewer = await googleUser('Reviewer');
    await seedRunMark(reviewer.uid, ID);
    expect(await call('adminAction', { action: 'ban', target: reviewer.uid }, { user: admin })).toMatchObject({ ok: true });
    expect(await getDoc(`users/${reviewer.uid}`)).toMatchObject({ banned: true, roles: [] });
    expect(await call('submitReview', { recipeId: ID, rating: 1, text: 'x' }, { user: reviewer })).toMatchObject({ ok: false, code: 'BANNED' });
    expect(await call('reportListing', { recipeId: ID, reason: 'spam', text: '' }, { user: reviewer })).toMatchObject({ ok: false, code: 'BANNED' });

    expect(await call('adminAction', { action: 'unban', target: reviewer.uid }, { user: admin })).toMatchObject({ ok: true });
    expect(await call('submitReview', { recipeId: ID, rating: 4, text: 'Fine.' }, { user: reviewer })).toMatchObject({ ok: true });

    await call('reportListing', { recipeId: ID, reason: 'broken', text: '' }, { user });
    const reportId = `${user.uid}_${ID}`;
    await assertSucceeds(clientRead(rules, `reports/${reportId}`, admin.uid));
    await assertFails(clientRead(rules, `reports/${reportId}`, user.uid));
    expect(await call('adminAction', { action: 'resolveReport', target: reportId }, { user: admin })).toMatchObject({ ok: true });
    expect(await getDoc(`reports/${reportId}`)).toMatchObject({ status: 'resolved', resolvedBy: admin.uid });
    // Reporting again after resolution opens it again and counts again.
    await call('reportListing', { recipeId: ID, reason: 'broken', text: 'Still broken.' }, { user });
    expect(await getDoc(`reports/${reportId}`)).toMatchObject({ status: 'open' });
    expect(await getDoc(`listings/${ID}`)).toMatchObject({ stats: { reports: 2 } });
  });
});

describe.skipIf(!emulatorsUp)('icon upload on the emulator', () => {
  const bucket = () => getStorage(getApps()[0] ?? initializeApp({ projectId: PROJECT_ID })).bucket(`${PROJECT_ID}.appspot.com`);
  let creator: TestUser;
  beforeEach(async () => {
    await clearFirestore();
    creator = await googleUser('Icon creator');
  });

  const put = (url: string, body: Uint8Array, type = 'image/png') =>
    fetch(url, { method: 'PUT', headers: { 'Content-Type': type }, body: Buffer.from(body) });

  it('uploads a PNG and publishRecipe moves it to icons/{id}.png', async () => {
    const r = await call('getIconUploadUrl', { recipeId: 'price-stock-alert' }, { user: creator });
    expect(r).toMatchObject({ ok: true, result: { maxBytes: ICON_MAX_BYTES, contentType: 'image/png' } });
    const upload = (r.ok ? r.result : {}) as { uploadId: string; url: string };
    expect((await put(upload.url, png())).status).toBe(200);

    const req = await publishRequest(fixture('price-stock-alert'));
    const published = await call('publishRecipe', { ...req, listing: { ...req.listing, iconUploadId: upload.uploadId } }, { user: creator });
    expect(published).toMatchObject({ ok: true });
    const [exists] = await bucket().file(iconPath('price-stock-alert')).exists();
    expect(exists).toBe(true);
    expect((await adminDb().doc(`iconUploads/${upload.uploadId}`).get()).exists).toBe(false);
  });

  it('refuses the wrong content type, oversize files and non-PNG bytes', async () => {
    const r = await call('getIconUploadUrl', { recipeId: 'price-stock-alert' }, { user: creator });
    const upload = (r.ok ? r.result : {}) as { uploadId: string; url: string };
    expect((await put(upload.url, png(), 'image/jpeg')).status).toBe(400);
    expect((await put(upload.url, png(ICON_MAX_BYTES + 1))).status).toBe(413);
    expect((await fetch(upload.url)).status).toBe(405);
    expect((await put(upload.url.replace(upload.uploadId, 'forged-id'), png())).status).toBe(403);

    // Bytes that are not a PNG pass the upload but fail the publish check.
    expect((await put(upload.url, Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]))).status).toBe(200);
    const req = await publishRequest(fixture('price-stock-alert'));
    expect(await call('publishRecipe', { ...req, listing: { ...req.listing, iconUploadId: upload.uploadId } }, { user: creator }))
      .toMatchObject({ ok: false, code: 'INVALID_ARGUMENT', message: expect.stringMatching(/PNG/) });
    expect(await call('publishRecipe', { ...req, listing: { ...req.listing, iconUploadId: 'never-uploaded' } }, { user: creator }))
      .toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' });
  });

  it('refuses an upload URL for an id another creator owns, and for anonymous accounts', async () => {
    await seedListing('taken-id', { owner: 'someone-else' });
    expect(await call('getIconUploadUrl', { recipeId: 'taken-id' }, { user: creator })).toMatchObject({ ok: false, code: 'ID_TAKEN' });
    expect(await call('getIconUploadUrl', { recipeId: 'new-id' }, { user: await anonymousUser() })).toMatchObject({ ok: false, code: 'GOOGLE_REQUIRED' });
  });
});
