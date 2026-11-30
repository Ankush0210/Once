// B7: run wiring. E2E-02 in unit form (manual polite-reply end to end at L1 through SW → offscreen → run
// queue, with the ledger entry and broadcasts), E2E-04 (the consent preview is exactly what the cloud got),
// the offscreen storage bridge, the run queue's concurrency and the extension host adapter.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok, RecipeSchema, type Recipe } from '@once/spec';
import type { RunResult } from '@once/runtime';
import politeReply from '../../../recipes/polite-reply/recipe.json';
import { createExtHost } from '../src/drivers/ext-host';
import { runWindowHandlers } from '../src/drivers/run-window';
import { offscreenHandlers } from '../src/offscreen/handlers';
import { createRunQueue } from '../src/offscreen/run-queue';
import { installStorageShim, storageHandlersFor } from '../src/offscreen/storage-bridge';
import { consentByMessage } from '../src/run/deps';
import { startRun } from '../src/run/start-run';
import { listInbox } from '../src/shared/inbox';
import { CONSENT_PREVIEW_MAX, emit, on, send, type MsgOf } from '../src/shared/messages';
import { local } from '../src/shared/storage';
import { startRouter } from '../src/sw/router';
import { install, testEnv, type TestEnv } from './runtime-fixtures';
import { fakeBrowser } from './runtime-world';

const polite = (): Recipe => RecipeSchema.parse(politeReply);
const REPLY = { text: 'Hi! Could you send the slides by 3pm today? Thanks a lot.', before: 'rude' };
const DRAFT = 'You still have not sent the slides. I need them by 3pm.';

let stops: (() => void)[] = [];
afterEach(() => { stops.forEach((s) => s()); stops = []; });

/** SW router + offscreen handlers + a panel that collects RUN_RESULT and LEDGER_APPENDED. */
function wire(env: TestEnv) {
  const results: RunResult[] = [];
  const appended: string[] = [];
  stops.push(startRouter({ ...runWindowHandlers }));
  stops.push(on('offscreen', offscreenHandlers(async () => env)));
  stops.push(on('panel', {
    RUN_RESULT: (m) => { results.push(m.result as RunResult); return ok(undefined); },
    LEDGER_APPENDED: (m) => { appended.push(...m.entries.map((e) => e.stepId)); return ok(undefined); },
  }));
  return { results, appended, done: () => vi.waitFor(() => { if (!results.length) throw new Error('no result yet'); return results[0]!; }) };
}

describe('E2E-02 (unit): manual polite-reply end to end at L1', () => {
  beforeEach(() => { fakeBrowser(); });

  it('runs through SW → offscreen → queue, writes a correct ledger entry and broadcasts the result', async () => {
    const env = testEnv({ device: [{ json: REPLY }], confirm: true });
    const shown: unknown[] = [];
    env.show = async (c) => { shown.push(c); };
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await install(polite(), { tone: 'friendly' });
    const w = wire(env);

    const accepted = await send('sw', { t: 'RUN', recipeId: 'polite-reply', mode: 'foreground', inputs: { draft: DRAFT } });
    expect(accepted.ok && accepted.value.runId).toMatch(/^run_/);
    const r = await w.done();

    expect(r).toMatchObject({ status: 'ok', calls: { L1: 1, L2: 0 }, levels: { reply: 'L1' } });
    expect(r.runId).toBe(accepted.ok && accepted.value.runId);
    expect(r.outputs.reply).toEqual(REPLY);
    expect(shown).toEqual([REPLY.text]);
    expect(writeText).toHaveBeenCalledWith(REPLY.text);
    expect(env.confirms).toHaveLength(1);
    expect(env.device.calls[0]!.text).toContain(DRAFT);

    const ledger = (await local.get('ledger')) ?? [];
    const entry = ledger.find((e) => e.stepId === 'reply')!;
    expect(entry).toMatchObject({ runId: r.runId, recipeId: 'polite-reply', recipeVersion: '1.0.0', kind: 'ai.rewrite', level: 'L1', attempt: 1, verdict: 'pass', leftDevice: false });
    expect(entry.sentPreview).toBeUndefined();
    expect(ledger.map((e) => e.stepId)).toEqual(['reply', 'show', 'copy']);
    await vi.waitFor(() => expect(w.appended).toEqual(['reply', 'show', 'copy']));
  });

  it('fails clearly for a recipe that is not installed', async () => {
    const r = await startRun({ recipeId: 'polite-reply', mode: 'foreground' }, testEnv());
    expect(r).toMatchObject({ status: 'failed', error: { code: 'INVALID_RECIPE' } });
  });
});

