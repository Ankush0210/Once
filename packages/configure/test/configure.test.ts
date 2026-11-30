import { describe, expect, it } from 'vitest';
import { applyRules, parseHtml } from '@once/runtime';
import { score } from '@once/runtime/act/fingerprint';
import { DEMO_ORIGIN, FakeTabDriver, snapshotHtml } from '@once/runtime/testing';
import { BindingSchema, RecipeSchema, validateRecipe, type Binding } from '@once/spec';
import { configure, configureRecipe, DEFAULT_MATCH_WORDS, setupCostSummary, SKIP_LABEL } from '../src/index';
import {
  fieldCid, fieldPicks, goodFieldPicks, KEYS, NAMES, priceInputs, priceRecipe, PRODUCT_URL, SHOP, shopInputs, shopRecipe,
  targetRules, world, type TargetKey,
} from './helpers';

const PAGES: Record<TargetKey, string> = {
  search: '/demo/shop', firstResult: '/demo/shop/search?q=kettle', addToCart: '/demo/shop/product/kettle', cart: '/demo/shop', placeOrder: '/demo/shop/checkout',
};

/** Every locator finds exactly its element on its page, the way L0 accepts it at run time. */
async function resolvesAtL0(b: Binding, layout: 'v1' | 'v2'): Promise<Record<string, string>> {
  const d = new FakeTabDriver({ layout });
  const out: Record<string, string> = {};
  for (const [k, e] of Object.entries(b.locators ?? {})) {
    const { tabId } = await d.open(DEMO_ORIGIN + PAGES[k as TargetKey], { background: true });
    const hs = await d.query(tabId, e.locator);
    out[k] = hs.length === 1 && score(hs[0]!.fingerprint, e.fingerprint) >= 0.8 ? hs[0]!.fingerprint.name : `miss (${hs.length})`;
  }
  return out;
}

