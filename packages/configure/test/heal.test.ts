import { describe, expect, it } from 'vitest';
import { createQuotaStore, DEFAULT_POLICY, FakeAIClient, memoryConsentStore } from '@once/ai';
import { applyRules, createLocatorEngine, parseHtml, type PendingLocators, type RunContext } from '@once/runtime';
import { score } from '@once/runtime/act/fingerprint';
import { DEMO_ORIGIN, FakeHost, FakeTabDriver, snapshotHtml } from '@once/runtime/testing';
import { BindingSchema, type Binding } from '@once/spec';
import { configureRecipe, heal, needsHeal, rollback, type PendingStore } from '../src/index';
import {
  goodFieldPicks, KEYS, NAMES, priceInputs, priceRecipe, setLayout, shopInputs, shopRecipe, targetRules, world, type TargetKey,
} from './helpers';

const PAGES: Record<TargetKey, string> = {
  search: '/demo/shop', firstResult: '/demo/shop/search?q=kettle', addToCart: '/demo/shop/product/kettle', cart: '/demo/shop', placeOrder: '/demo/shop/checkout',
};

/** v1 locators that fail on v2. firstResult and cart still resolve through the role+name fallback. */
const BROKEN: TargetKey[] = ['search', 'addToCart', 'placeOrder'];

const stale = (b: Binding): Binding => ({ ...b, status: 'stale', staleCount: 2 });

async function v1ShopBinding(): Promise<Binding> {
  const w = world({ device: await targetRules('v1') });
  return stale((await configureRecipe(shopRecipe(), shopInputs, w.ctx)).bindings.shop!);
}

async function v1PriceBinding(): Promise<Binding> {
  const w = world({ device: [goodFieldPicks('v1')] });
  return stale((await configureRecipe(priceRecipe(), priceInputs, w.ctx)).bindings.product!);
}

/** Runs the real runtime locator engine on v2 with Nano picks, the way a run records pending locators. */
async function pendingFromV2Run(b: Binding, keys: TargetKey[] = KEYS): Promise<PendingLocators> {
  const tabs = new FakeTabDriver({ layout: 'v2' });
  const engine = createLocatorEngine({
    device: new FakeAIClient('L1', await targetRules('v2')), cloud: new FakeAIClient('L2'),
    consent: { store: memoryConsentStore(), ask: async () => ({ ok: false }) },
    quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }),
  });
  const ctx = {
    runId: 'run1', mode: 'foreground', recipe: shopRecipe(), bindings: { shop: structuredClone(b) }, tabs, host: new FakeHost(),
    policy: () => DEFAULT_POLICY, now: () => 1, signal: new AbortController().signal,
  } as unknown as RunContext;
  for (const k of keys) {
    const { tabId } = await tabs.open(DEMO_ORIGIN + PAGES[k], { background: false });
    const r = await engine.resolve(k, ctx, tabId);
    expect(r.ok && r.value.level).toBe(BROKEN.includes(k) ? 'L1' : 'L0');
  }
  return engine.pending;
}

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

describe('heal: targets (shop v1 → v2)', () => {
  it('with pending locators from an L1 run, heals with 0 model calls', async () => {
    const old = await v1ShopBinding();
    const pending: PendingStore = { locators: await pendingFromV2Run(old) };
    const w = world({ layout: 'v2', ctx: { mode: 'heal', inputs: shopInputs, pending } });
    const r = await heal(old, shopRecipe(), w.ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r).toMatchObject({ via: 'pending', calls: { L1: 0, L2: 0 } });
    expect(r.healed.sort()).toEqual([...BROKEN].sort());
    expect(w.device.calls.length + w.cloud.calls.length).toBe(0);
    expect(BindingSchema.safeParse(r.value).success).toBe(true);
    expect(r.value).toMatchObject({ status: 'ok', staleCount: 0, createdBy: 'L1' });
    expect(await resolvesAtL0(r.value, 'v2')).toEqual(NAMES.v2);
    expect(r.value.previous).toEqual(old);
    expect(pending.locators!.shop).toEqual({});        // used entries are consumed
  });

  it('without pending, heals via L1 with the old look in the prompt', async () => {
    const old = await v1ShopBinding();
    const w = world({ layout: 'v2', device: await targetRules('v2'), ctx: { mode: 'heal', inputs: shopInputs } });
    const r = await heal(old, shopRecipe(), w.ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r).toMatchObject({ via: 'model', calls: { L1: 3, L2: 0 } });
    expect(r.value.createdBy).toBe('L1');
    expect(await resolvesAtL0(r.value, 'v2')).toEqual(NAMES.v2);
    expect(w.device.calls[0]!.text).toContain('Previously it looked like:\nsearch: searchbox "Search products"');
  });

  it('partial: pending covers some targets, the model is asked only for the rest', async () => {
    const old = await v1ShopBinding();
    const pending: PendingStore = { locators: await pendingFromV2Run(old, ['search', 'cart']) };
    const w = world({ layout: 'v2', device: await targetRules('v2'), ctx: { mode: 'heal', inputs: shopInputs, pending } });
    const r = await heal(old, shopRecipe(), w.ctx);
    expect(r.ok && r.via).toBe('model');
    expect(r.calls).toEqual({ L1: 2, L2: 0 });
    const asked = w.device.calls.map((c) => [...c.text.matchAll(/^(\w+) — /gm)].map((m) => m[1])).flat();
    expect(asked.sort()).toEqual(['addToCart', 'placeOrder']);
    if (r.ok) expect(await resolvesAtL0(r.value, 'v2')).toEqual(NAMES.v2);
  });

  it('cloud heal uses consent and quota purpose "heal"', async () => {
    const old = await v1ShopBinding();
    const quotas = { ...DEFAULT_POLICY.quotas, healPerInstallWeek: 10 };
    const w = world({ layout: 'v2', deviceAvailable: false, cloud: await targetRules('v2'), policy: { quotas }, ctx: { mode: 'heal', inputs: shopInputs } });
    const r = await heal(old, shopRecipe(), w.ctx);
    expect(r.ok && r.value.createdBy).toBe('L2');
    // One heal dialog per page outline sent, each previewing exactly what that call sent (review finding).
    expect(w.asks.map((a) => a.purpose)).toEqual(['heal', 'heal', 'heal']);
    expect(w.asks.map((a) => a.preview)).toEqual(w.cloud.calls.map((c) => c.prompt.userText));
    expect(await w.ctx.quota.remaining('heal')).toBe(7);
    expect(await w.ctx.quota.remaining('setup')).toBe(DEFAULT_POLICY.quotas.setupPerInstall);
  });

  it('a failed heal keeps the binding as it was and says why', async () => {
    const old = await v1ShopBinding();
    const w = world({ layout: 'v2', deviceAvailable: false, answer: { ok: false }, ctx: { mode: 'heal', inputs: shopInputs } });
    const r = await heal(old, shopRecipe(), w.ctx);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('TARGET_NOT_FOUND');
    expect(r.issue).toMatchObject({ code: 'consent_declined', items: BROKEN });
  });

  it('nothing broken: the binding comes back ok without a model call', async () => {
    const old = await v1ShopBinding();
    const w = world({ layout: 'v1', ctx: { mode: 'heal', inputs: shopInputs } });
    const r = await heal(old, shopRecipe(), w.ctx);
    expect(r).toMatchObject({ ok: true, via: 'none', calls: { L1: 0, L2: 0 } });
    if (r.ok) expect(r.value).toMatchObject({ status: 'ok', staleCount: 0, locators: old.locators });
  });
});

