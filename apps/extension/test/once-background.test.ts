// Scheduled runs nobody watches: no model or Gemini Nano only, never the cloud, never an act automation. A run that
// needs the cloud pauses and asks; one that needs Nano where the background has none waits for the panel.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQuotaStore, DEFAULT_POLICY } from '@once/ai';
import { catalogItem } from '@hybrid/catalog';
import { loadInstalls, loadLedger, saveInstalls, type Install } from '@hybrid/storage';
import { install, RESULTS_URL } from '@hybrid/testing';
import { NANO_REASON, runsUnattended, runUnattended, type UnattendedEnv } from '../src/once/background';
import { UNATTENDED_CLOUD_REASON } from '../src/once/gates';
import { addPending, loadPending } from '../src/once/pending';
import { memoryKV, pricedWorld, resetHybrid } from './once-fixtures';

beforeEach(() => { memoryKV(); });
afterEach(resetHybrid);

function envFor(deps: UnattendedEnv['deps'], o: Partial<UnattendedEnv> = {}) {
  const held = new Set<string>();
  const env: UnattendedEnv = {
    ctx: 'offscreen', deps, now: () => 42,
    kv: { refresh: vi.fn(async () => {}), flushed: vi.fn(async () => {}) },
    lock: vi.fn(async (id: string) => (held.has(id) ? false : (held.add(id), true))),
    unlock: vi.fn(async (id: string) => { held.delete(id); }),
    ...o,
  };
  return { env, held };
}

