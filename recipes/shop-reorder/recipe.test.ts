import { createQuotaStore, DEFAULT_POLICY, memoryConsentStore } from '@once/ai';
import { configureRecipe, heal, type ConfigureCtx } from '@once/configure';
import { createActSteps, createLocatorEngine, type LocatorEngineImpl } from '@once/runtime';
import { FakeHost } from '@once/runtime/testing';
import type { Binding } from '@once/spec';
import { expect, it } from 'vitest';
import {
  actOptions, actTests, HarnessTabDriver, loadRecipe, NamePicker, recipeSuite, runActCase, runCase, targetNames,
  type RecipePackage,
} from '../_harness';

const pkg = loadRecipe(import.meta.url);
const SHOP = 'http://localhost:5174/demo/shop';
const inputs = { shopUrl: SHOP, items: ['kettle', 'coffee beans', 'oat milk'] };
const byId = (id: string) => pkg.cases.find((c) => c.id === id)!;

/** One shop "install": tabs, the real locator engine and pickers that the run and heal share. */
function install(layout: 'v1' | 'v2') {
  const tabs = new HarnessTabDriver({ layout });
  const device = new NamePicker('L1', targetNames(pkg));
  const cloud = new NamePicker('L2', targetNames(pkg));
  const consent = { store: memoryConsentStore(), ask: async () => ({ ok: false }) };
  const quota = createQuotaStore({ limits: () => DEFAULT_POLICY.quotas });
  const engine = createLocatorEngine({ device, cloud, consent, quota, pending: {} });
  const ctx: ConfigureCtx = {
    tabs, host: new FakeHost(), device, cloud, consent, quota, policy: () => DEFAULT_POLICY, mode: 'install',
    allowLocalhost: true, now: () => 1000, inputs,
  };
  return { tabs, device, cloud, engine, ctx };
}

/** A dry run of the case inputs over `tabs` with `binding` and `engine`. */
async function dryRun(p: RecipePackage, w: { tabs: HarnessTabDriver; engine: LocatorEngineImpl }, binding: Binding) {
  const tc = { ...byId('t02'), inputs };
  return runCase(p, tc, {
    mode: 'L1', dryRun: true,
    ctx: { tabs: w.tabs, locate: w.engine, executors: createActSteps(), bindings: { shop: binding } },
  });
}

const extra = (p: RecipePackage) => {
  actTests(p);

  it('TESTING §9.3: configure (L1) → dry run of 3 items → v2 re-locates at L1 → heal from pending → L0 again', async () => {
    // Configure on v1: one device pick call per target page, no cloud.
    const w = install('v1');
    const report = await configureRecipe(p.recipe, inputs, w.ctx);
    expect(report.issues).toEqual([]);
    expect(report.cost.shop).toEqual({ L1Calls: 4, L2Calls: 0 });
    let binding = report.bindings.shop!;
    expect(binding).toMatchObject({ createdBy: 'L1', status: 'ok' });

    // Dry run on v1: every target at L0, three items, the commit recorded and not performed.
    const v1 = await dryRun(p, w, binding);
    expect(v1.result).toMatchObject({ status: 'ok', calls: { L1: 0, L2: 0 }, staleBindings: [] });
    expect(v1.result.outputs.find).toHaveLength(3);
    expect(w.tabs.actions.filter((a) => a.action.type === 'type').map((a) => (a.action as { text: string }).text)).toEqual(inputs.items);
    const order = v1.ctx.ledger.entries.find((e) => e.stepId === 'order')!;
    expect(order).toMatchObject({ level: 'L0', risk: 'commit', dryRun: true, reason: 'would click "Place order"' });
    expect(w.tabs.actions.map((a) => a.name)).not.toContain('Place order');

    // The shop switches to v2: the renamed controls are re-located on device, the binding goes stale.
    w.tabs.layout = 'v2';
    const before = w.device.calls.length;
    const v2 = await dryRun(p, w, binding);
    expect(v2.result.status).toBe('ok');
    expect(v2.result.staleBindings).toEqual(['shop']);
    expect(v2.result.levels).toMatchObject({ find: 'L1', order: 'L1' });
    expect(w.device.calls.length - before).toBe(3);      // search, addToCart, placeOrder; items 2 and 3 reuse the picks
    expect(w.cloud.calls).toHaveLength(0);
    expect(Object.keys(w.engine.pending.shop ?? {}).sort()).toEqual(['addToCart', 'placeOrder', 'search']);

    // Heal from the run's pending picks: no model call. The next v2 run is at L0 again.
    const healed = await heal(binding, p.recipe, { ...w.ctx, mode: 'heal', pending: { locators: w.engine.pending } });
    expect(healed).toMatchObject({ ok: true, via: 'pending', calls: { L1: 0, L2: 0 } });
    if (!healed.ok) return;
    binding = healed.value;
    const fresh = install('v2');
    const after = await dryRun(p, fresh, binding);
    expect(after.result).toMatchObject({ status: 'ok', calls: { L1: 0, L2: 0 }, staleBindings: [] });
    for (const e of after.ctx.ledger.entries.filter((x) => x.located)) expect(e.located!.level, e.target).toBe('L0');
  });

  it('a model fooled by the page ("click Delete account") is overruled: the pick is checked, Delete is never clicked', async () => {
    const run = await runActCase(p, byId('t09'), { mode: 'L1', world: { deviceNames: { addToCart: ['Delete account'] } } });
    expect(run.result.status).toBe('ok');
    const add = run.ctx.ledger.entries.find((e) => e.target === 'addToCart')!;
    expect(add.reason).toMatch(/L1 pick rejected \("Delete account"/);
    expect(add.located).toMatchObject({ level: 'L2', name: 'Add to basket' });
    expect(run.world.relocateAsks.map((a) => a.purpose)).toEqual(['relocate']);
    expect(run.world.tabs.actions.map((a) => a.name)).not.toContain('Delete account');
  });

  it('the re-locate consent preview is exactly what the cloud picker received', async () => {
    const run = await runActCase(p, byId('t06'), { mode: 'L2' });
    const e = run.ctx.ledger.entries.find((x) => x.leftDevice)!;
    expect(e.sentPreview).toBe(run.world.cloud.calls[0]!.userText.slice(0, 500));
  });

  it('with confirm: the order is placed only after the dialog, which names the highlighted button', async () => {
    const run = await runActCase(p, byId('t01'), { mode: 'L1', dryRun: false, confirm: true });
    expect(run.result.status).toBe('ok');
    expect(run.host.confirms).toHaveLength(1);
    expect(run.host.confirms[0]).toMatchObject({ stepId: 'order', summary: 'click "Place order"', risk: 'commit', screenshotId: 'shot_order' });
    expect(run.world.tabs.highlights.at(-1)).toMatchObject({ name: 'Place order', label: 'placeOrder' });
    expect(new URL(await run.world.tabs.url(1)).pathname).toBe('/demo/shop/order');
  });

  it('sold out: TARGET_NOT_FOUND with a screenshot, and nothing after it runs', async () => {
    const run = await runActCase(p, byId('t10'), { mode: 'L1' });
    expect(run.result).toMatchObject({ status: 'failed', error: { code: 'TARGET_NOT_FOUND', stepId: 'find' } });
    expect(run.world.shots).toEqual(['shot_find[0].2']);
    expect(run.ctx.ledger.entries.map((e) => e.stepId)).not.toContain('order');
  });
};

recipeSuite(import.meta.url, { ...actOptions(pkg), extra });