describe('heal: fields (price page v1 → v2)', () => {
  it('with pending values from an L1 run, heals with 0 model calls', async () => {
    const old = await v1PriceBinding();
    const pending: PendingStore = { fields: { product: { values: { price: 24.99, inStock: true }, level: 'L1', at: 1 } } };
    const w = world({ layout: 'v2', ctx: { mode: 'heal', pending } });
    const r = await heal(old, priceRecipe(), w.ctx);
    expect(r).toMatchObject({ ok: true, via: 'pending', calls: { L1: 0, L2: 0 } });
    if (!r.ok) return;
    expect(applyRules(snapshotHtml('pages-product-v2'), r.value.rules!, parseHtml)).toEqual({ ok: true, value: { price: 24.99, inStock: true } });
    expect(r.value.tested.values).toEqual({ price: 24.99, inStock: true });
    expect(pending.fields).toEqual({});
  });

  it('without pending, heals via L1; rollback restores the previous binding', async () => {
    const old = await v1PriceBinding();
    const w = world({ layout: 'v1', device: [goodFieldPicks('v2')], ctx: { mode: 'heal' } });
    setLayout(w, 'v2');
    const r = await heal(old, priceRecipe(), w.ctx);
    expect(r).toMatchObject({ ok: true, via: 'model', calls: { L1: 1, L2: 0 } });
    if (!r.ok) return;
    expect(applyRules(snapshotHtml('pages-product-v2'), r.value.rules!, parseHtml).ok).toBe(true);
    const back = rollback(r.value);
    expect(back).toEqual({ ok: true, value: old });
    expect(rollback(old).ok).toBe(false);
  });
});

describe('heal: where it runs', () => {
  it('background without consent "always" becomes an inbox item, with no model call', async () => {
    const old = await v1PriceBinding();
    const w = world({ layout: 'v2', device: [goodFieldPicks('v2')], ctx: { mode: 'heal', background: true } });
    const r = await heal(old, priceRecipe(), w.ctx);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('PAUSED');
    expect(w.host.inboxItems).toEqual([expect.objectContaining({ kind: 'heal', recipeId: 'price-stock-alert', action: { type: 'heal', recipeId: 'price-stock-alert', bindingId: 'product' } })]);
    expect(r.error.detail).toEqual({ inboxId: w.host.inboxItems[0]!.id });
    expect(w.device.calls).toHaveLength(0);
    expect(w.asks).toEqual([]);
  });

  it('background with consent "always" heals without a dialog', async () => {
    const old = await v1PriceBinding();
    const w = world({ layout: 'v2', deviceAvailable: false, cloud: [goodFieldPicks('v2')], consent: { 'price-stock-alert': { heal: 'always' } }, ctx: { mode: 'heal', background: true } });
    const r = await heal(old, priceRecipe(), w.ctx);
    expect(r).toMatchObject({ ok: true, via: 'model', calls: { L1: 0, L2: 1 } });
    expect(w.asks).toEqual([]);
    expect(w.host.inboxItems).toEqual([]);
  });

  it('needsHeal follows status and heal_after_failures', () => {
    const b = { status: 'ok', staleCount: 0 } as Binding;
    expect(needsHeal(b, DEFAULT_POLICY)).toBe(false);
    expect(needsHeal({ ...b, status: 'stale' }, DEFAULT_POLICY)).toBe(true);
    expect(needsHeal({ ...b, staleCount: DEFAULT_POLICY.healAfterFailures }, DEFAULT_POLICY)).toBe(true);
  });
});
