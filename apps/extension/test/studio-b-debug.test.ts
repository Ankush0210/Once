// D11: the step debugger session (E2E-16 logic: step through the shop flow, break on addToCart, re-locate on v2).
import { afterEach, describe, expect, it } from 'vitest';
import { FakeAIClient, memoryConsentStore } from '@once/ai';
import type { ConfirmRequest } from '@once/runtime';
import { DebugSession, type DebugEnv, type DebugStatus } from '../src/sidepanel/state/studio-debug';
import { actRecipe, benchEnv, MiniTabs, registerFakeAct, SHOP, shopBinding } from './studio-b-fixtures';

const undo: (() => void)[] = [];
afterEach(() => { undo.splice(0).forEach((u) => u()); });

function setup({ layout, breakpoints = ['add'], ...over }: Partial<DebugEnv> & { layout?: 'v1' | 'v2'; breakpoints?: string[] } = {}) {
  const tabs = new MiniTabs();
  tabs.layout = layout ?? 'v1';
  const confirms: ConfirmRequest[] = [];
  const shots: string[] = [];
  const env: DebugEnv = {
    ...benchEnv(),
    tabs: async (d) => (d === 'dom' ? tabs : new MiniTabs('cdp')),
    screens: { put: async () => { shots.push('x'); return `s_${shots.length}`; } },
    confirm: async (r) => { confirms.push(r); return false; },
    ...over,
  };
  const s = new DebugSession({ recipe: actRecipe(), inputs: { shopUrl: SHOP }, bindings: { shop: shopBinding() }, env, breakpoints });
  return { s, tabs, env, confirms, shots };
}

/** Waits until the session reaches a status. */
async function until(s: DebugSession, status: DebugStatus) {
  for (let i = 0; i < 200 && s.get().status !== status; i++) await new Promise((r) => setTimeout(r, 0));
  expect(s.get().status).toBe(status);
}