describe('configure: fields (price-stock-alert on the demo product page)', () => {
  it('v1 succeeds at L1 with one device call and no cloud', async () => {
    const w = world({ device: [goodFieldPicks('v1')] });
    const r = await configureRecipe(priceRecipe(), priceInputs, w.ctx);
    expect(r.issues).toEqual([]);
    const b = r.bindings.product!;
    expect(BindingSchema.safeParse(b).success).toBe(true);
    expect(b).toMatchObject({ recipeId: 'price-stock-alert', bindingId: 'product', url: PRODUCT_URL, createdBy: 'L1', status: 'ok', staleCount: 0 });
    expect(b.tested.values).toEqual({ price: 24.99, inStock: true });
    expect(b.tested.pageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(b.rules?.find((x) => x.field === 'inStock')).toMatchObject({ parse: 'match', match: DEFAULT_MATCH_WORDS });
    expect(r.cost).toEqual({ product: { L1Calls: 1, L2Calls: 0 } });
    expect(w.cloud.calls).toHaveLength(0);
    expect(w.asks).toEqual([]);
    // The rules are the L0 path: they read the same values from the page, and not from the v2 layout.
    expect(applyRules(snapshotHtml('pages-product-v1'), b.rules!, parseHtml)).toEqual({ ok: true, value: { price: 24.99, inStock: true } });
    expect(applyRules(snapshotHtml('pages-product-v2'), b.rules!, parseHtml).ok).toBe(false);
  });

  it('a wrong Nano pick fails the live test, then L2 succeeds with the failure in its prompt', async () => {
    const wrong = fieldPicks({ price: fieldCid('v1', 'Blue enamel kettle'), inStock: fieldCid('v1', 'In stock') });
    const w = world({ device: [wrong], cloud: [goodFieldPicks('v1')] });
    const r = await configureRecipe(priceRecipe(), priceInputs, w.ctx);
    expect(r.issues).toEqual([]);
    expect(r.bindings.product).toMatchObject({ createdBy: 'L2' });
    expect(r.cost.product).toEqual({ L1Calls: 1, L2Calls: 1 });
    // Only the failing field goes to L2, and the prompt says why the first pick failed.
    const l2 = w.cloud.calls[0]!.text;
    expect(l2).toMatch(/^price — /m);
    expect(l2).not.toMatch(/^inStock — /m);
    expect(l2).toContain('Earlier picks failed: price: price has no price');
    // The preview is exactly what was sent, never cut (packages/ai consent.ts).
    expect(w.asks).toEqual([{ purpose: 'configure', preview: w.cloud.calls[0]!.prompt.userText }]);
  });

  it('device unavailable → L2 directly', async () => {
    const w = world({ deviceAvailable: false, cloud: [goodFieldPicks('v1')] });
    const r = await configureRecipe(priceRecipe(), priceInputs, w.ctx);
    expect(r.bindings.product).toMatchObject({ createdBy: 'L2' });
    expect(r.cost.product).toEqual({ L1Calls: 0, L2Calls: 1 });
    expect(w.device.calls).toHaveLength(0);
  });

  it('consent declined → issue offering "use on-device AI each run", nothing sent', async () => {
    const w = world({ deviceAvailable: false, cloud: [goodFieldPicks('v1')], answer: { ok: false } });
    const r = await configure(priceRecipe(), priceInputs, w.ctx);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toHaveLength(1);
    const i = r.error[0]!;
    expect(i).toMatchObject({ bindingId: 'product', code: 'consent_declined', items: ['price', 'inStock'], options: ['retry', 'skip'], skipLabel: SKIP_LABEL });
    expect(i.message).toContain('use on-device AI each run');
    expect(SKIP_LABEL).toBe('Skip, use on-device AI each run');
    expect(w.cloud.calls).toHaveLength(0);
  });

  it('a remembered "never" declines without asking', async () => {
    const w = world({ deviceAvailable: false, cloud: [goodFieldPicks('v1')], consent: { 'price-stock-alert': { configure: 'never' } } });
    const r = await configureRecipe(priceRecipe(), priceInputs, w.ctx);
    expect(r.issues[0]?.code).toBe('consent_declined');
    expect(w.asks).toEqual([]);
  });

  it('setup quota exhausted → stops at L1 with an issue', async () => {
    const wrong = fieldPicks({ price: 'none', inStock: 'none' });
    const w = world({ device: [wrong], cloud: [goodFieldPicks('v1')], policy: { quotas: { ...world().ctx.policy().quotas, setupPerInstall: 0 } } });
    const r = await configureRecipe(priceRecipe(), priceInputs, w.ctx);
    expect(r.issues[0]).toMatchObject({ code: 'quota_reached', items: ['price', 'inStock'] });
    expect(r.issues[0]!.message).toContain("On-device AI couldn't help");
    expect(r.cost.product).toEqual({ L1Calls: 1, L2Calls: 0 });
    expect(w.asks).toEqual([]);
  });

  it('spends setup quota per cloud call, scoped to the install', async () => {
    const w = world({ deviceAvailable: false, cloud: [goodFieldPicks('v1')], ctx: { installId: 'inst1' } });
    const before = await w.ctx.quota.remaining('setup', { installId: 'inst1' });
    await configureRecipe(priceRecipe(), priceInputs, w.ctx);
    expect(await w.ctx.quota.remaining('setup', { installId: 'inst1' })).toBe(before - 1);
    expect(await w.ctx.quota.remaining('setup', { installId: 'other' })).toBe(before);
  });

  it('a recipe without cloud.ai, or offline, can only use the device', async () => {
    const noCloud = priceRecipe({ permissions: ['net.fetch', 'storage.local', 'notify'] });
    const w = world({ deviceAvailable: false, cloud: [goodFieldPicks('v1')] });
    expect((await configureRecipe(noCloud, priceInputs, w.ctx)).issues[0]?.code).toBe('cloud_unavailable');
    const off = world({ deviceAvailable: false, cloud: [goodFieldPicks('v1')], ctx: { online: () => false } });
    expect((await configureRecipe(priceRecipe(), priceInputs, off.ctx)).issues[0]?.code).toBe('offline');
    expect(w.cloud.calls.length + off.cloud.calls.length).toBe(0);
  });

  it('an unavailable cloud model (no real project) never asks for consent (E2E found the dialog)', async () => {
    const w = world({ deviceAvailable: false, cloud: [goodFieldPicks('v1')] });
    w.cloud.setAvailable(false);
    const r = await configureRecipe(priceRecipe(), priceInputs, w.ctx);
    expect(r.issues[0]?.code).toBe('cloud_unavailable');
    expect(w.asks).toEqual([]);
    expect(w.cloud.calls).toHaveLength(0);
  });

  it('an unreachable or disallowed page is an issue, not a crash', async () => {
    const w = world({ device: [goodFieldPicks('v1')] });
    const missing = await configureRecipe(priceRecipe(), { ...priceInputs, url: `${DEMO_ORIGIN}/nope` }, w.ctx);
    expect(missing.issues[0]).toMatchObject({ code: 'page_unavailable', failures: ['HTTP 404'] });
    const local = world({ device: [goodFieldPicks('v1')], ctx: { allowLocalhost: false } });
    expect((await configureRecipe(priceRecipe(), priceInputs, local.ctx)).issues[0]?.code).toBe('page_unavailable');
    expect(w.device.calls.length + local.device.calls.length).toBe(0);
  });

  it('an unreadable model reply falls through to the next level', async () => {
    const w = world({ device: [{ raw: 'sure!' }], cloud: [goodFieldPicks('v1')] });
    const r = await configureRecipe(priceRecipe(), priceInputs, w.ctx);
    expect(r.bindings.product?.createdBy).toBe('L2');
    expect(w.cloud.calls[0]!.text).toContain('L1: unreadable reply');
  });
});

describe('configure: targets (shop on the demo shop, targets on four pages)', () => {
  it('the recipe with per-target pages validates', () => {
    expect(validateRecipe(shopRecipe(), { allowLocalhost: true }).ok).toBe(true);
  });

  it('v1 succeeds at L1: one device call per page, every locator resolves at L0', async () => {
    const w = world({ device: await targetRules('v1') });
    const r = await configureRecipe(shopRecipe(), shopInputs, w.ctx);
    expect(r.issues).toEqual([]);
    const b = r.bindings.shop!;
    expect(BindingSchema.safeParse(b).success).toBe(true);
    expect(b).toMatchObject({ bindingId: 'shop', url: SHOP, createdBy: 'L1', status: 'ok' });
    expect(Object.keys(b.locators!)).toEqual(KEYS);
    expect(r.cost.shop).toEqual({ L1Calls: 4, L2Calls: 0 });
    expect(await resolvesAtL0(b, 'v1')).toEqual(NAMES.v1);
    // One tab, visited page by page, closed at the end; and it never clicked or typed.
    expect(w.tabs.opened).toHaveLength(1);
    expect(w.tabs.closed).toEqual([w.tabs.opened[0]!.tabId]);
    expect(w.tabs.actions).toEqual([]);
    expect(w.tabs.history.map((h) => h.url)).toEqual([SHOP, `${SHOP}/search?q=kettle`, `${SHOP}/product/kettle`, `${SHOP}/checkout`]);
  });

  it('a wrong Nano pick (a commit control or the wrong role) fails the live test → L2 succeeds', async () => {
    const device = [
      ...(await targetRules('v1', { addToCart: 'Delete account' })).filter((x) => String(x.match).includes('addToCart')),
      ...(await targetRules('v1', { cart: 'Search products', search: 'Search products' })).filter((x) => String(x.match).includes('search')),
      ...(await targetRules('v1')),
    ];
    const w = world({ device, cloud: await targetRules('v1') });
    const r = await configureRecipe(shopRecipe(), shopInputs, w.ctx);
    expect(r.issues).toEqual([]);
    expect(r.bindings.shop?.createdBy).toBe('L2');
    expect(await resolvesAtL0(r.bindings.shop!, 'v1')).toEqual(NAMES.v1);
    expect(r.cost.shop).toEqual({ L1Calls: 4, L2Calls: 2 });
    const l2 = w.cloud.calls.map((c) => c.text).join('\n');
    expect(l2).toContain('addToCart: "Delete account" looks like a commit control');
    expect(l2).toContain('cart: same element as search');
    // Each page's outline is a different payload: each is previewed before it is sent (review finding).
    expect(w.asks).toHaveLength(2);
    expect(w.asks.map((a) => a.preview)).toEqual(w.cloud.calls.map((c) => c.prompt.userText));
  });

  it('regression: every page outline sent to the cloud was previewed first, unless "always" is remembered', async () => {
    const quotas = { ...world().ctx.policy().quotas, setupPerInstall: 10 };
    const w = world({ deviceAvailable: false, cloud: await targetRules('v1'), policy: { quotas } });
    const r = await configureRecipe(shopRecipe(), shopInputs, w.ctx);
    expect(r.issues).toEqual([]);
    expect(w.cloud.calls).toHaveLength(4);
    expect(new Set(w.cloud.calls.map((c) => c.prompt.userText)).size).toBe(4);
    expect(w.asks.map((a) => a.preview)).toEqual(w.cloud.calls.map((c) => c.prompt.userText));

    // "Always allow" on the first dialog is stored per recipe and purpose; later pages then need no dialog.
    const a = world({ deviceAvailable: false, cloud: await targetRules('v1'), policy: { quotas }, answer: { ok: true, remember: 'always' } });
    await configureRecipe(shopRecipe(), shopInputs, a.ctx);
    expect(a.asks).toHaveLength(1);
    expect(a.cloud.calls).toHaveLength(4);
    expect(a.consent.state['shop-reorder']?.configure).toBe('always');

    // Allowing the first page but declining the second sends only the first, and asks no more.
    let n = 0;
    const d = world({ deviceAvailable: false, cloud: await targetRules('v1'), policy: { quotas } });
    d.ctx.consent.ask = async (req) => { d.asks.push({ purpose: req.purpose, preview: req.preview }); return { ok: n++ === 0 }; };
    const declined = await configureRecipe(shopRecipe(), shopInputs, d.ctx);
    expect(d.cloud.calls.map((c) => c.prompt.userText)).toEqual([d.asks[0]!.preview]);
    expect(d.asks).toHaveLength(2);
    expect(declined.issues[0]).toMatchObject({ code: 'consent_declined', items: ['firstResult', 'addToCart', 'placeOrder'] });
  });

  it('a target not on its page leaves a partial binding and an issue', async () => {
    const recipe = shopRecipe({ targets: { ...shopRecipe().targets, addToCart: { description: 'The button that adds this product to the cart', role: 'button', binding: 'shop' } } });
    const withoutAdd = (await targetRules('v1')).map((x) => ({
      ...x, json: { picks: (x.json as { picks: { key: string; cid: string }[] }).picks.map((p) => (p.key === 'addToCart' ? { ...p, cid: 'none' } : p)) },
    }));
    const w = world({ device: withoutAdd, cloud: withoutAdd });
    const r = await configureRecipe(recipe, shopInputs, w.ctx);
    expect(Object.keys(r.bindings.shop!.locators!)).toEqual(['search', 'firstResult', 'cart', 'placeOrder']);
    expect(r.issues).toEqual([expect.objectContaining({ code: 'not_found', items: ['addToCart'] })]);
    expect((await configure(recipe, shopInputs, w.ctx)).ok).toBe(false);
  });

  it('device unavailable → L2 for every page; consent declined → issue, no binding', async () => {
    const quotas = { ...world().ctx.policy().quotas, setupPerInstall: 10 };
    const w = world({ deviceAvailable: false, cloud: await targetRules('v1'), policy: { quotas } });
    const r = await configureRecipe(shopRecipe(), shopInputs, w.ctx);
    expect(r.issues).toEqual([]);
    expect(r.bindings.shop?.createdBy).toBe('L2');
    expect(r.cost.shop).toEqual({ L1Calls: 0, L2Calls: 4 });
    expect(await w.ctx.quota.remaining('setup')).toBe(6);

    // The default setup quota (3 per install) runs out on the fourth page: a partial binding and an issue.
    const q = world({ deviceAvailable: false, cloud: await targetRules('v1') });
    const capped = await configureRecipe(shopRecipe(), shopInputs, q.ctx);
    expect(capped.cost.shop).toEqual({ L1Calls: 0, L2Calls: 3 });
    expect(capped.issues).toEqual([expect.objectContaining({ code: 'quota_reached', items: ['placeOrder'] })]);
    expect(Object.keys(capped.bindings.shop!.locators!)).toEqual(['search', 'firstResult', 'addToCart', 'cart']);

    const d = world({ deviceAvailable: false, cloud: await targetRules('v1'), answer: { ok: false } });
    const declined = await configureRecipe(shopRecipe(), shopInputs, d.ctx);
    expect(declined.bindings).toEqual({});
    expect(declined.issues).toHaveLength(1);
    expect(declined.issues[0]).toMatchObject({ code: 'consent_declined', items: KEYS });
    expect(declined.issues[0]!.message).toContain('use on-device AI each run');
    expect(d.asks).toHaveLength(1);
    expect(d.cloud.calls).toHaveLength(0);
  });

  it('a page outside the recipe sites is never opened', async () => {
    const recipe = shopRecipe({ targets: { ...shopRecipe().targets, placeOrder: { ...shopRecipe().targets!.placeOrder!, page: 'https://elsewhere.example/checkout' } } });
    const w = world({ device: await targetRules('v1') });
    const r = await configureRecipe(recipe, shopInputs, w.ctx);
    expect(r.issues[0]).toMatchObject({ code: 'site_lock', items: ['placeOrder'] });
    expect(w.tabs.history.map((h) => h.url)).not.toContain('https://elsewhere.example/checkout');
  });

  it('a formOnly binding needs no model', async () => {
    const recipe = RecipeSchema.parse({ ...shopRecipe(), setup: { bindings: [{ id: 'shop', purpose: 'The shop', page: '{{inputs.shopUrl}}', kind: 'targets', targets: KEYS, formOnly: true }] } });
    const w = world();
    const r = await configureRecipe(recipe, shopInputs, w.ctx);
    expect(r.bindings.shop).toMatchObject({ createdBy: 'L0', url: SHOP });
    expect(r.total).toEqual({ L1Calls: 0, L2Calls: 0 });
  });
});

describe('setup cost (LLD §8.3)', () => {
  it('reports the median cloud calls, or no cloud needed', () => {
    expect(setupCostSummary([{ L1Calls: 4, L2Calls: 0 }, { L1Calls: 4, L2Calls: 0 }])).toEqual({ medianL2: 0, text: 'No cloud needed for setup' });
    expect(setupCostSummary([{ L1Calls: 4, L2Calls: 2 }, { L1Calls: 0, L2Calls: 4 }, { L1Calls: 4, L2Calls: 1 }]).text).toBe('Setup uses cloud AI about 2 times');
    expect(setupCostSummary([{ L1Calls: 0, L2Calls: 1 }]).text).toBe('Setup uses cloud AI about 1 time');
    expect(setupCostSummary([]).medianL2).toBe(0);
  });
});
