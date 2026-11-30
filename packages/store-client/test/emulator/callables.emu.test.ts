// Every callable wrapper through the real client SDK against the functions, auth, Firestore and Storage
// emulators (TESTING §5, card C13). Run with: pnpm --filter @once/store-client test:emu.
// The cases share one store and run in order: publish, install, run, review, buy, report, moderate.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { contentHash, type Recipe, type TestReport } from '@once/spec';
import { ensureSignedIn, signInLocalGoogle, signOut } from '../../src/auth';
import {
  adminAction, createTestOrder, demoControl, getIconUploadUrl, publishRecipe, recordInstall, replyReview, reportListing,
  reportRun, submitReview, uploadIcon,
} from '../../src/callables';
import { initOnce, type OnceFirebase } from '../../src/firebase';
import { getDemoState, getVersion, hasEntitlement, iconUrl } from '../../src/reads';
import type { PublishRecipeRequest } from '../../src/types';
import { listingDoc, RECIPES, versionDoc } from '../helpers';
import { read, requireEmulators, rulesEnv, seed } from './env';

/** Emulator-only demo key (apps/functions/src/demo.ts LOCAL_DEMO_KEY). */
const LOCAL_DEMO_KEY = 'local-demo-key';
const ID = 'price-stock-alert';
const PAID = 'paid-alert';
const run = { version: '1.0.0', ok: true, levels: { L0: 2, L1: 1, L2: 0 }, ms: 900 };
const PNG = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], { type: 'image/png' });

let env: RulesTestEnvironment;
let fb: OnceFirebase;
const uids: Record<string, string> = {};
const tag = Date.now();

/** Signs in as a google.com-linked user (one account per name). */
async function as(name: 'creator' | 'buyer' | 'other' | 'admin'): Promise<string> {
  await signOut(fb);
  const u = await signInLocalGoogle(fb, `${name}-${tag}@example.com`, `Demo ${name}`);
  if (!u.ok) throw new Error(u.error.message);
  return (uids[name] = u.value.uid);
}
async function anonymous(): Promise<string> {
  await signOut(fb);
  const u = await ensureSignedIn(fb);
  if (!u.ok) throw new Error(u.error.message);
  return u.value.uid;
}

async function publishReq(recipe: Recipe, iconUploadId?: string): Promise<PublishRecipeRequest> {
  const hash = await contentHash(recipe);
  const testReport: TestReport = {
    id: recipe.id, version: recipe.version, n: 10, pass: 10, levels: { L0: 6, L1: 3, L2: 1 }, medianMs: { L0: 5, L1: 900 },
    cases: Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, pass: true, levels: {}, failedChecks: [], ms: 10 })),
    contentHash: hash, at: 1_764_000_000_000,
  };
  return {
    recipe,
    listing: {
      title: recipe.title, description: recipe.description, category: recipe.category, tags: ['demo'],
      price: { amount: 0, currency: 'USD' }, changelog: 'First version.', ...(iconUploadId ? { iconUploadId } : {}),
    },
    testReport,
  };
}

