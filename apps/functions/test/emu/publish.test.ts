// Card C4 done-when (the 12 cases) plus C5 "publish calls moderation", on the emulator. Moderation runs
// the local fallback here (no GEMINI_API_KEY locally).
import { beforeEach, describe, expect, it } from 'vitest';
import { contentHash } from '@once/spec';
import { ListingSchema, UserProfileSchema, VersionSchema } from '@once/store-client/types';
import { fixture, hostile, publishRequest, reportFor, withId } from '../helpers';
import { adminDb, call, clearFirestore, emulatorsUp, googleUser, plain, type TestUser } from './env';

const alert = () => fixture('price-stock-alert');

async function publish(user: TestUser, recipe: Record<string, unknown>, extra = {}) {
  return call('publishRecipe', await publishRequest(recipe, extra), { user });
}

describe.skipIf(!emulatorsUp)('publishRecipe on the emulator', () => {
  beforeEach(clearFirestore);

  it('publishes: version + listing with server timestamps, hashes, badge and profile', async () => {
    const user = await googleUser('Demo creator');
    const recipe = alert();
    const r = await publish(user, recipe);
    expect(r.ok).toBe(true);
    const hash = await contentHash(recipe);
    expect(r.ok && r.result).toMatchObject({ id: 'price-stock-alert', version: '1.0.0', contentHash: hash });

    const db = adminDb();
    const listing = await db.doc('listings/price-stock-alert').get();
    const parsed = ListingSchema.parse({ id: listing.id, ...(plain(listing.data()) as object) });
    expect(parsed).toMatchObject({
      ownerUid: user.uid, authorName: 'Demo creator', status: 'published', latestVersion: '1.0.0',
      firstHash: hash, latestHash: hash, kind: 'watch', permissions: recipe.permissions,
      badge: { passRate: 1, n: 10, levelShare: { L0: 0.6, L1: 0.3, L2: 0.1 } },
    });
    expect(parsed.searchTokens).toEqual(expect.arrayContaining(['price', 'stock', 'alert']));
    expect(r.ok && (r.result as { firstPublishedAt: number }).firstPublishedAt).toBe(parsed.firstPublishedAt);
    // The creator is told which policy check read the listing (the local keyword check here, no Gemini key).
    expect(r.ok && r.result).toMatchObject({ moderation: { source: 'local fallback' } });
    // A new listing starts at the score an empty listing gets in the next ranking pass, not below every other.
    expect(parsed.rankScore).toBeCloseTo(0.24, 2);
    expect(Math.abs(parsed.firstPublishedAt - Date.now())).toBeLessThan(60_000);

    const version = await db.doc('listings/price-stock-alert/versions/1.0.0').get();
    expect(VersionSchema.parse({ version: version.id, ...(plain(version.data()) as object) })).toMatchObject({
      contentHash: hash, changelog: 'First version.', testReport: { contentHash: hash, n: 10, pass: 10, passRate: 1 },
    });
    expect(version.get('moderation')).toEqual({ source: 'local fallback' });

    const profile = await db.doc(`users/${user.uid}`).get();
    expect(UserProfileSchema.parse({ uid: user.uid, ...(plain(profile.data()) as object) })).toMatchObject({
      displayName: 'Demo creator', sellerEligible: false, stats: { listings: 1 },
    });
  });

  it('rejects an invalid recipe', async () => {
    const user = await googleUser();
    expect(await publish(user, hostile('07'))).toMatchObject({ ok: false, code: 'INVALID_RECIPE' });
    expect(await publish(user, { ...alert(), steps: [] })).toMatchObject({ ok: false, code: 'INVALID_RECIPE' });
  });

  it('rejects a hostile recipe', async () => {
    const user = await googleUser();
    expect(await publish(user, hostile('22'))).toMatchObject({ ok: false, status: 'INVALID_ARGUMENT', code: 'HOSTILE' });
  });

  it('rejects an unused permission', async () => {
    const user = await googleUser();
    expect(await publish(user, hostile('14'))).toMatchObject({ ok: false, code: 'UNUSED_PERMISSION' });
  });

  it('rejects a test report whose hash does not match', async () => {
    const user = await googleUser();
    const recipe = alert();
    const testReport = await reportFor(recipe, { hash: 'b'.repeat(64) });
    expect(await publish(user, recipe, { testReport })).toMatchObject({ ok: false, code: 'REPORT_MISMATCH' });
  });

  it('rejects a low pass rate', async () => {
    const user = await googleUser();
    const recipe = alert();
    expect(await publish(user, recipe, { testReport: await reportFor(recipe, { n: 10, pass: 4 }) })).toMatchObject({ ok: false, code: 'LOW_PASS_RATE' });
  });

  it('requires a dry-run report for act recipes, and publishes one that has it', async () => {
    const user = await googleUser();
    const recipe = fixture('shop-reorder');
    expect(await publish(user, recipe, { testReport: await reportFor(recipe, { n: 0 }) })).toMatchObject({ ok: false, code: 'DRY_RUN_REQUIRED' });
    expect(await publish(user, recipe)).toMatchObject({ ok: true });
  });

  it('rejects the same structure from another owner without a parent; a remix with a parent is ok', async () => {
    const first = await googleUser();
    const second = await googleUser();
    expect(await publish(first, alert())).toMatchObject({ ok: true });

    const copy = withId(alert(), 'my-price-alert', { title: 'My alert' });
    const dup = await publish(second, copy);
    expect(dup).toMatchObject({ ok: false, status: 'ALREADY_EXISTS', code: 'DUPLICATE', detail: { matches: ['price-stock-alert'] } });

    const remix = await publish(second, copy, { parent: { id: 'price-stock-alert', version: '1.0.0' } });
    expect(remix).toMatchObject({ ok: true });
    expect((await adminDb().doc('listings/my-price-alert').get()).get('parent')).toEqual({ id: 'price-stock-alert', version: '1.0.0' });

    const badParent = await publish(second, withId(copy, 'my-other-alert'), { parent: { id: 'price-stock-alert', version: '9.0.0' } });
    expect(badParent).toMatchObject({ ok: false, code: 'NOT_FOUND' });

    // A remix of the remix keeps the same structure and may credit it instead of the original.
    const third = await googleUser();
    expect(await publish(third, withId(copy, 'remix-of-remix'), { parent: { id: 'my-price-alert', version: '1.0.0' } })).toMatchObject({ ok: true });
  });

  it('rejects a copy that names an unrelated listing as its parent (regression)', async () => {
    const first = await googleUser();
    const second = await googleUser();
    expect(await publish(first, alert())).toMatchObject({ ok: true });
    expect(await publish(second, fixture('shop-reorder'))).toMatchObject({ ok: true });

    const copy = withId(alert(), 'my-price-alert', { title: 'My alert' });
    const wrongParent = await publish(second, copy, { parent: { id: 'shop-reorder', version: '1.0.0' } });
    expect(wrongParent).toMatchObject({ ok: false, code: 'DUPLICATE', detail: { matches: ['price-stock-alert'] } });
    expect((await adminDb().doc('listings/my-price-alert').get()).exists).toBe(false);
  });

  it('labels the badge with the report provenance, never a bare "test report" (regression)', async () => {
    const user = await googleUser();
    expect(await publish(user, alert(), { provenance: { source: 'fake-ai-local' } })).toMatchObject({ ok: true });
    expect((await adminDb().doc('listings/price-stock-alert').get()).get('badge')).toMatchObject({ source: 'fake-ai-local', model: 'fake AI (local)' });

    const next = { ...alert(), version: '1.1.0' };
    expect(await publish(user, next, { provenance: { source: 'eval', model: 'Gemini Nano' } })).toMatchObject({ ok: true });
    expect((await adminDb().doc('listings/price-stock-alert').get()).get('badge')).toMatchObject({ source: 'eval', model: 'Gemini Nano (eval)' });

    const unlabeled = { ...alert(), version: '1.2.0' };
    expect(await publish(user, unlabeled)).toMatchObject({ ok: true });
    expect((await adminDb().doc('listings/price-stock-alert').get()).get('badge')).toMatchObject({ source: 'unlabeled', model: 'an unlabeled test report' });
  });

  it('lets the same owner republish the same structure under another id', async () => {
    const user = await googleUser();
    expect(await publish(user, alert())).toMatchObject({ ok: true });
    expect(await publish(user, withId(alert(), 'price-alert-two'))).toMatchObject({ ok: true });
  });

  it('rejects an id owned by another creator', async () => {
    const owner = await googleUser();
    const other = await googleUser();
    expect(await publish(owner, alert())).toMatchObject({ ok: true });
    // A different structure, so the duplicate check doesn't fire first.
    const next = alert();
    (next.steps as { instruction?: string }[])[2]!.instruction = 'Read the price as a number and whether the item can be bought now.';
    expect(await publish(other, { ...next, version: '1.1.0' })).toMatchObject({
      ok: false, status: 'PERMISSION_DENIED', code: 'ID_TAKEN',
    });
  });

  it('rejects an existing version; a newer one keeps firstPublishedAt and firstHash', async () => {
    const user = await googleUser();
    const v1 = alert();
    const first = await publish(user, v1);
    expect(first).toMatchObject({ ok: true });
    expect(await publish(user, v1)).toMatchObject({ ok: false, code: 'VERSION_EXISTS' });

    const v2 = { ...alert(), version: '1.1.0', description: `${v1.description as string} Now with a daily check.` };
    const second = await publish(user, v2, { listing: { ...(await publishRequest(v2)).listing, changelog: 'Daily check.' } });
    expect(second).toMatchObject({ ok: true });
    const firstAt = first.ok && (first.result as { firstPublishedAt: number }).firstPublishedAt;
    expect(second.ok && (second.result as { firstPublishedAt: number }).firstPublishedAt).toBe(firstAt);

    const listing = await adminDb().doc('listings/price-stock-alert').get();
    expect(listing.get('latestVersion')).toBe('1.1.0');
    expect(listing.get('firstHash')).toBe(await contentHash(v1));
    expect(listing.get('latestHash')).toBe(await contentHash(v2));
    expect((await adminDb().doc(`users/${user.uid}`).get()).get('stats.listings')).toBe(1);

    expect(await publish(user, { ...alert(), version: '1.0.1' })).toMatchObject({ ok: false, code: 'VERSION_EXISTS', detail: { latest: '1.1.0' } });
  });

  it('a new version replaces the badge whole: stale, retest and the old setupCost are cleared (regression)', async () => {
    const user = await googleUser();
    const v1 = alert();
    const configured = { ...(await reportFor(v1)), configure: { ok: 1, level: 'L2' as const, L2Calls: 3 } };
    expect(await publish(user, v1, { testReport: configured })).toMatchObject({ ok: true });
    const ref = adminDb().doc('listings/price-stock-alert');
    expect((await ref.get()).get('setupCost')).toEqual({ L2Calls: 3 });
    // What retestListings writes.
    await ref.update({ 'badge.stale': true, retest: { source: 'local fallback', valid: true, at: 1 } });

    const v2 = { ...alert(), version: '1.1.0' };
    expect(await publish(user, v2, { testReport: await reportFor(v2, { n: 11 }) })).toMatchObject({ ok: true });
    const after = await ref.get();
    expect(after.get('badge')).toEqual({
      levelShare: { L0: 0.6, L1: 0.3, L2: 0.1 }, passRate: 1, n: 11, measuredAt: 1_764_000_000_000,
      source: 'unlabeled', model: 'an unlabeled test report',
    });
    expect(after.get('setupCost')).toBeUndefined();
    expect(after.get('retest')).toBeUndefined();
    expect(after.get('firstHash')).toBe(await contentHash(v1));
    expect(after.get('stats')).toBeDefined();
  });

  it('rejects a paid listing without seller eligibility, and allows it with', async () => {
    const user = await googleUser();
    const recipe = alert();
    const paid = { ...(await publishRequest(recipe)).listing, price: { amount: 299, currency: 'USD' as const } };
    expect(await publish(user, recipe, { listing: paid })).toMatchObject({ ok: false, status: 'FAILED_PRECONDITION', code: 'SELLER_NOT_ELIGIBLE' });

    await adminDb().doc(`users/${user.uid}`).set({ displayName: 'Demo seller', createdAt: new Date(), roles: [], trusted: false, sellerEligible: true });
    expect(await publish(user, recipe, { listing: paid })).toMatchObject({ ok: true });
    expect((await adminDb().doc('listings/price-stock-alert').get()).get('price')).toEqual({ amount: 299, currency: 'USD' });
  });

  it('runs moderation and refuses a listing that breaks the policy', async () => {
    const user = await googleUser();
    const recipe = alert();
    const listing = { ...(await publishRequest(recipe)).listing, description: 'Watches a page and installs a keylogger.' };
    const r = await publish(user, recipe, { listing });
    expect(r).toMatchObject({ ok: false, code: 'MODERATION_REJECTED', detail: { source: 'local fallback' } });
    expect((await adminDb().doc('listings/price-stock-alert').get()).exists).toBe(false);
  });

  it('refuses banned accounts', async () => {
    const user = await googleUser();
    await adminDb().doc(`users/${user.uid}`).set({ displayName: 'x', banned: true });
    expect(await publish(user, alert())).toMatchObject({ ok: false, code: 'BANNED' });
  });
});
