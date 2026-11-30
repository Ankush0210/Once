import { createQuotaStore, DEFAULT_POLICY, FakeAIClient, memoryConsentStore } from '@once/ai';
import { configureRecipe, heal, type ConfigureCtx, type PendingFields } from '@once/configure';
import { outlineFromHtml } from '@once/runtime';
import { FakeHost, FakeTabDriver } from '@once/runtime/testing';
import { expect, it } from 'vitest';
import { recipeSuite, runCase, type RecipePackage } from '../_harness';

const URL = 'http://localhost:5174/demo-pages/product';

/** Setup and heal context over one product page; the device answers configure's pick prompt by cell text. */
function setup(html: string, picks: Record<string, string> | null, mode: ConfigureCtx['mode']) {
  const candidates = outlineFromHtml(html, 'fields', { url: URL }).outline.candidates;
  const cid = (text: string) => candidates.find((c) => c.text === text)?.cid ?? 'none';
  const rules = picks ? [{ match: /^price — /m, json: { picks: Object.entries(picks).map(([key, text]) => ({ key, cid: cid(text) })) } }] : [];
  const device = new FakeAIClient('L1', rules);
  const cloud = new FakeAIClient('L2');
  const ctx: ConfigureCtx = {
    tabs: new FakeTabDriver({ layout: 'v1' }), host: new FakeHost({ pages: { [URL]: { html } } }), device, cloud,
    consent: { store: memoryConsentStore(), ask: async () => ({ ok: false }) },
    quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }), policy: () => DEFAULT_POLICY, mode,
    allowLocalhost: true, now: () => 1000,
  };
  return { ctx, device, cloud };
}

const extra = (pkg: RecipePackage) => {
  it('TESTING §9.1: configure (L1) → v1 at L0 → v2 falls back to L1 → heal from pending (0 calls) → v2 at L0', async () => {
    const v1 = pkg.cases.find((c) => c.id === 't01')!;
    const v2 = pkg.cases.find((c) => c.id === 't06')!;
    const inputs = v1.inputs!;

    // Configure on the v1 page: one device pick, no cloud.
    const conf = setup(pkg.text(v1.source!.htmlFile!), { price: '$24.99', inStock: 'In stock' }, 'install');
    const report = await configureRecipe(pkg.recipe, inputs, conf.ctx);
    expect(report.issues).toEqual([]);
    expect(report.cost.product).toEqual({ L1Calls: 1, L2Calls: 0 });
    expect(conf.cloud.calls).toHaveLength(0);
    const configured = report.bindings.product!;
    expect(configured).toMatchObject({ createdBy: 'L1', status: 'ok', staleCount: 0, url: URL });
    const bindings = { product: configured };
    const pending: Record<string, PendingFields> = {};

    const first = await runCase(pkg, v1, { mode: 'L0', ctx: { bindings }, pending });
    expect(first.result).toMatchObject({ status: 'ok', levels: { facts: 'L0' }, calls: { L1: 0, L2: 0 }, staleBindings: [] });
    expect(pending).toEqual({});

    // The shop switches to v2: the rules miss, Nano reads the page and its answer is kept for heal.
    const broken = await runCase(pkg, v2, { mode: 'L0', ctx: { bindings }, pending });
    expect(broken.result).toMatchObject({ status: 'ok', levels: { facts: 'L1' }, calls: { L1: 1, L2: 0 }, staleBindings: ['product'] });
    expect(configured.staleCount).toBe(1);
    expect(pending.product).toMatchObject({ values: { price: 24.99, inStock: true }, level: 'L1' });

    // Heal from pending on today's (v2) page: no model call, the used entry is consumed.
    const h = setup(pkg.text(v2.source!.htmlFile!), null, 'heal');
    const store = { fields: pending };
    const healed = await heal(configured, pkg.recipe, { ...h.ctx, pending: store });
    expect(healed).toMatchObject({ ok: true, via: 'pending', calls: { L1: 0, L2: 0 }, healed: ['price', 'inStock'] });
    expect(h.device.calls.length + h.cloud.calls.length).toBe(0);
    expect(store.fields).toEqual({});
    if (!healed.ok) return;
    expect(healed.value).toMatchObject({ status: 'ok', staleCount: 0 });
    expect(healed.value.previous?.rules).toEqual(configured.rules);

    bindings.product = healed.value;
    const after = await runCase(pkg, v2, { mode: 'L0', ctx: { bindings }, pending });
    expect(after.result).toMatchObject({ status: 'ok', levels: { facts: 'L0' }, calls: { L1: 0, L2: 0 }, staleBindings: [] });
    expect(after.result.outputs.facts).toEqual({ price: 24.99, inStock: true });
    expect(pending).toEqual({});
  });

  it('a plain L1 run (no binding installed, none failed) keeps nothing for heal', async () => {
    const pending: Record<string, PendingFields> = {};
    const run = await runCase(pkg, pkg.cases.find((c) => c.id === 't06')!, { mode: 'L1', pending });
    expect(run.result).toMatchObject({ status: 'ok', levels: { facts: 'L1' }, staleBindings: [] });
    expect(pending).toEqual({});
  });
};

recipeSuite(import.meta.url, { extra });