describe('store-client callables on the emulator', () => {
  beforeAll(async () => {
    requireEmulators();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    env = await rulesEnv();
    await env.clearFirestore();
    fb = initOnce({ useEmulators: true });
  });
  afterAll(async () => {
    await signOut(fb);
    await env?.cleanup();
  });

  it('publishRecipe: Google account required; publishes version + listing', async () => {
    await anonymous();
    expect(await publishRecipe(fb, await publishReq(RECIPES.priceStockAlert))).toMatchObject({ ok: false, error: { code: 'GOOGLE_REQUIRED' } });

    const creator = await as('creator');
    const r = await publishRecipe(fb, await publishReq(RECIPES.priceStockAlert));
    expect(r).toMatchObject({ ok: true, value: { id: ID, version: '1.0.0', contentHash: await contentHash(RECIPES.priceStockAlert) } });
    expect(await read(env, `listings/${ID}`)).toMatchObject({ ownerUid: creator, status: 'published', latestVersion: '1.0.0' });
    // Same version again: a typed gate error from the server.
    expect(await publishRecipe(fb, await publishReq(RECIPES.priceStockAlert))).toMatchObject({ ok: false, error: { code: 'VERSION_EXISTS' } });

    // A paid listing by the same creator, seeded (selling needs seller eligibility, which C10 tests).
    await seed(env, {
      [`listings/${PAID}`]: listingDoc({ ownerUid: creator, price: { amount: 500, currency: 'USD' } }),
      [`listings/${PAID}/versions/1.0.0`]: versionDoc(),
    });
  });

  it('getIconUploadUrl + uploadIcon, then a new version with the icon makes iconUrl resolve', async () => {
    expect(await iconUrl(fb, ID)).toMatchObject({ ok: false });
    await as('other');
    expect(await getIconUploadUrl(fb, { recipeId: ID })).toMatchObject({ ok: false, error: { code: 'ID_TAKEN' } });

    await as('creator');
    const upload = await getIconUploadUrl(fb, { recipeId: ID });
    expect(upload).toMatchObject({ ok: true, value: { contentType: 'image/png', maxBytes: 256 * 1024 } });
    if (!upload.ok) return;
    expect(await uploadIcon(upload.value, PNG)).toEqual({ ok: true, value: upload.value.uploadId });

    const next = { ...structuredClone(RECIPES.priceStockAlert), version: '1.1.0' };
    expect(await publishRecipe(fb, await publishReq(next, upload.value.uploadId))).toMatchObject({ ok: true, value: { version: '1.1.0' } });
    expect(await iconUrl(fb, ID)).toMatchObject({ ok: true, value: expect.stringContaining(`icons%2F${ID}.png`) });
  });

  it('recordInstall: counts installs; a paid listing needs an entitlement', async () => {
    await anonymous();
    expect(await recordInstall(fb, { recipeId: ID, version: '1.0.0' })).toEqual({ ok: true, value: { ok: true } });
    expect(await read(env, `listings/${ID}`)).toMatchObject({ stats: { installs: 1 } });
    expect(await recordInstall(fb, { recipeId: PAID, version: '1.0.0' })).toMatchObject({ ok: false, error: { code: 'NOT_ENTITLED' } });
    expect(await recordInstall(fb, { recipeId: ID, version: '9.9.9' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('reportRun: counts only (extra fields rejected before sending), writes the run mark', async () => {
    const buyer = await as('buyer');
    expect(await reportRun(fb, { recipeId: ID, ...run, text: 'page text' } as never)).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    expect(await reportRun(fb, { recipeId: ID, ...run })).toEqual({ ok: true, value: { ok: true } });
    expect(await read(env, `runMarks/${buyer}_${ID}`)).toMatchObject({ uid: buyer, recipeId: ID, count: 1 });
  });

  it('submitReview: needs a verified run; replyReview: creator only', async () => {
    await as('other');
    expect(await submitReview(fb, { recipeId: ID, rating: 4, text: 'Never ran it' })).toMatchObject({ ok: false, error: { code: 'NO_VERIFIED_RUN' } });

    const buyer = await as('buyer');
    expect(await submitReview(fb, { recipeId: ID, rating: 5, text: 'Caught a price drop.' })).toEqual({ ok: true, value: { ok: true } });
    expect(await read(env, `listings/${ID}`)).toMatchObject({ rating: { count: 1, sum: 5 } });
    expect(await replyReview(fb, { recipeId: ID, reviewerUid: buyer, text: 'Thanks!' })).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });

    await as('creator');
    expect(await replyReview(fb, { recipeId: ID, reviewerUid: buyer, text: 'Thanks!' })).toEqual({ ok: true, value: { ok: true } });
    expect(await read(env, `listings/${ID}/reviews/${buyer}`)).toMatchObject({ rating: 5, reply: { text: 'Thanks!' } });
  });

  it('createTestOrder: test mode, idempotent, free listings not for sale; unlocks the paid version', async () => {
    const buyer = await as('buyer');
    expect(await getVersion(fb, PAID)).toMatchObject({ ok: false, error: { code: 'NOT_ENTITLED' } });
    expect(await createTestOrder(fb, { recipeId: ID })).toMatchObject({ ok: false, error: { code: 'NOT_FOR_SALE' } });

    const first = await createTestOrder(fb, { recipeId: PAID });
    expect(first).toMatchObject({ ok: true, value: { created: true } });
    const again = await createTestOrder(fb, { recipeId: PAID });
    expect(again).toEqual({ ok: true, value: { orderId: first.ok ? first.value.orderId : '', created: false } });
    expect(await read(env, `orders/${first.ok ? first.value.orderId : 'x'}`)).toMatchObject({ buyerUid: buyer, mode: 'test', amount: 500 });

    expect(await hasEntitlement(fb, PAID)).toEqual({ ok: true, value: true });
    expect(await getVersion(fb, PAID)).toMatchObject({ ok: true, value: { version: '1.0.0' } });
    expect(await recordInstall(fb, { recipeId: PAID, version: '1.0.0' })).toEqual({ ok: true, value: { ok: true } });
  });

  it('reportListing: one open report per user and listing', async () => {
    const buyer = await as('buyer');
    expect(await reportListing(fb, { recipeId: ID, reason: 'broken', text: 'Price never updates.' })).toEqual({ ok: true, value: { reportId: `${buyer}_${ID}` } });
    expect(await reportListing(fb, { recipeId: ID, reason: 'spam', text: '' })).toEqual({ ok: true, value: { reportId: `${buyer}_${ID}` } });
    expect(await read(env, `listings/${ID}`)).toMatchObject({ stats: { reports: 1 } });
  });

  it('adminAction: admins only; resolves a report, unpublishes and restores', async () => {
    await as('buyer');
    const reportId = `${uids.buyer}_${ID}`;
    expect(await adminAction(fb, { action: 'resolveReport', target: reportId })).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });

    const admin = await as('admin');
    await seed(env, { [`users/${admin}`]: { displayName: 'Admin', createdAt: { toMillis: () => 1 }, roles: ['admin'] } });
    expect(await adminAction(fb, { action: 'resolveReport', target: reportId })).toEqual({ ok: true, value: { ok: true } });
    expect(await read(env, `reports/${reportId}`)).toMatchObject({ status: 'resolved', resolvedBy: admin });
    expect(await adminAction(fb, { action: 'unpublish', target: ID })).toEqual({ ok: true, value: { ok: true } });
    expect(await read(env, `listings/${ID}`)).toMatchObject({ status: 'removed' });
    expect(await adminAction(fb, { action: 'restore', target: ID })).toEqual({ ok: true, value: { ok: true } });
    expect(await adminAction(fb, { action: 'resolveReport', target: 'no-such-report' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('demoControl: needs the demo key (or admin); getDemoState reads the result', async () => {
    await anonymous();
    expect(await demoControl(fb, { layout: 'v2' })).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    const r = await demoControl(fb, { layout: 'v2', price: 17.5, key: LOCAL_DEMO_KEY });
    expect(r).toMatchObject({ ok: true, value: { state: { layout: 'v2', price: 17.5 } } });
    expect(await getDemoState(fb)).toMatchObject({ ok: true, value: { layout: 'v2', price: 17.5 } });
    expect(await demoControl(fb, { reset: true, key: LOCAL_DEMO_KEY })).toMatchObject({ ok: true, value: { state: { layout: 'v1' } } });
  });
});
