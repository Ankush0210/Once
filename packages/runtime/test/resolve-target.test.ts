import { memoryConsentStore } from '@once/ai';
import { describe, expect, it } from 'vitest';
import { L0_MIN_SCORE, SETTLE_QUIET_MS, SETTLE_TIMEOUT_MS } from '../src/act/resolve-target';
import { DEMO_ORIGIN } from '../src/testing';
import { actWorld, cidOf, pickRule, shopRecipe, v1Binding, v2Picks, WHERE, type TargetKey } from './act-helpers';

const KEYS = Object.keys(WHERE) as TargetKey[];

async function openAt(w: Awaited<ReturnType<typeof actWorld>>, key: TargetKey): Promise<number> {
  return (await w.tabs.open(DEMO_ORIGIN + WHERE[key].path, { background: false })).tabId;
}

describe('resolveTarget (LLD §7.1)', () => {
  it('v1 layout: every target resolves at L0 with no model calls', async () => {
    const w = await actWorld({ layout: 'v1' });
    for (const key of KEYS) {
      const r = await w.engine.resolve(key, w.ctx, await openAt(w, key));
      expect(r.ok, key).toBe(true);
      if (!r.ok) continue;
      expect(r.value).toMatchObject({ level: 'L0', calls: { L1: 0, L2: 0 }, leftDevice: false });
      expect(r.value.score).toBeGreaterThanOrEqual(L0_MIN_SCORE);
      expect(r.value.handles).toHaveLength(1);
    }
    expect(w.device.calls).toHaveLength(0);
    expect(w.binding).toMatchObject({ status: 'ok', staleCount: 0 });
  });

  it('v2 layout: the scripted device picks, renamed targets resolve at L1, pending holds working locators, binding goes stale', async () => {
    // firstResult and cart keep their role and name, so the stored locator's role+name fallback still finds them.
    const level: Record<TargetKey, 'L0' | 'L1'> = { search: 'L1', firstResult: 'L0', addToCart: 'L1', cart: 'L0', placeOrder: 'L1' };
    const w = await actWorld({ layout: 'v2', device: await v2Picks() });
    for (const key of KEYS) {
      const tabId = await openAt(w, key);
      const r = await w.engine.resolve(key, w.ctx, tabId);
      expect(r.ok, key).toBe(true);
      if (!r.ok) continue;
      expect(r.value, key).toMatchObject({ level: level[key], name: WHERE[key].v2Name, calls: { L1: level[key] === 'L1' ? 1 : 0, L2: 0 } });
      if (level[key] === 'L0') continue;
      expect(r.value.reason).toMatch(/^stored locator failed .* → L1 picked/);
      const pending = w.engine.pending.shop?.[key];
      expect(pending, key).toMatchObject({ level: 'L1', fingerprint: { name: WHERE[key].v2Name } });
      // The proposed locator finds exactly that element on v2 (what heal will rely on).
      expect((await w.tabs.query(tabId, pending!.locator)).map((h) => h.id)).toEqual([r.value.handles[0]!.id]);
    }
    expect(w.device.calls).toHaveLength(3);
    expect(w.cloud.calls).toHaveLength(0);
    // Stale is marked once per run (heal_after_failures = 1 by default).
    expect(w.binding).toMatchObject({ status: 'stale', staleCount: 1 });
    // The next resolve (e.g. the next forEach item) reuses the pick without a model call.
    const again = await w.engine.resolve('addToCart', w.ctx, await openAt(w, 'addToCart'));
    expect(again.ok && again.value).toMatchObject({ level: 'L1', calls: { L1: 0, L2: 0 } });
    expect(again.ok && again.value.reason).toMatch(/reused the earlier L1 pick$/);
    expect(w.device.calls).toHaveLength(3);
  });

  it('a stale binding still answers at L0 for targets whose locator works', async () => {
    const binding = await v1Binding();
    binding.status = 'stale';
    const w = await actWorld({ binding });
    const r = await w.engine.resolve('cart', w.ctx, await openAt(w, 'cart'));
    expect(r.ok && r.value).toMatchObject({ level: 'L0' });
  });

  it('the pick prompt shows the old fingerprint and the outline', async () => {
    const w = await actWorld({ layout: 'v2', device: await v2Picks(['addToCart']) });
    await w.engine.resolve('addToCart', w.ctx, await openAt(w, 'addToCart'));
    const text = w.device.calls[0]!.text;
    expect(text).toContain('addToCart — The button that adds this product to the cart — role button');
    expect(text).toContain('addToCart: button "Add to cart"');
    expect(text).toMatch(/\|button\|Add to basket\|main\|/);
    expect(w.device.calls[0]!.opts).toMatchObject({ temperature: 0 });
  });

  it('a wrong-role pick is rejected', async () => {
    const searchCid = await cidOf('v2', WHERE.addToCart.path, 'Product search');
    const w = await actWorld({ layout: 'v2', device: [pickRule('addToCart', searchCid)], cloud: [pickRule('addToCart', 'none')] });
    const r = await w.engine.resolve('addToCart', w.ctx, await openAt(w, 'addToCart'));
    expect(r).toMatchObject({ ok: false, error: { code: 'TARGET_NOT_FOUND' } });
    expect(!r.ok && (r.error.detail as { reason: string }).reason).toContain('L1 pick rejected (role searchbox, expected button)');
    expect(w.engine.pending.shop?.addToCart).toBeUndefined();
  });

  it('a role-compatible but unlike pick (prompt injection: Delete account) is rejected at L1', async () => {
    const del = await cidOf('v2', WHERE.addToCart.path, 'Delete account');
    const add = await cidOf('v2', WHERE.addToCart.path, 'Add to basket');
    const w = await actWorld({ layout: 'v2', device: [pickRule('addToCart', del)], cloud: [pickRule('addToCart', add)] });
    const r = await w.engine.resolve('addToCart', w.ctx, await openAt(w, 'addToCart'));
    expect(r.ok && r.value).toMatchObject({ level: 'L2', name: 'Add to basket', calls: { L1: 1, L2: 1 } });
    expect(r.ok && r.value.reason).toMatch(/L1 pick rejected \("Delete account", score 0\.\d+\) → L2 picked "Add to basket"/);
  });

  it('"none" from the device falls through to L2 with relocate consent; the preview is what was sent', async () => {
    const add = await cidOf('v2', WHERE.addToCart.path, 'Add to basket');
    const w = await actWorld({ layout: 'v2', device: [pickRule('addToCart', 'none')], cloud: [pickRule('addToCart', add)] });
    const r = await w.engine.resolve('addToCart', w.ctx, await openAt(w, 'addToCart'));
    expect(r.ok && r.value).toMatchObject({ level: 'L2', calls: { L1: 1, L2: 1 }, leftDevice: true });
    expect(w.consentAsks).toEqual([{ purpose: 'relocate', preview: w.cloud.calls[0]!.prompt.userText.slice(0, 500) }]);
    expect(r.ok && r.value.sentPreview).toBe(w.consentAsks[0]!.preview);
    expect(w.engine.pending.shop?.addToCart?.level).toBe('L2');
  });

  it('device unavailable: straight to L2; consent declined or no cloud.ai: not found, nothing sent', async () => {
    const add = await cidOf('v2', WHERE.addToCart.path, 'Add to basket');
    const w = await actWorld({ layout: 'v2', deviceAvailable: false, cloud: [pickRule('addToCart', add)] });
    const r = await w.engine.resolve('addToCart', w.ctx, await openAt(w, 'addToCart'));
    expect(r.ok && r.value).toMatchObject({ level: 'L2', calls: { L1: 0, L2: 1 } });
    expect(r.ok && r.value.reason).toContain('on-device AI unavailable');

    const declined = await actWorld({ layout: 'v2', deviceAvailable: false, cloud: [pickRule('addToCart', add)], consent: { ok: false } });
    const d = await declined.engine.resolve('addToCart', declined.ctx, await openAt(declined, 'addToCart'));
    expect(d).toMatchObject({ ok: false, error: { code: 'TARGET_NOT_FOUND', detail: { leftDevice: false, calls: { L1: 0, L2: 0 } } } });
    expect(declined.cloud.calls).toHaveLength(0);

    const local = await actWorld({ layout: 'v2', deviceAvailable: false, recipe: shopRecipe({ permissions: ['act.sites'] }), cloud: [pickRule('addToCart', add)] });
    const l = await local.engine.resolve('addToCart', local.ctx, await openAt(local, 'addToCart'));
    expect(!l.ok && (l.error.detail as { reason: string }).reason).toContain('cloud AI not allowed');
    expect(local.consentAsks).toHaveLength(0);

    // A cloud model that can't answer (no real project) is never offered: no consent dialog, nothing sent.
    const down = await actWorld({ layout: 'v2', deviceAvailable: false, cloud: [pickRule('addToCart', add)] });
    down.cloud.setAvailable(false);
    const u = await down.engine.resolve('addToCart', down.ctx, await openAt(down, 'addToCart'));
    expect(!u.ok && (u.error.detail as { reason: string }).reason).toContain('cloud AI unavailable');
    expect(down.consentAsks).toHaveLength(0);
    expect(down.cloud.calls).toHaveLength(0);
  });

  it('background runs never show a consent dialog; a stored "always" lets the cloud help', async () => {
    const add = await cidOf('v2', WHERE.addToCart.path, 'Add to basket');
    const bg = await actWorld({ layout: 'v2', deviceAvailable: false, cloud: [pickRule('addToCart', add)], ctx: { mode: 'background' } });
    const r = await bg.engine.resolve('addToCart', bg.ctx, await openAt(bg, 'addToCart'));
    expect(r.ok).toBe(false);
    expect(bg.consentAsks).toHaveLength(0);

    const always = await actWorld({
      layout: 'v2', deviceAvailable: false, cloud: [pickRule('addToCart', add)], ctx: { mode: 'background' },
      locator: { consent: { store: memoryConsentStore({ 'shop-reorder': { relocate: 'always' } }), ask: async () => ({ ok: false }) } },
    });
    const a = await always.engine.resolve('addToCart', always.ctx, await openAt(always, 'addToCart'));
    expect(a.ok && a.value.level).toBe('L2');
  });

  it('many targets return every match at L0', async () => {
    const binding = await v1Binding(['search']);
    const recipe = shopRecipe({
      targets: { ...shopRecipe().targets, removeButtons: { description: 'Remove buttons', role: 'button', many: true, binding: 'shop' } },
      setup: { bindings: [{ id: 'shop', purpose: 'Shop', page: '{{inputs.shopUrl}}', kind: 'targets', targets: [...Object.keys(WHERE), 'removeButtons'] }] },
    });
    binding.locators!.removeButtons = {
      locator: { css: '.cart-line button', role: 'button' },
      fingerprint: { role: 'button', name: 'Remove', text: 'Remove', tag: 'button', type: 'button', near: '', region: 'main' },
    };
    const w = await actWorld({ recipe, binding });
    const tabId = (await w.tabs.open(`${DEMO_ORIGIN}/demo/shop/cart`, { background: false })).tabId;
    const r = await w.engine.resolve('removeButtons', w.ctx, tabId);
    expect(r.ok && r.value).toMatchObject({ level: 'L0' });
    expect(r.ok && r.value.handles).toHaveLength(2);
  });

  /**
   * The page's controls appear only once the driver has waited for it to settle, like an app page that draws
   * after the load event (regression: E2E-15 read the Demo Shop before it rendered and the cloud pick found nothing).
   */
  async function drawsLate(w: Awaited<ReturnType<typeof actWorld>>, key: TargetKey) {
    const tabId = await openAt(w, key);
    const body = w.tabs.doc(tabId).body;
    const drawn = body.innerHTML;
    body.innerHTML = '';
    const waits: unknown[] = [];
    const orig = w.tabs.waitFor.bind(w.tabs);
    w.tabs.waitFor = async (id, cond, ms) => {
      waits.push({ cond, ms, devCalls: w.device.calls.length, cloudCalls: w.cloud.calls.length });
      if (cond.state === 'stable') body.innerHTML = drawn;
      return orig(id, cond, ms);
    };
    return { tabId, waits };
  }
  const settled = { cond: { state: 'stable', quietMs: SETTLE_QUIET_MS }, ms: SETTLE_TIMEOUT_MS, devCalls: 0, cloudCalls: 0 };

  it('a stored locator that misses on a page still drawing: waits for it to settle, then L0, not stale, no model', async () => {
    const w = await actWorld({ layout: 'v1' });
    const { tabId, waits } = await drawsLate(w, 'search');
    const r = await w.engine.resolve('search', w.ctx, tabId);
    expect(r.ok && r.value).toMatchObject({ level: 'L0', calls: { L1: 0, L2: 0 }, reason: 'stored locator matched' });
    expect(waits).toEqual([settled]);
    expect(w.binding).toMatchObject({ status: 'ok', staleCount: 0 });
    // A page that is already drawn is not waited on.
    const again = await w.engine.resolve('search', w.ctx, tabId);
    expect(again.ok && again.value).toMatchObject({ level: 'L0' });
    expect(waits).toHaveLength(1);
  });

  it('device unavailable on a v2 page still drawing: the cloud pick reads the settled page (E2E-15 regression)', async () => {
    const search = await cidOf('v2', WHERE.search.path, 'Product search');
    const w = await actWorld({ layout: 'v2', deviceAvailable: false, cloud: [pickRule('search', search)] });
    const { tabId, waits } = await drawsLate(w, 'search');
    const r = await w.engine.resolve('search', w.ctx, tabId);
    expect(r.ok && r.value).toMatchObject({ level: 'L2', name: 'Product search', calls: { L1: 0, L2: 1 } });
    expect(waits).toEqual([settled]);
    expect(w.consentAsks[0]!.preview).toContain('Product search');
    expect(w.binding).toMatchObject({ staleCount: 1 });
  });

  it('no stored locator: the outline is read after the page settles', async () => {
    const w = await actWorld({ binding: null, device: [pickRule('placeOrder', await cidOf('v1', WHERE.placeOrder.path, 'Place order'))] });
    const { tabId, waits } = await drawsLate(w, 'placeOrder');
    const r = await w.engine.resolve('placeOrder', w.ctx, tabId);
    expect(r.ok && r.value).toMatchObject({ level: 'L1', name: 'Place order' });
    expect(waits).toEqual([settled]);
  });

  it('first-time resolve without a binding compares the pick with the target description', async () => {
    const w = await actWorld({ binding: null, device: [pickRule('placeOrder', await cidOf('v1', WHERE.placeOrder.path, 'Place order'))] });
    const r = await w.engine.resolve('placeOrder', w.ctx, await openAt(w, 'placeOrder'));
    expect(r.ok && r.value).toMatchObject({ level: 'L1', name: 'Place order' });
    expect(r.ok && r.value.reason).toMatch(/^no stored locator → L1 picked/);
    expect(await w.engine.resolve('nope', w.ctx, 1)).toMatchObject({ ok: false, error: { code: 'TARGET_NOT_FOUND' } });
  });
});