describe('E2E-04 (unit): consent preview equals what the cloud client received', () => {
  beforeEach(() => { fakeBrowser(); });

  it('asks with the exact text, sends it on yes, and the ledger shows the same text as "left this device"', async () => {
    const env = testEnv({ deviceAvailable: false, cloud: [{ json: REPLY }], consent: true, confirm: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => undefined) }, configurable: true });
    await install(polite(), { tone: 'friendly' });
    const r = await startRun({ recipeId: 'polite-reply', mode: 'foreground', inputs: { draft: DRAFT } }, env);
    expect(r.status).toBe('ok');
    expect(env.consents).toHaveLength(1);
    expect(env.consents[0]!.purpose).toBe('run');
    expect(env.cloud.calls).toHaveLength(1);
    expect(env.cloud.calls[0]!.prompt.userText).toBe(env.consents[0]!.preview);
    const entry = ((await local.get('ledger')) ?? []).find((e) => e.stepId === 'reply')!;
    expect(entry).toMatchObject({ level: 'L2', leftDevice: true, sentPreview: env.consents[0]!.preview });
  });

  it('a draft over 500 characters: the dialog shows all of it, the cloud gets exactly that, the ledger keeps a labeled cut', async () => {
    const env = testEnv({ deviceAvailable: false, cloud: [{ json: REPLY }], consent: true, confirm: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => undefined) }, configurable: true });
    await install(polite(), { tone: 'friendly' });
    const draft = `${DRAFT} ${'Please also bring the printed handouts for the whole team. '.repeat(20)}`.trim();
    expect(draft.length).toBeGreaterThan(1000);
    const r = await startRun({ recipeId: 'polite-reply', mode: 'foreground', inputs: { draft } }, env);
    expect(r.status).toBe('ok');
    const preview = env.consents[0]!.preview;
    expect(preview).toContain(draft);
    expect(env.cloud.calls[0]!.prompt.userText).toBe(preview);
    const entry = ((await local.get('ledger')) ?? []).find((e) => e.stepId === 'reply')!;
    expect(entry.sentPreview).toBe(`${preview.slice(0, 500)}… [truncated: first 500 of ${preview.length} chars]`);
  });

  it('sends nothing when consent is declined', async () => {
    const env = testEnv({ deviceAvailable: false, cloud: [{ json: REPLY }], consent: false });
    await install(polite(), { tone: 'friendly' });
    const r = await startRun({ recipeId: 'polite-reply', mode: 'foreground', inputs: { draft: DRAFT } }, env);
    expect(r.status).not.toBe('ok');
    expect(env.cloud.calls).toHaveLength(0);
  });

  it('asks the side panel by message from the offscreen document (CONSENT_REQ → CONSENT_RES)', async () => {
    let seen: MsgOf<'CONSENT_REQ'> | undefined;
    stops.push(on('panel', {
      CONSENT_REQ: (m) => { seen = m; emit('all', { t: 'CONSENT_RES', reqId: m.reqId, ok: true, remember: 'always' }); return ok(undefined); },
    }));
    const a = await consentByMessage('offscreen')({ purpose: 'relocate', recipeId: 'shop-reorder', preview: 'c1|button|Add', reason: 'device unavailable' });
    expect(a).toEqual({ ok: true, remember: 'always' });
    expect(seen).toMatchObject({ purpose: 'relocate', preview: 'c1|button|Add', recipeId: 'shop-reorder' });

    // The whole preview goes to the dialog, never a cut copy (the person approves exactly what is sent).
    const long = `${'page text '.repeat(3000)}end`;
    expect(await consentByMessage('offscreen')({ purpose: 'run', recipeId: 'shop-reorder', preview: long, reason: 'r' })).toMatchObject({ ok: true });
    expect(seen?.preview).toBe(long);
    seen = undefined;
    const tooLong = 'x'.repeat(CONSENT_PREVIEW_MAX + 1);
    expect(await consentByMessage('offscreen')({ purpose: 'run', recipeId: 'shop-reorder', preview: tooLong, reason: 'r' })).toEqual({ ok: false });
    expect(seen).toBeUndefined();                                    // refused without asking: nothing is sent
  });
});

