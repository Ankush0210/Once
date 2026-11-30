// Heal-from-pending for field bindings (LLD §8.2 step 1), extension side: a run whose L0 rules failed and that
// Nano answered keeps the values under pending:<recipeId>, and heal rebuilds the rules from them with no model.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLICY } from '@once/ai';
import { RecipeSchema, type Binding } from '@once/spec';
import { snapshotHtml } from '@once/runtime/testing';
import priceJson from '../../../recipes/price-stock-alert/recipe.json';
import { healBinding } from '../src/run/deps';
import { startRun } from '../src/run/start-run';
import { local } from '../src/shared/storage';
import { install, testEnv } from './runtime-fixtures';
import { fakeBrowser } from './runtime-world';

const URL_ = 'http://localhost:5174/demo-pages/product';
const v1: Binding = {
  recipeId: 'price-stock-alert', recipeVersion: '1.0.0', bindingId: 'product', url: URL_,
  rules: [{ field: 'price', from: { css: '.price' }, parse: 'price' }, { field: 'inStock', from: { css: '.stock' }, parse: 'match', match: ['in stock'] }],
  createdAt: 1, createdBy: 'L1', tested: { at: 1, pageHash: 'h' }, status: 'ok', staleCount: 0,
};

describe('pending field values (extension)', () => {
  beforeEach(() => {
    fakeBrowser();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(snapshotHtml('pages-product-v2'), { status: 200 })));
  });

  it('a run on the changed page keeps the Nano answer, and the heal after it rebuilds the rules from it without a model', async () => {
    const env = testEnv({ device: [{ json: { price: 24.99, inStock: true } }] });
    await install(RecipeSchema.parse(priceJson), { url: URL_, target: 1 }, {}, { product: v1 });
    const r = await startRun({ recipeId: 'price-stock-alert', mode: 'foreground' }, env);
    expect(r).toMatchObject({ status: 'ok', levels: { facts: 'L1' }, staleBindings: ['product'] });
    // heal_after_failures is 1, so the run's finish healed the binding from the recorded values.
    expect(env.device.calls).toHaveLength(1);                                         // the run's own call only
    expect(env.cloud.calls).toHaveLength(0);
    const healed = (await local.get('bindings:price-stock-alert'))?.product;
    expect(healed).toMatchObject({ status: 'ok', staleCount: 0, previous: { rules: v1.rules } });
    expect(healed?.rules).not.toEqual(v1.rules);
    expect((await local.get('pending:price-stock-alert'))?.fields).toEqual({});      // used up

    const again = await startRun({ recipeId: 'price-stock-alert', mode: 'foreground' }, env);
    expect(again).toMatchObject({ status: 'ok', staleBindings: [] });
    expect(env.device.calls).toHaveLength(1);                                         // L0 again
  });

  it('keeps the values when heal cannot run yet (heal after 2 failures)', async () => {
    const env = { ...testEnv({ device: [{ json: { price: 24.99, inStock: true } }] }), policy: () => ({ ...DEFAULT_POLICY, healAfterFailures: 2 }) };
    await install(RecipeSchema.parse(priceJson), { url: URL_, target: 1 }, {}, { product: v1 });
    await startRun({ recipeId: 'price-stock-alert', mode: 'foreground' }, env);
    expect((await local.get('pending:price-stock-alert'))?.fields).toEqual({ product: { values: { price: 24.99, inStock: true }, level: 'L1', at: expect.any(Number) } });
    const h = await healBinding('price-stock-alert', 'product', env, { background: false });
    expect(h).toMatchObject({ ok: true, via: 'pending' });
    expect(env.device.calls).toHaveLength(1);
  });
});
