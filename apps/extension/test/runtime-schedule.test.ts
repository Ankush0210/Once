// B8 scheduler wiring and B9 approvals. E2E-03 in unit form (scheduled page-watcher: unchanged → 0 AI calls,
// changed → notification), E2E-10 (unattended shop-reorder pauses at the commit and posts an inbox approval)
// and E2E-11 (approve resumes in the same tab and completes; reject stops and closes the tab).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok, RecipeSchema, type Recipe } from '@once/spec';
import type { RunResult } from '@once/runtime';
import pageWatcher from '../../../recipes/page-watcher/recipe.json';
import { runWindowHandlers } from '../src/drivers/run-window';
import { offscreenHandlers } from '../src/offscreen/handlers';
import { actOnInbox, type InboxDeps } from '../src/run/inbox-actions';
import { listInbox } from '../src/shared/inbox';
import { runKey } from '../src/shared/keys';
import { on, send } from '../src/shared/messages';
import { local, session } from '../src/shared/storage';
import { uninstall } from '../src/sidepanel/pages/library/installed';
import { ALARM_PREFIX, catchUp, fire, initAlarms, schedulable, syncAlarms } from '../src/sw/alarms';
import { initNotifications } from '../src/sw/notifications';
import { startRouter } from '../src/sw/router';
import { initTabs } from '../src/sw/tabs';
import { install, SHOP, shopRecipe, testEnv, v1Binding, type TestEnv } from './runtime-fixtures';
import { fakeBrowser, type FakeBrowser } from './runtime-world';

const PAGE = 'http://localhost:5174/demo-pages/article';
const html = (body: string) => `<html><head><title>Town pool</title></head><body><main>${body}</main></body></html>`;

let b: FakeBrowser;
let stops: (() => void)[] = [];
let results: RunResult[];

function wire(env: TestEnv) {
  results = [];
  stops.push(startRouter({ ...runWindowHandlers }));
  stops.push(on('offscreen', offscreenHandlers(async () => env)));
  stops.push(on('panel', { RUN_RESULT: (m) => { results.push(m.result as RunResult); return ok(undefined); } }));
  initTabs();
  initNotifications();
}
const nth = (n: number) => vi.waitFor(() => { if (results.length < n) throw new Error(`waiting for run ${n}`); return results[n - 1]!; }, { timeout: 8000 });

beforeEach(() => { b = fakeBrowser(); });
afterEach(() => { stops.forEach((s) => s()); stops = []; vi.unstubAllGlobals(); });

describe('alarms (LLD §11.5)', () => {
  it('schedules enabled scheduled recipes, skips manual ones and act recipes that are not unattended', async () => {
    const watcher = RecipeSchema.parse(pageWatcher);
    await install(watcher, { url: PAGE });
    await install(shopRecipe(), { shopUrl: SHOP, items: ['kettle'] });
    const scheduledShop = shopRecipe({ id: 'shop-nightly', trigger: { type: 'schedule', every: { minutes: 60 } }, permissions: ['act.sites', 'cloud.ai', 'act.unattended'] });
    await install(scheduledShop, { shopUrl: SHOP, items: ['kettle'] }, { unattended: false });
    const s = await syncAlarms(1_000_000);
    expect(Object.keys(s)).toEqual(['page-watcher']);
    expect(b.m.alarms.create).toHaveBeenCalledWith(`${ALARM_PREFIX}page-watcher`, { when: 1_030_000 });
    expect(schedulable({ recipe: scheduledShop, unattended: true, enabled: true } as never)).toBe(true);

    await local.update('installed', (i = {}) => ({ ...i, 'page-watcher': { ...i['page-watcher']!, enabled: false } }));
    b.m.alarms.getAll.mockResolvedValueOnce([{ name: `${ALARM_PREFIX}page-watcher`, scheduledTime: 0 }] as never);
    expect(await syncAlarms(2_000_000)).toEqual({});
    expect(b.m.alarms.clear).toHaveBeenCalledWith(`${ALARM_PREFIX}page-watcher`);
  });

  it('runs an overdue schedule once at startup, however many runs it missed', async () => {
    const env = testEnv({ device: [{ json: { meaningful: false, reason: 'Nothing new.' } }] });
    wire(env);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(html('<p>Open 9:00</p>'))));
    await install(RecipeSchema.parse(pageWatcher), { url: PAGE });
    const now = Date.now();
    await local.set('schedules', { 'page-watcher': { lastRunAt: now - 10 * 3_600_000, nextAt: now - 9 * 3_600_000 } });
    expect(await catchUp(now)).toEqual(['page-watcher']);
    await nth(1);
    expect(results).toHaveLength(1);
    expect((await local.get('schedules'))!['page-watcher']).toEqual({ lastRunAt: now, nextAt: now + 3_600_000 });
  });
});