describe('runUnattended', () => {
  it('a price check that reads the price with its rule uses no model, alerts once, and saves state and ledger', async () => {
    const { w, inst, cloudCallsAfterSetup } = await pricedWorld();
    saveInstalls([inst]);
    const notify = vi.fn();
    const log = vi.fn();
    const { env } = envFor({ ...w.deps, notify, log });
    expect(await runUnattended(inst.id, env)).toBe('ran');
    expect(env.kv.refresh).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Price dropped: $24.99', url: inst.fields.url }));
    const [entry] = loadLedger();
    expect(entry).toMatchObject({ installId: inst.id, ok: true, level: 'L0', calls: { L1: 0, L2: 0 } });
    expect(loadInstalls()[0]!.state).toMatchObject({ belowNotified: true, last: { ok: true, level: 'L0' } });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ type: 'ledger', unattended: true, price: 24.99, alerted: true }));
    expect(cloudCallsAfterSetup()).toBe(0);
    expect(env.unlock).toHaveBeenCalledWith(inst.id);
  });

  it('needing the cloud with cloud help on: nothing is sent or counted; it pauses, asks, and waits', async () => {
    const { w, inst, cloudCallsAfterSetup } = await pricedWorld({ allowCloud: true });
    saveInstalls([inst]);
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    const notify = vi.fn();
    const quota = createQuotaStore({ limits: () => DEFAULT_POLICY.quotas });
    const allow = vi.spyOn(quota, 'allow');
    const spend = vi.spyOn(quota, 'spend');
    // In the panel (no Nano here either): the cloud is what it needs.
    const { env } = envFor({ ...w.deps, quota, notify }, { ctx: 'panel' });
    await runUnattended(inst.id, env);
    expect(cloudCallsAfterSetup()).toBe(0);
    expect(allow).not.toHaveBeenCalled();
    expect(spend).not.toHaveBeenCalled();
    const [entry] = loadLedger();
    expect(entry).toMatchObject({ ok: false, calls: { L1: 0, L2: 0 } });
    expect(entry!.reason).toMatch(/Gemini Nano is not available → cloud AI is not available/);
    expect(entry!.sent).toBeUndefined();
    expect(loadPending()).toEqual([{ id: inst.id, kind: 'cloud', at: 42, reason: entry!.reason, pausedByOnce: true }]);
    expect(loadInstalls()[0]!.paused).toBe(true);
    expect(notify).toHaveBeenCalledWith({ title: 'Once needs your OK', body: expect.stringMatching(/Open Once to see exactly what would be sent/) });
    // While it waits (paused), the schedule does not run it again.
    expect(await runUnattended(inst.id, env)).toBe('skipped');
  });

  it('in the offscreen document without Nano, cloud help on: it waits for the panel\'s Nano, not for the cloud', async () => {
    const { w, inst } = await pricedWorld({ allowCloud: true });
    saveInstalls([inst]);
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    const notify = vi.fn();
    const { env } = envFor({ ...w.deps, notify });
    await runUnattended(inst.id, env);
    expect(loadPending()).toEqual([{ id: inst.id, kind: 'nano', at: 42, reason: NANO_REASON }]);
    expect(loadInstalls()[0]!.paused).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it('a check that starts failing says so once; later failures do not', async () => {
    const { w, inst } = await pricedWorld();
    saveInstalls([inst]);
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    const notify = vi.fn();
    const { env } = envFor({ ...w.deps, notify }, { ctx: 'panel' });
    await runUnattended(inst.id, env);
    expect(notify).toHaveBeenCalledWith({ title: 'Once: a check stopped working', body: expect.stringContaining('Price drop alert: ') });
    await runUnattended(inst.id, env);
    expect(notify).toHaveBeenCalledOnce();
  });

  it('a setup saved while the run was in flight is kept: the old run\'s state is not saved over it', async () => {
    const { w, inst } = await pricedWorld();
    saveInstalls([{ ...inst, configRev: 3 }]);
    const fresh = { ...inst, configRev: 4, fields: { ...inst.fields, target: 10 }, state: { binding: { ...inst.state.binding!, sampleText: 'new page' } } };
    // The panel's setup lands in storage during the run; the offscreen cache only sees it on refresh.
    let refreshes = 0;
    const refresh = vi.fn(async () => { if (++refreshes === 2) saveInstalls([fresh]); });
    const { env } = envFor({ ...w.deps, notify: vi.fn() }, { kv: { refresh, flushed: async () => {} } });
    expect(await runUnattended(inst.id, env)).toBe('ran');
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(loadInstalls()[0]).toEqual(fresh);
    expect(loadLedger()).toHaveLength(1);
  });

  it('with cloud help off, a failing run just fails: no pending OK, no pause', async () => {
    const { w, inst } = await pricedWorld();
    saveInstalls([inst]);
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    const { env } = envFor({ ...w.deps, notify: vi.fn() }, { ctx: 'panel' });
    await runUnattended(inst.id, env);
    expect(loadPending()).toEqual([]);
    expect(loadInstalls()[0]!.paused).toBe(false);
  });

  it('in the offscreen document without Nano, a change that needs it waits for the panel; a later pass clears it', async () => {
    const { w, inst } = await pricedWorld();
    const watch = { ...install('results-watch', { url: RESULTS_URL, every: 2 }), id: 'inst-results' };
    saveInstalls([inst, watch]);
    const { env } = envFor({ ...w.deps, notify: vi.fn() });
    await runUnattended(watch.id, env); // first look, no model
    w.state.resultsPosted = true;
    w.device.setAvailable(false);
    await runUnattended(watch.id, env);
    expect(loadPending()).toEqual([{ id: watch.id, kind: 'nano', at: 42, reason: NANO_REASON }]);
    w.device.setAvailable(true);
    w.device.setScript([{ json: { meaningful: true, reason: 'Results are posted.' } }]);
    await runUnattended(watch.id, env);
    expect(loadPending()).toEqual([]);
  });

  it('skips what may not run unattended: paused, not set up, manual, act, unknown, or already running', async () => {
    const { w, inst } = await pricedWorld();
    const manual = { ...install('polite-reply', {}), id: 'inst-reply' };
    const notSetUp = { ...inst, id: 'inst-new', state: {} };
    saveInstalls([{ ...inst, paused: true }, manual, notSetUp]);
    const { env, held } = envFor({ ...w.deps, notify: vi.fn() });
    for (const id of ['inst-price', 'inst-reply', 'inst-new', 'inst-none']) expect(await runUnattended(id, env)).toBe('skipped');
    saveInstalls([inst]);
    held.add(inst.id);
    expect(await runUnattended(inst.id, env)).toBe('skipped');
    expect(loadLedger()).toEqual([]);
    expect(runsUnattended({ ...install('act', {}), id: 'inst-act' })).toBe(false);
  });

  it('a store install never runs unattended, even a scheduled watch recipe: creator recipes run by hand in the Once app', async () => {
    // Bought or got from "From creators": catalogId 'custom' with the listing it came from. Watch, act and tab recipes
    // install through the classic install screen (OPEN_INSTALL), whose runtime schedules them.
    const { w, inst } = await pricedWorld();
    const recipe = catalogItem(inst.catalogId)!.recipe;
    expect(recipe.trigger.type).toBe('schedule');
    const fromStore: Install = {
      ...inst, id: 'inst-store', catalogId: 'custom', recipe,
      listing: { id: recipe.id, version: recipe.version, authorName: 'Demo creator 1', price: { amount: 500, currency: 'USD' } },
    };
    saveInstalls([fromStore]);
    expect(runsUnattended(fromStore)).toBe(false);
    const { env } = envFor({ ...w.deps, notify: vi.fn() });
    expect(await runUnattended(fromStore.id, env)).toBe('skipped');
    expect(loadLedger()).toEqual([]);
  });

  it('a cloud wait holds the install while it is paused; resumed from its card, it runs again and the wait ends', async () => {
    const { w, inst } = await pricedWorld();
    saveInstalls([{ ...inst, paused: true }]);
    addPending({ id: inst.id, kind: 'cloud', at: 1, reason: UNATTENDED_CLOUD_REASON, pausedByOnce: true });
    const { env } = envFor({ ...w.deps, notify: vi.fn() });
    expect(await runUnattended(inst.id, env)).toBe('skipped');
    saveInstalls([inst]); // Resume on the card
    expect(await runUnattended(inst.id, env)).toBe('ran');
    expect(loadLedger()).toHaveLength(1);
    expect(loadPending()).toEqual([]);
  });
});
