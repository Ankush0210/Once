// The runner with the real router, verifier and rule engine (only the models are fake): the LLD §2.5
// price and stock alert over the demo product page, v1 (rules hold) and v2 (rules fail → Nano).
import { describe, expect, it } from 'vitest';
import {
  createQuotaStore, createRouter, DEFAULT_POLICY, FakeAIClient, memoryConsentStore, verifier, type Router as AIRouter,
} from '@once/ai';
import type { Binding, Recipe, Rule } from '@once/spec';
import type { RunContext } from '../src/context';
import { runRecipe } from '../src/runner';
import { applyRules, parseHtml } from '../src/rules';
import { snapshotHtml } from '../src/testing/dom-snapshots';
import { FakeHost } from '../src/testing/fake-host';
import { makeCtx, recipe } from './helpers';

const URL_ = 'http://localhost:5174/demo-pages/product';

const alert = (): Recipe => recipe({
  id: 'price-stock-alert', kind: 'watch', category: 'shopping', trigger: { type: 'schedule', every: { minutes: 60 } },
  permissions: ['net.fetch', 'storage.local', 'notify', 'cloud.ai'],
  inputs: [
    { key: 'url', label: 'Product page', kind: 'url', required: true, scope: 'install' },
    { key: 'target', label: 'Alert below price', kind: 'number', required: true, scope: 'install' },
  ],
  setup: { bindings: [{
    id: 'product', purpose: 'Where the price and stock status are', page: '{{inputs.url}}', kind: 'fields',
    fields: [
      { name: 'price', description: 'current selling price', parse: 'price', required: true },
      { name: 'inStock', description: 'whether the item can be bought now', parse: 'match', required: true },
    ],
  }] },
  steps: [
    { id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}' } },
    { id: 'changed', kind: 'code.diff', with: { key: 'page', text: '{{steps.page.text}}' } },
    {
      id: 'facts', kind: 'ai.extract', if: '{{steps.changed.changed}}',
      instruction: 'Extract the current price as a number and whether the item is in stock.',
      input: '{{steps.page.text | trim:4000}}',
      output: { type: 'object', properties: { price: { type: 'number' }, inStock: { type: 'boolean' } }, required: ['price', 'inStock'] },
      route: 'local_first', checks: [{ type: 'grounded', fields: ['price'] }],
      compile: { binding: 'product', source: '{{steps.page.html}}' },
    },
    { id: 'hit', kind: 'code.compare', if: '{{steps.facts.inStock}}', with: { left: '{{steps.facts.price}}', op: 'lt', right: '{{inputs.target}}' } },
    { id: 'alert', kind: 'code.notify', if: '{{steps.hit.result}}', with: { title: 'Price dropped', body: 'Now {{steps.facts.price}}', url: '{{inputs.url}}' } },
  ],
});

const V1_RULES: Rule[] = [
  { field: 'price', from: { css: '.price' }, parse: 'price' },
  { field: 'inStock', from: { css: '.stock' }, parse: 'match', match: ['in stock', 'available'] },
];

const binding = (): Binding => ({
  recipeId: 'price-stock-alert', recipeVersion: '1.0.0', bindingId: 'product', url: URL_, rules: V1_RULES,
  createdAt: 0, createdBy: 'L1', tested: { at: 0, pageHash: 'h' }, status: 'ok', staleCount: 0,
});

function setup(layout: 'v1' | 'v2') {
  const device = new FakeAIClient('L1', [{ json: { price: 24.99, inStock: true } }]);
  const cloud = new FakeAIClient('L2', []);
  const router: AIRouter = createRouter({
    device, cloud, verifier, policy: () => DEFAULT_POLICY,
    consent: { store: memoryConsentStore(), ask: async () => ({ ok: false }) },
    online: () => true, quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }), queue: async () => {},
    rules: { apply: applyRules, parseDoc: parseHtml },
  });
  const ai: RunContext['ai'] = router;   // the @once/ai Router is the runner's AI executor as is
  const host = new FakeHost({ pages: { [URL_]: { html: snapshotHtml(`pages-product-${layout}`) } } });
  const ctx = makeCtx({ recipe: alert(), inputs: { url: URL_, target: 30 }, bindings: { product: binding() }, ai, host, allowLocalhost: true, mode: 'background' });
  return { ctx, device, cloud };
}

describe('runRecipe + createRouter', () => {
  it('v1 page: the binding rules answer at L0 with no model call, and the alert fires', async () => {
    const { ctx, device, cloud } = setup('v1');
    const r = await runRecipe(ctx);
    expect(r).toMatchObject({ status: 'ok', calls: { L1: 0, L2: 0 }, levels: { facts: 'L0' }, staleBindings: [], outputs: { facts: { price: 24.99, inStock: true }, hit: { result: true } } });
    expect(device.calls).toHaveLength(0);
    expect(cloud.calls).toHaveLength(0);
    expect(ctx.host.notifications).toEqual([{ title: 'Price dropped', body: 'Now 24.99', url: URL_ }]);
    expect(ctx.ledger.entries.find((e) => e.stepId === 'facts')).toMatchObject({ level: 'L0', attempt: 0, leftDevice: false });
  });

  it('v2 page: the rules fail, Nano answers and passes the checks, and the binding is reported stale-counting', async () => {
    const { ctx, device, cloud } = setup('v2');
    const r = await runRecipe(ctx);
    expect(r).toMatchObject({ status: 'ok', calls: { L1: 1, L2: 0 }, levels: { facts: 'L1' }, staleBindings: ['product'], outputs: { facts: { price: 24.99, inStock: true } } });
    expect(device.calls).toHaveLength(1);
    expect(cloud.calls).toHaveLength(0);
    const e = ctx.ledger.entries.find((x) => x.stepId === 'facts')!;
    expect(e).toMatchObject({ level: 'L1', attempt: 1, verdict: 'pass', leftDevice: false });
    expect(e.reason).toContain('price');
    expect(ctx.bindings.product!.staleCount).toBe(1);
  });

  it('a second run of an unchanged page skips the AI step', async () => {
    const { ctx, device } = setup('v2');
    await runRecipe(ctx);
    const again = await runRecipe({ ...ctx, runId: 'run2' });
    expect(again.status).toBe('ok');
    expect(device.calls).toHaveLength(1);
    expect(ctx.ledger.entries.filter((x) => x.runId === 'run2' && x.stepId === 'facts')[0]).toMatchObject({ level: 'skipped' });
  });
});