describe('E2E-03 (unit): scheduled page-watcher', () => {
  it('unchanged page → 0 AI calls and no notification; changed → one Nano call and a notification', async () => {
    const env = testEnv({ device: [
      { json: { meaningful: false, reason: 'First look at the page.' }, times: 1 },
      { json: { meaningful: true, reason: 'Opening time moved from 9:00 to 7:00.' } },
    ] });
    wire(env);
    initAlarms();
    let body = '<p>The pool opens at 9:00.</p>';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(html(body))));
    await install(RecipeSchema.parse(pageWatcher), { url: PAGE, focus: 'opening hours' });
    await syncAlarms();
    const alarm = () => b.m.alarms.onAlarm.fire({ name: `${ALARM_PREFIX}page-watcher` } as never);

    alarm();
    expect((await nth(1)).status).toBe('ok');
    expect(env.device.calls).toHaveLength(1);           // first run: everything is new
    expect(b.m.notificationsById.size).toBe(0);

    alarm();
    const second = await nth(2);
    expect(second).toMatchObject({ status: 'ok', calls: { L1: 0, L2: 0 } });
    expect(env.device.calls).toHaveLength(1);
    expect(b.m.notificationsById.size).toBe(0);
    const skipped = ((await local.get('ledger')) ?? []).filter((e) => e.runId === second.runId && e.level === 'skipped').map((e) => e.stepId);
    expect(skipped).toEqual(['judge', 'alert']);

    body = '<p>The pool opens at 7:00 from Monday.</p>';
    alarm();
    expect((await nth(3)).status).toBe('ok');
    expect(env.device.calls).toHaveLength(2);
    const [n] = [...b.m.notificationsById.values()];
    expect(n).toMatchObject({ title: 'Changed: Town pool', message: 'Opening time moved from 9:00 to 7:00.' });
    expect((await local.get('schedules'))!['page-watcher']!.lastRunAt).toBeGreaterThan(0);
  });
});