describe('offscreen storage bridge', () => {
  it('forwards chrome.storage from a context without it to the service worker', async () => {
    const real = chrome.storage;
    stops.push(startRouter(storageHandlersFor(() => real)));
    (chrome as { storage?: unknown }).storage = undefined;
    expect(installStorageShim()).toBe(true);
    await local.set('schedules', { a: { nextAt: 5 } });
    expect(await local.get('schedules')).toEqual({ a: { nextAt: 5 } });
    expect((real.local as unknown as { data: Record<string, unknown> }).data.schedules).toEqual({ a: { nextAt: 5 } });
    await local.remove('schedules');
    expect(await local.get('schedules')).toBeUndefined();
    expect(installStorageShim()).toBe(false);          // a context that has storage keeps it
  });
});

describe('run queue (LLD §4.4)', () => {
  const result = (runId: string): RunResult => ({ runId, status: 'ok', outputs: {}, calls: { L1: 0, L2: 0 }, levels: {}, staleBindings: [], ms: 0 });

  it('runs one per recipe and at most one act plus one data run at a time', async () => {
    const kinds: Record<string, Recipe['kind']> = { shop: 'act', portal: 'act', watch: 'watch' };
    const q = createRunQueue(async (id) => kinds[id]);
    const gates: Record<string, () => void> = {};
    const started: string[] = [];
    const job = (runId: string, recipeId: string) => q.submit({
      runId, recipeId, start: () => new Promise<RunResult>((res) => { started.push(runId); gates[runId] = () => res(result(runId)); }),
    });
    const a = job('a', 'shop');
    job('b', 'portal');
    job('c', 'watch');
    job('d', 'watch');
    await vi.waitFor(() => expect(started).toEqual(['a', 'c']));
    expect(q.waiting()).toBe(2);
    gates.a!();
    expect((await a.result).runId).toBe('a');
    await vi.waitFor(() => expect(started).toEqual(['a', 'c', 'b']));
    gates.c!();
    await vi.waitFor(() => expect(started).toEqual(['a', 'c', 'b', 'd']));
  });
});

describe('extension host adapter', () => {
  beforeEach(() => { fakeBrowser(); });

  it('keeps recipe data under the recipe\'s own keys', async () => {
    const h = createExtHost({ recipeId: 'page-watcher', context: 'offscreen' });
    await h.store.set('store:page-watcher:k', { a: 1 });
    expect(await h.store.get('store:page-watcher:k')).toEqual({ a: 1 });
    await expect(h.store.get('store:other:k')).rejects.toThrow(/outside this recipe/);
    await expect(h.store.set('installed', {})).rejects.toThrow(/outside this recipe/);
  });

  it('maps inbox items, fetches pages and asks for confirmation by message', async () => {
    const fetch = vi.fn(async () => new Response('<html><head><title>T</title></head><body><p>Hello</p></body></html>', { status: 200 }));
    const h = createExtHost({ recipeId: 'shop-reorder', context: 'offscreen', fetch: fetch as unknown as typeof globalThis.fetch });
    const page = await h.fetchPage('http://localhost:5174/demo-pages/article');
    expect(page).toMatchObject({ status: 200, title: 'T' });
    expect(page.text).toContain('Hello');
    expect(fetch).toHaveBeenCalledWith('http://localhost:5174/demo-pages/article', { credentials: 'omit', redirect: 'follow' });

    const id = await h.inbox({ kind: 'approval', recipeId: 'shop-reorder', runId: 'r1', title: 'Approve: click Place order', body: 'b', action: { type: 'resume_run', runId: 'r1' } });
    expect((await listInbox())[0]).toMatchObject({ id, kind: 'approval', runId: 'r1', data: { type: 'resume_run', runId: 'r1' }, status: 'open' });

    stops.push(on('panel', {
      CONFIRM_REQ: (m) => { emit('all', { t: 'CONFIRM_RES', reqId: m.reqId, ok: m.stepId === 'order' }); return ok(undefined); },
    }));
    const req = { runId: 'r1', recipeId: 'shop-reorder', kind: 'act.click', summary: 'click Place order' };
    expect(await h.confirm({ ...req, stepId: 'order' })).toBe(true);
    expect(await h.confirm({ ...req, stepId: 'other' })).toBe(false);
  });

  it('refuses page reading, copying and downloads where there is no side panel', async () => {
    (chrome.tabs as { query?: unknown }).query = undefined;
    const h = createExtHost({ recipeId: 'x', context: 'offscreen' });
    await expect(h.readPage()).rejects.toThrow(/side panel/);
    await expect(h.copy('a')).rejects.toThrow(/side panel/);
    await expect(h.listTabs('all')).rejects.toThrow(/side panel/);
    expect(await h.captureTab()).toBeNull();
  });
});
