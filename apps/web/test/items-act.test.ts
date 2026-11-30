// The two "do a task in a web app" items: they hand off to the Once extension with OPEN_INSTALL (its side panel's
// install screen does permissions, settings, setup, a dry run and the commit confirm). Nothing here contacts a site.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecipeIdSchema, validateRecipe } from '@once/spec';
import { DEMO_VALIDATE } from '../src/hybrid/demo-origin';
import { actForm, actShop } from '../src/hybrid/items/act';
import { ACT_RECIPE_IDS, openActInstall } from '../src/hybrid/items/act/handoff';
import { ACT_TASKS } from '../src/hybrid/items/act/tasks';
import type { ExternalRuntime } from '../src/extension';
import type { Install } from '../src/hybrid/storage';
import { demoWorld } from '../src/hybrid/testing';

const EXT = 'lkpgfpjgdnmpkilgjebhdbkdmghladpg';

/** A chrome.runtime the page sees: records what it sends, answers with `reply` or fails with `error` (lastError). */
function runtime(reply: (msg: unknown) => unknown = () => ({ ok: true }), error?: string): ExternalRuntime & { sent: { id: string; msg: unknown }[] } {
  const sent: { id: string; msg: unknown }[] = [];
  const rt: ExternalRuntime & { sent: typeof sent } = {
    sent,
    sendMessage(id, msg, cb) {
      sent.push({ id, msg });
      queueMicrotask(() => {
        rt.lastError = error ? { message: error } : undefined;
        cb(error ? undefined : reply(msg));
        rt.lastError = undefined;
      });
    },
  };
  return rt;
}