describe('E2E-10 / E2E-11 (unit): unattended shop-reorder with an approval', () => {
  const nightly = (): Recipe => shopRecipe({ trigger: { type: 'schedule', every: { minutes: 60 } }, permissions: ['act.sites', 'cloud.ai', 'act.unattended'] });
  const deps: InboxDeps = {
    runs: {
      start: (recipeId, o) => send('sw', { t: 'RUN', recipeId, mode: o.mode }),
      resume: (runId, decision) => send('sw', { t: 'RESUME', runId, decision }),
    },
    heal: async () => ({ ok: true, message: 'healed' }),
    openTab: async () => undefined,
    online: () => true,
  };

  async function pausedRun(env: TestEnv) {
    wire(env);
    await install(nightly(), { shopUrl: SHOP, items: ['kettle'] }, { unattended: true }, { shop: await v1Binding() });
    await fire('shop-reorder');
    const r = await nth(1);
    const [item] = await listInbox({ kind: 'approval' });
    return { r, item: item! };
  }

  it('E2E-10: pauses at Place order in the minimized run window and asks in the inbox', async () => {
    const env = testEnv();
    const { r, item } = await pausedRun(env);
    expect(r).toMatchObject({ status: 'paused', error: { code: 'PAUSED' } });
    expect(item).toMatchObject({ kind: 'approval', recipeId: 'shop-reorder', runId: r.runId, status: 'open', data: { type: 'resume_run', runId: r.runId } });
    expect(item.title).toMatch(/Place order/);
    const state = await local.get(runKey(r.runId)) as { tabId: number; stepIndex: number };
    expect(state.stepIndex).toBe(4);
    expect(b.m.tabsById.has(state.tabId)).toBe(true);    // the paused run keeps its tab
    expect(b.m.windowsById.get(b.m.tabsById.get(state.tabId)!.windowId)!.state).toBe('minimized');
    expect(b.history.some((h) => h.url.includes('/demo/shop/order'))).toBe(false);
    expect(env.confirms).toEqual([]);                     // no dialog in the background
  });

  it('E2E-11: approve resumes in the same tab and completes the order', async () => {
    const env = testEnv();
    const { r, item } = await pausedRun(env);
    const tabId = ((await local.get(runKey(r.runId))) as { tabId: number }).tabId;
    expect(await actOnInbox(item, 'approve', deps)).toEqual(ok('approved; the run continues'));
    const done = await nth(2);
    expect(done).toMatchObject({ runId: r.runId, status: 'ok' });
    expect(b.history.filter((h) => h.tabId === tabId).at(-1)!.url).toContain('/demo/shop/order');
    const order = ((await local.get('ledger')) ?? []).filter((e) => e.stepId === 'order').at(-1)!;
    expect(order.reason).toMatch(/approved in the inbox/);
    expect((await listInbox({ kind: 'approval' }))[0]!.status).toBe('done');
    expect(await local.get(runKey(r.runId))).toBeUndefined();
    await vi.waitFor(() => expect(b.m.tabsById.has(tabId)).toBe(false));   // closed when the run ended
  });

  it('E2E-11: reject stops the run, closes its tab and orders nothing', async () => {
    const { r, item } = await pausedRun(testEnv());
    const tabId = ((await local.get(runKey(r.runId))) as { tabId: number }).tabId;
    await actOnInbox(item, 'reject', deps);
    expect(await nth(2)).toMatchObject({ status: 'stopped', error: { code: 'CONFIRM_DECLINED' } });
    expect(b.m.tabsById.has(tabId)).toBe(false);
    expect(b.history.some((h) => h.url.includes('/demo/shop/order'))).toBe(false);
  });

  it('the approval item says when it expires (approval_ttl_hours)', async () => {
    const before = Date.now();
    const { item } = await pausedRun(testEnv());
    expect(item.expiresAt).toBeGreaterThanOrEqual(before + 12 * 3_600_000);
    expect(item.expiresAt).toBeLessThanOrEqual(Date.now() + 12 * 3_600_000);
  });

  it('uninstall ends a paused run: its state is removed and its run-window tab closes', async () => {
    const { r } = await pausedRun(testEnv());
    const tabId = ((await local.get(runKey(r.runId))) as { tabId: number }).tabId;
    await local.set(runKey('run_other'), { runId: 'run_other', recipeId: 'page-watcher' } as never);
    const report = await uninstall('shop-reorder');
    expect(report.removedKeys).toContain(runKey(r.runId));
    expect(await local.get(runKey(r.runId))).toBeUndefined();
    expect(await local.get(runKey('run_other'))).toBeDefined();       // other recipes' runs stay
    await vi.waitFor(() => expect(b.m.tabsById.has(tabId)).toBe(false));
    expect((await session.get('runTabs'))?.[r.runId]).toBeUndefined();
    expect((await listInbox({ kind: 'approval' }))[0]!.status).toBe('dismissed');
  });

  it('an approval older than approval_ttl_hours expires and closes the tab', async () => {
    const { r, item } = await pausedRun(testEnv());
    const state = (await local.get(runKey(r.runId))) as { tabId: number; pausedAt: number };
    await local.set(runKey(r.runId), { ...state, pausedAt: state.pausedAt - 13 * 3_600_000 } as never);
    await actOnInbox(item, 'approve', deps);
    expect(await nth(2)).toMatchObject({ status: 'stopped', error: { code: 'APPROVAL_EXPIRED' } });
    expect(b.m.tabsById.has(state.tabId)).toBe(false);
  });
});