describe('DebugSession', () => {
  it('Step pauses before every step; the paused step has not run yet', async () => {
    undo.push(registerFakeAct());
    const { s, tabs } = setup();
    const done = s.start(true);
    await until(s, 'paused');
    expect(s.get().current).toMatchObject({ stepId: 'open', index: 0 });
    expect(tabs.urls.size).toBe(0);
    s.step();
    await until(s, 'paused');
    expect(s.get().current?.stepId).toBe('add');
    expect(tabs.acted).toEqual([]);
    expect(tabs.highlights).toContain('add: addToCart'); // highlighted in the page while paused
    s.step();
    await until(s, 'paused');
    expect(tabs.acted).toEqual(['#add']);
    s.continue();
    await done;
    expect(s.get()).toMatchObject({ status: 'done', result: { status: 'ok' } });
    expect(s.get().entries.map((e) => [e.stepId, e.level])).toEqual([['open', 'code'], ['add', 'L0'], ['order', 'L0']]);
  });

  it('Continue runs to the breakpoint on addToCart; dry run (default) only records the commit', async () => {
    undo.push(registerFakeAct());
    const { s, tabs, confirms, shots } = setup();
    const done = s.start(false);
    await until(s, 'paused');
    expect(s.get().current?.stepId).toBe('add');
    s.continue();
    await done;
    expect(s.get().status).toBe('done');
    expect(tabs.acted).toEqual(['#add']);
    expect(confirms).toEqual([]);
    expect(s.get().entries.at(-1)).toMatchObject({ stepId: 'order', dryRun: true, reason: 'would click: Place order' });
    expect(Object.keys(s.get().screenshots).length).toBe(3); // one per act step
    expect(shots.length).toBe(3);
  });

  it('with dry run off, a commit step still asks (declined → failed, nothing clicked)', async () => {
    undo.push(registerFakeAct());
    const { s, tabs, confirms } = setup();
    s.toggleBreakpoint('add');
    s.setDryRun(false);
    await s.start(false);
    expect(confirms).toHaveLength(1);
    expect(tabs.acted).toEqual(['#add']);
    expect(s.get()).toMatchObject({ status: 'failed', failure: { stepId: 'order', index: 2, error: { code: 'CONFIRM_DECLINED' } } });
  });

  it('Pause stops before the next step; Stop ends the run without running the paused step', async () => {
    undo.push(registerFakeAct());
    const { s, tabs } = setup();
    s.toggleBreakpoint('add');
    const done = s.start(true);
    await until(s, 'paused');
    s.continue();
    s.pause();
    await until(s, 'paused');
    expect(s.get().current?.stepId).toBe('add');
    s.stop();
    await done;
    expect(s.get().status).toBe('stopped');
    expect(tabs.acted).toEqual([]);
  });

  it('on v2 the step fails; re-locate with Nano saves a new locator; retry continues (E2E-16)', async () => {
    undo.push(registerFakeAct({ relocate: false }));
    const device = new FakeAIClient('L1', [
      { match: /Find:\naddToCart/, json: { picks: [{ key: 'addToCart', cid: 'c1' }] } },
      { match: /Find:\nplaceOrder/, json: { picks: [{ key: 'placeOrder', cid: 'c2' }] } },
    ]);
    const saved: unknown[] = [];
    const { s, tabs } = setup({ layout: 'v2', device, onBindings: async (b) => { saved.push(structuredClone(b)); } });
    s.toggleBreakpoint('add');
    await s.start(false);
    expect(s.get()).toMatchObject({ status: 'failed', failure: { stepId: 'add', target: 'addToCart', error: { code: 'TARGET_NOT_FOUND' } } });

    const r = await s.relocate('L1');
    expect(r).toEqual({ ok: true, value: 'Found "Add to basket" with Nano. Retry to continue.' });
    expect(device.calls[0]!.text).toContain('Previously it looked like');
    expect(tabs.highlights).toContain('addToCart (found with Nano)');
    expect(s.currentBindings().shop!.locators!.addToCart!.locator.css).toBe('.basket-add');
    expect(saved).toHaveLength(1);

    await s.retry();
    expect(s.get().failure).toMatchObject({ stepId: 'order' });
    expect(tabs.acted).toEqual(['.basket-add']);
    await s.relocate('L1');
    await s.retry();
    expect(s.get()).toMatchObject({ status: 'done', result: { status: 'ok' } });
    expect(tabs.acted).toEqual(['.basket-add']); // the commit was recorded, not clicked
  });

  it('re-locate with cloud asks consent for "relocate" and is refused when declined', async () => {
    undo.push(registerFakeAct({ relocate: false }));
    const asked: unknown[] = [];
    const cloud = new FakeAIClient('L2', [{ json: { picks: [{ key: 'addToCart', cid: 'c1' }] } }]);
    const { s } = setup({ layout: 'v2', breakpoints: [], cloud, consent: { store: memoryConsentStore(), ask: async (q) => { asked.push(q); return { ok: false }; } } });
    await s.start(false);
    expect(await s.relocate('L2')).toEqual({ ok: false, error: 'Not sent: you declined cloud AI.' });
    expect(asked).toMatchObject([{ purpose: 'relocate', recipeId: 'shop-buy' }]);
    expect(cloud.calls).toHaveLength(0);
  });

  it('a pick of the wrong kind of control is rejected; "none" is reported', async () => {
    undo.push(registerFakeAct({ relocate: false }));
    const device = new FakeAIClient('L1', [{ json: { picks: [{ key: 'addToCart', cid: 'none' }] } }]);
    const { s } = setup({ layout: 'v2', breakpoints: [], device });
    await s.start(false);
    expect(await s.relocate('L1')).toEqual({ ok: false, error: 'Nothing on the page fits "The button that adds the product to the cart".' });
  });

  it('Skip continues after the failed step; Edit target validates and saves the recipe', async () => {
    undo.push(registerFakeAct({ relocate: false }));
    const saved: unknown[] = [];
    const { s } = setup({ layout: 'v2', breakpoints: [], onRecipe: async (r) => { saved.push(r); } });
    await s.start(false);
    expect((await s.editTarget('addToCart', 'The Add to basket button')).ok).toBe(true);
    expect(s.currentRecipe().targets!.addToCart!.description).toBe('The Add to basket button');
    expect(saved).toHaveLength(1);
    expect((await s.editTarget('addToCart', '')).ok).toBe(false);
    await s.skip();
    expect(s.get().failure?.stepId).toBe('order');
  });

  it('the driver can be switched between runs', async () => {
    undo.push(registerFakeAct());
    const { s } = setup();
    s.toggleBreakpoint('add');
    s.setDriver('cdp');
    await s.start(false);
    expect(s.get()).toMatchObject({ driver: 'cdp', status: 'done' });
  });
});