const inst = (catalogId: string): Install => ({
  id: `i-${catalogId}`, catalogId: catalogId as Install['catalogId'], title: catalogId, fields: {}, allowCloud: false, paused: false, createdAt: 0, state: {},
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('openActInstall (hand-off to the extension)', () => {
  it('sends exactly { t: OPEN_INSTALL, recipeId } to the extension id', async () => {
    for (const id of ACT_RECIPE_IDS) {
      const rt = runtime();
      expect(await openActInstall(id, { extensionId: EXT, runtime: rt })).toEqual({ ok: true, value: undefined });
      expect(rt.sent).toEqual([{ id: EXT, msg: { t: 'OPEN_INSTALL', recipeId: id } }]);
    }
  });

  it('only hands off the recipes it knows, which are ids the extension accepts', async () => {
    expect([...ACT_RECIPE_IDS]).toEqual(['shop-reorder', 'form-helper']);
    for (const id of ACT_RECIPE_IDS) expect(RecipeIdSchema.safeParse(id).success).toBe(true);
    const rt = runtime();
    const r = await openActInstall('portal-statement', { extensionId: EXT, runtime: rt });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/not a web-app task/);
    expect(rt.sent).toEqual([]);
  });

  it('says how to fix it when the extension is missing, unknown or turned off', async () => {
    const none = await openActInstall('shop-reorder', { extensionId: EXT, runtime: undefined });
    expect(!none.ok && none.error).toMatch(/Once extension is not installed or is turned off.*chrome:\/\/extensions/);
    const noId = await openActInstall('shop-reorder', { extensionId: undefined, runtime: runtime() });
    expect(!noId.ok && noId.error).toMatch(/does not know the Once extension's id.*\?ext=<id>/);
    const gone = await openActInstall('shop-reorder', { extensionId: EXT, runtime: runtime(undefined, 'Could not establish connection. Receiving end does not exist.') });
    expect(!gone.ok && gone.error).toMatch(/^Could not open the Once side panel: Could not establish connection\. Receiving end does not exist\. Check/);
  });

  it('passes on what the extension refused (older build, wrong origin)', async () => {
    const r = await openActInstall('form-helper', { extensionId: EXT, runtime: runtime(() => ({ ok: false, error: 'Unknown request.' })) });
    expect(!r.ok && r.error).toMatch(/^Could not open the Once side panel: Unknown request\./);
  });

  it("inside the extension's own Once panel it opens the install screen there and sends no message", async () => {
    const rt = runtime();
    const opened: string[] = [];
    const r = await openActInstall('shop-reorder', { extensionId: EXT, runtime: rt, openInPanel: (p) => opened.push(p) });
    expect(r).toEqual({ ok: true, value: undefined });
    expect(opened).toEqual(['/install/shop-reorder']);
    expect(rt.sent).toEqual([]);
    expect((await openActInstall('portal-statement', { openInPanel: (p) => opened.push(p) })).ok).toBe(false);
    expect(opened).toHaveLength(1);
  });

  it('times out when nothing answers', async () => {
    vi.useFakeTimers();
    const p = openActInstall('shop-reorder', { extensionId: EXT, runtime: { sendMessage: () => undefined }, timeoutMs: 500 });
    await vi.advanceTimersByTimeAsync(600);
    const r = await p;
    expect(!r.ok && r.error).toMatch(/did not answer/);
    vi.useRealTimers();
  });
});

describe('the act store items', () => {
  it('carry the real act recipes, valid in demo mode, locked to the demo apps', () => {
    for (const [m, recipeId] of [[actShop, 'shop-reorder'], [actForm, 'form-helper']] as const) {
      expect(m.item.recipe.id).toBe(recipeId);
      expect(m.item.recipe.kind).toBe('act');
      expect(m.item.kind).toBe('act');
      expect(m.item.scheduled).toBe(false);
      expect(m.item.fields).toEqual([]);
      const v = validateRecipe(m.item.recipe, DEMO_VALIDATE);
      expect(v.ok ? [] : v.error).toEqual([]);
      expect(m.item.recipe.sites!.every((s) => s.startsWith('http://localhost:5174/demo/'))).toBe(true);
    }
    expect(actShop.item.id).toBe('act');
    expect(actForm.item.id).toBe('act-form');
    expect(actShop.item.title).toBe('Reorder from Demo Shop');
    expect(actForm.item.title).toBe('Fill a form on Demo Portal');
  });

  it('say in the store that it is a dry run first and what is never done without you', () => {
    expect(actShop.item.setupNote).toMatch(/dry run/);
    expect(ACT_TASKS['shop-reorder'].guard).toMatch(/always asks you before Place order/);
    expect(ACT_TASKS['form-helper'].guard).toMatch(/never presses Submit/);
    expect(actShop.specs).toContainEqual(['Before Place order', 'always asks you']);
    // The shop recipe's Place order target is a commit target: the extension confirms it (act safety logic, unchanged).
    expect(actShop.item.recipe.targets?.placeOrder?.commit).toBe(true);
    expect(actForm.item.recipe.steps.some((s) => s.kind === 'act.click')).toBe(false);
  });

  it('setup hands off, records a no-model ledger entry and saves when it opened', async () => {
    const rt = runtime();
    vi.stubGlobal('chrome', { runtime: rt });
    const { deps } = demoWorld();
    const phases: string[] = [];
    const r = await actShop.setup!({ deps: { ...deps, now: () => 1000 }, inst: inst('act'), phase: (p) => phases.push(p), signal: new AbortController().signal });
    expect(rt.sent.map((s) => s.msg)).toEqual([{ t: 'OPEN_INSTALL', recipeId: 'shop-reorder' }]);
    expect(phases).toEqual(['fetch', 'done']);
    expect(actShop.phaseText?.fetch).toMatch(/Once side panel/);
    expect(r).toMatchObject({ ok: true, state: { data: { recipeId: 'shop-reorder', openedAt: 1000 } } });
    expect(r.ok && r.message).toMatch(/Install Reorder my usual items/);
    expect(r.entry).toMatchObject({ step: 'handoff', level: 'L0', ok: true, calls: { L1: 0, L2: 0 }, installId: 'i-act' });
    expect(r.entry!.sent).toBeUndefined();
  });

  it('setup fails with the fix when the extension is missing, and sends nothing once cancelled', async () => {
    vi.stubGlobal('chrome', undefined);
    const { deps } = demoWorld();
    const r = await actForm.setup!({ deps, inst: inst('act-form'), phase: () => {}, signal: new AbortController().signal });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/not installed or is turned off/);
    expect(r.entry).toMatchObject({ ok: false, level: 'L0', step: 'handoff' });

    const rt = runtime();
    vi.stubGlobal('chrome', { runtime: rt });
    const ac = new AbortController();
    ac.abort();
    const c = await actForm.setup!({ deps, inst: inst('act-form'), phase: () => {}, signal: ac.signal });
    expect(c.ok).toBe(false);
    expect(rt.sent).toEqual([]);
  });

  it('a manual run opens the install screen again and ignores the text box', async () => {
    const rt = runtime();
    vi.stubGlobal('chrome', { runtime: rt });
    const { deps } = demoWorld();
    const out = await actForm.runText!({ ...deps, now: () => 5 }, inst('act-form'), 'anything');
    expect(rt.sent.map((s) => s.msg)).toEqual([{ t: 'OPEN_INSTALL', recipeId: 'form-helper' }]);
    expect(out.entry).toMatchObject({ ok: true, level: 'L0', step: 'handoff' });
    expect(out.state).toMatchObject({ data: { recipeId: 'form-helper', openedAt: 5 }, last: { ok: true, level: 'L0' } });
    expect(out.entry.reason).not.toContain('anything');
  });
});
