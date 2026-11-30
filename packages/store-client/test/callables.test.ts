import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RECIPES, testReport, H } from './helpers';

const fx = vi.hoisted(() => ({
  handler: vi.fn<(name: string, data: unknown) => Promise<unknown>>(),
}));
vi.mock('firebase/functions', () => ({
  httpsCallable: (_fns: unknown, name: string) => async (data: unknown) => ({ data: await fx.handler(name, data) }),
}));

const c = await import('../src/callables');
const fb = { functions: {} } as never;
const httpsError = (code: string, message: string, details?: unknown) => Object.assign(new Error(message), { code: `functions/${code}`, details });

beforeEach(() => fx.handler.mockReset());

const publishReq = {
  recipe: RECIPES.priceStockAlert,
  listing: { title: 'Price and stock alert', description: 'Alerts', category: 'shopping' as const, tags: ['price'], price: { amount: 0, currency: 'USD' as const }, changelog: 'First' },
  testReport: testReport(),
};

describe('callFunction', () => {
  it('publishRecipe: sends the validated request and parses the response', async () => {
    fx.handler.mockResolvedValue({ id: 'price-stock-alert', version: '1.0.0', contentHash: H, firstPublishedAt: 123 });
    const r = await c.publishRecipe(fb, publishReq);
    expect(r).toEqual({ ok: true, value: { id: 'price-stock-alert', version: '1.0.0', contentHash: H, firstPublishedAt: 123 } });
    expect(fx.handler).toHaveBeenCalledWith('publishRecipe', expect.objectContaining({ recipe: expect.objectContaining({ id: 'price-stock-alert' }) }));
  });

  it('rejects an invalid request before any network call', async () => {
    const r = await c.publishRecipe(fb, { ...publishReq, recipe: { ...publishReq.recipe, id: 'Bad Id' } });
    expect(r).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    expect(fx.handler).not.toHaveBeenCalled();
  });

  it('reportRun: counts only; content fields are rejected', async () => {
    fx.handler.mockResolvedValue({ ok: true });
    const run = { recipeId: 'price-stock-alert', version: '1.0.0', ok: true, levels: { L0: 2, L1: 1, L2: 0 }, ms: 1200 };
    expect(await c.reportRun(fb, run)).toEqual({ ok: true, value: { ok: true } });
    const leaky = { ...run, outputs: { price: 9 }, pageText: 'secret' } as never;
    expect(await c.reportRun(fb, leaky)).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    expect(fx.handler).toHaveBeenCalledTimes(1);
  });

  it('maps typed HttpsError details to StoreError codes', async () => {
    fx.handler.mockRejectedValueOnce(httpsError('already-exists', 'Same structure as another listing', { code: 'DUPLICATE', detail: { id: 'x-y-z' } }));
    expect(await c.publishRecipe(fb, publishReq)).toEqual({ ok: false, error: { code: 'DUPLICATE', message: 'Same structure as another listing', detail: { id: 'x-y-z' } } });
  });

  it('maps plain callable codes', async () => {
    fx.handler.mockRejectedValueOnce(httpsError('resource-exhausted', 'Too many'));
    expect(await c.recordInstall(fb, { recipeId: 'price-stock-alert', version: '1.0.0' })).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    fx.handler.mockRejectedValueOnce(httpsError('unauthenticated', 'Sign in'));
    expect(await c.submitReview(fb, { recipeId: 'price-stock-alert', rating: 5, text: '' })).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    fx.handler.mockRejectedValueOnce(new Error('boom'));
    expect(await c.adminAction(fb, { action: 'ban', target: 'u1' })).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('INTERNAL on a malformed response', async () => {
    fx.handler.mockResolvedValue({ orderId: 5 });
    expect(await c.createTestOrder(fb, { recipeId: 'shop-reorder' })).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });

  it('every wrapper calls its own function name', async () => {
    const calls: [string, (fb: never) => Promise<unknown>, unknown][] = [
      ['recordInstall', (f) => c.recordInstall(f, { recipeId: 'abc', version: '1.0.0' }), { ok: true }],
      ['submitReview', (f) => c.submitReview(f, { recipeId: 'abc', rating: 4, text: 'good' }), { ok: true }],
      ['replyReview', (f) => c.replyReview(f, { recipeId: 'abc', reviewerUid: 'bob', text: 'thanks' }), { ok: true }],
      ['createTestOrder', (f) => c.createTestOrder(f, { recipeId: 'abc' }), { orderId: 'o1', created: true }],
      ['reportListing', (f) => c.reportListing(f, { recipeId: 'abc', reason: 'spam', text: '' }), { reportId: 'r1' }],
      ['adminAction', (f) => c.adminAction(f, { action: 'unpublish', target: 'abc' }), { ok: true }],
      ['getIconUploadUrl', (f) => c.getIconUploadUrl(f, { recipeId: 'abc' }), { uploadId: 'u1', url: 'http://127.0.0.1:9199/up', expiresAt: 1, maxBytes: 262144, contentType: 'image/png' }],
      ['demoControl', (f) => c.demoControl(f, { layout: 'v2', key: 'k' }), { state: { layout: 'v2', resultsPosted: false, price: 10, inStock: true } }],
      ['demoStore', (f) => c.demoStore(f, { action: 'grantSeller' }), { ok: true }],
    ];
    for (const [name, call, res] of calls) {
      fx.handler.mockResolvedValueOnce(res);
      expect(await call(fb)).toEqual({ ok: true, value: res });
      expect(fx.handler).toHaveBeenLastCalledWith(name, expect.anything());
    }
  });
});

describe('uploadIcon', () => {
  const upload = { uploadId: 'u1', url: 'http://127.0.0.1:9199/up', expiresAt: 1, maxBytes: 262144, contentType: 'image/png' as const };
  const png = (extra = 0) => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(extra).fill(0)])], { type: 'image/png' });

  it('PUTs the PNG and returns the upload id', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 200 }));
    expect(await c.uploadIcon(upload, png(), fetchFn as never)).toEqual({ ok: true, value: 'u1' });
    expect(fetchFn).toHaveBeenCalledWith(upload.url, expect.objectContaining({ method: 'PUT', headers: { 'Content-Type': 'image/png' } }));
  });

  it('rejects non-PNG and oversize files locally', async () => {
    const fetchFn = vi.fn();
    expect(await c.uploadIcon(upload, new Blob(['GIF89a..'], { type: 'image/gif' }), fetchFn as never)).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    expect(await c.uploadIcon(upload, png(256 * 1024), fetchFn as never)).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('maps HTTP failures', async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 403 }));
    expect(await c.uploadIcon(upload, png(), fetchFn as never)).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
  });
});
