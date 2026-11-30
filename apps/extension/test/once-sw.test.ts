// The service worker's side of the Once app: alarms per install, who runs a due install (panel or offscreen),
// one run at a time, page reads with the same checks as the web page's, and "Move to the Once extension".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ok } from '@once/spec';
import { on, send } from '../src/shared/messages';
import { local, session } from '../src/shared/storage';
import { catchUpOnce, fireOnce, HY_ALARM, onceHandlers } from '../src/sw/once';
import { handleExternal } from '../src/sw/external';
import { CHROME_MIN_DELAY_MS } from '../src/sw/alarms';
import { followOnceRoute, onceRouteToFollow, ONCE_ROUTE_TTL_MS } from '../src/shared/once-route';
import { IMPORT_GRACE_MS, IMPORT_TTL_MS } from '../src/once/import-schema';
import { chromeMock } from './chrome-mock';
import { changeEvents } from './once-fixtures';

const stops: (() => void)[] = [];
afterEach(() => { stops.splice(0).forEach((s) => s()); vi.useRealTimers(); });
const sw = () => stops.push(on('sw', onceHandlers));
const alarm = (id: string) => chromeMock().alarms.create.mock.calls.filter(([n]) => n === HY_ALARM + id).at(-1)?.[1];

describe('HY_SCHEDULE', () => {
  it('arms one alarm per running install, none for paused ones, and clears the rest', async () => {
    sw();
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    const m = chromeMock();
    m.alarms.getAll.mockResolvedValue([{ name: `${HY_ALARM}inst-gone` }, { name: 'recipe:other' }] as never);
    const r = await send('sw', { t: 'HY_SCHEDULE', wanted: [{ id: 'inst-a', everyMs: 120_000, paused: false }, { id: 'inst-b', everyMs: 60_000, paused: true }] });
    expect(r.ok).toBe(true);
    expect(await local.get('hySchedules')).toEqual({ 'inst-a': { everyMs: 120_000, paused: false, nextAt: 1_120_000 }, 'inst-b': { everyMs: 60_000, paused: true, nextAt: null } });
    expect(alarm('inst-a')).toEqual({ when: 1_120_000 });
    expect(alarm('inst-b')).toBeUndefined();
    expect(m.alarms.clear).toHaveBeenCalledWith(`${HY_ALARM}inst-gone`);
    expect(m.alarms.clear).not.toHaveBeenCalledWith('recipe:other');
  });

  it('keeps a running countdown when nothing changed, and counts from the last run when the interval did', async () => {
    sw();
    await local.set('hySchedules', { 'inst-a': { everyMs: 120_000, paused: false, lastRunAt: 500, nextAt: 120_500 } });
    await send('sw', { t: 'HY_SCHEDULE', wanted: [{ id: 'inst-a', everyMs: 120_000, paused: false }] });
    expect((await local.get('hySchedules'))!['inst-a']!.nextAt).toBe(120_500);
    await send('sw', { t: 'HY_SCHEDULE', wanted: [{ id: 'inst-a', everyMs: 300_000, paused: false }] });
    expect((await local.get('hySchedules'))!['inst-a']).toEqual({ everyMs: 300_000, paused: false, lastRunAt: 500, nextAt: 300_500 });
    // Overdue: never sooner than Chrome allows.
    const when = alarm('inst-a')!.when;
    expect(when).toBeGreaterThanOrEqual(Date.now() + CHROME_MIN_DELAY_MS - 50);
  });
});

describe('a due install', () => {
  const schedule = () => local.set('hySchedules', { 'inst-a': { everyMs: 120_000, paused: false, nextAt: 0 } });

  it('goes to an open Once panel while the offscreen document has no Gemini Nano', async () => {
    sw();
    await schedule();
    const panel = vi.fn(() => ok({ accepted: true }));
    const offscreen = vi.fn(() => ok({ accepted: true }));
    stops.push(on('panel', { HY_RUN: panel }), on('offscreen', { HY_RUN: offscreen }));
    await fireOnce('inst-a', 10_000);
    expect(panel).toHaveBeenCalledOnce();
    expect(offscreen).not.toHaveBeenCalled();
    expect((await local.get('hySchedules'))!['inst-a']).toMatchObject({ lastRunAt: 10_000, nextAt: 130_000 });
    expect(alarm('inst-a')).toBeDefined();
  });

  it('goes to the offscreen document with no panel open, or when Nano answers there', async () => {
    sw();
    await schedule();
    const offscreen = vi.fn(() => ok({ accepted: true }));
    stops.push(on('offscreen', { HY_RUN: offscreen }));
    await fireOnce('inst-a', 10_000);
    expect(offscreen).toHaveBeenCalledOnce();
    expect(chromeMock().offscreenOpen).toBe(true);
    const panel = vi.fn(() => ok({ accepted: true }));
    stops.push(on('panel', { HY_RUN: panel }));
    await session.set('hyOffscreenNano', { ok: true, at: 1 });
    await fireOnce('inst-a', 20_000);
    expect(panel).not.toHaveBeenCalled();
    expect(offscreen).toHaveBeenCalledTimes(2);
  });

  it('never runs once paused, and its alarm is cleared', async () => {
    sw();
    await local.set('hySchedules', { 'inst-a': { everyMs: 120_000, paused: true, nextAt: null } });
    const offscreen = vi.fn(() => ok({ accepted: true }));
    stops.push(on('offscreen', { HY_RUN: offscreen }));
    await fireOnce('inst-a');
    await fireOnce('inst-unknown');
    expect(offscreen).not.toHaveBeenCalled();
    expect(chromeMock().alarms.clear).toHaveBeenCalledWith(`${HY_ALARM}inst-a`);
  });

  it('at startup, each overdue install runs once and the others are re-armed', async () => {
    sw();
    await local.set('hySchedules', {
      'inst-a': { everyMs: 120_000, paused: false, nextAt: 1 },
      'inst-b': { everyMs: 120_000, paused: false, nextAt: 9_999_999 },
      'inst-c': { everyMs: 120_000, paused: true, nextAt: null },
    });
    stops.push(on('offscreen', { HY_RUN: () => ok({ accepted: true }) }));
    expect(await catchUpOnce(5000)).toEqual(['inst-a']);
    expect(alarm('inst-b')).toEqual({ when: 9_999_999 });
    expect(alarm('inst-c')).toBeUndefined();
  });

  it('HY_RAN restarts the countdown from a run in the panel', async () => {
    sw();
    await schedule();
    await send('sw', { t: 'HY_RAN', id: 'inst-a', at: 50_000 });
    expect((await local.get('hySchedules'))!['inst-a']).toMatchObject({ lastRunAt: 50_000, nextAt: 170_000 });
  });
});

describe('HY_LOCK', () => {
  const lock = (owner: 'panel' | 'offscreen', on: boolean) => send('sw', { t: 'HY_LOCK', id: 'inst-a', owner, on });

  it('lets one run of an install hold it; only its holder releases it; a stale lock expires', async () => {
    sw();
    expect(await lock('offscreen', true)).toEqual(ok({ granted: true }));
    expect(await lock('panel', true)).toEqual(ok({ granted: false }));
    await lock('panel', false);
    expect(await lock('panel', true)).toEqual(ok({ granted: false }));
    await lock('offscreen', false);
    expect(await lock('panel', true)).toEqual(ok({ granted: true }));
    await session.set('hyRunning', { 'inst-a': { owner: 'panel', at: Date.now() - 6 * 60_000 } });
    expect(await lock('offscreen', true)).toEqual(ok({ granted: true }));
  });
});

describe('HY_SITE', () => {
  it('reads only pages the person allowed, like the web page\'s READ_PAGE', async () => {
    sw();
    (chrome as unknown as { permissions: unknown }).permissions = { contains: vi.fn(async () => false) };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const r = await send('sw', { t: 'HY_SITE', req: { t: 'READ_PAGE', url: 'https://shop.example/p/1' } });
    expect(r.ok && r.value).toMatchObject({ ok: false, error: 'needs-permission', origin: 'https://shop.example/*' });
    expect(fetchSpy).not.toHaveBeenCalled();
    const has = await send('sw', { t: 'HY_SITE', req: { t: 'HAS_SITE', url: 'https://shop.example/p/1' } });
    expect(has.ok && has.value).toEqual({ ok: true, granted: false });
    fetchSpy.mockRestore();
  });
});

describe('IMPORT_INSTALLS and HAS_INSTALLS (from the Once web page)', () => {
  const PAGE = 'http://localhost:5173';
  const sender = { origin: PAGE, url: `${PAGE}/hybrid.html#/app/mine`, tab: { windowId: 1 } } as chrome.runtime.MessageSender;
  const inst = (id: string) => ({ id, catalogId: 'price-drop', title: 'Price drop alert', fields: { url: `${PAGE}/demo-pages/product`, target: 30, every: 2 }, allowCloud: false, paused: false, createdAt: 1, state: {} });
  const ext = (msg: unknown, s = sender) => handleExternal(msg, s, [PAGE], true);

  it('keeps them for the person to confirm, opens the panel, and saves nothing yet', async () => {
    const r = await ext({ t: 'IMPORT_INSTALLS', installs: [inst('inst-a')] });
    expect(r).toEqual({ ok: true });
    expect(chromeMock().sidePanel.open).toHaveBeenCalledWith({ windowId: 1 });
    expect(await session.get('hyImport')).toMatchObject({ origin: PAGE, state: 'waiting', installs: [inst('inst-a')] });
    expect(await local.get('once.installs.v1')).toBeUndefined();
    expect(await ext({ t: 'HAS_INSTALLS', ids: ['inst-a'] })).toEqual({ ok: true, have: [], waiting: true });
  });

  it('refuses a second move while one is being asked about, bad shapes, secrets, and other pages', async () => {
    await ext({ t: 'IMPORT_INSTALLS', installs: [inst('inst-a')] });
    expect(await ext({ t: 'IMPORT_INSTALLS', installs: [inst('inst-b')] })).toMatchObject({ ok: false, error: expect.stringMatching(/already asking/) });
    await session.remove('hyImport');
    expect(await ext({ t: 'IMPORT_INSTALLS', installs: [{ ...inst('inst-a'), extra: 1 }] })).toMatchObject({ ok: false });
    expect(await ext({ t: 'IMPORT_INSTALLS', installs: [{ ...inst('inst-a'), fields: { password: 'x' } }] })).toMatchObject({ ok: false });
    expect(await ext({ t: 'IMPORT_INSTALLS', installs: [{ ...inst('inst-a'), state: { snapshot: 'x'.repeat(1_000_001) } }] })).toMatchObject({ ok: false });
    expect(await ext({ t: 'IMPORT_INSTALLS', installs: [] })).toMatchObject({ ok: false });
    const other = { origin: PAGE, url: `${PAGE}/index.html`, tab: { windowId: 1 } } as chrome.runtime.MessageSender;
    expect(await ext({ t: 'IMPORT_INSTALLS', installs: [inst('inst-a')] }, other)).toMatchObject({ ok: false });
    expect(await handleExternal({ t: 'IMPORT_INSTALLS', installs: [inst('inst-a')] }, { origin: 'https://evil.example', url: 'https://evil.example/' }, [PAGE], true)).toMatchObject({ ok: false });
    expect(await session.get('hyImport')).toBeUndefined();
  });

  it('brings a panel left on another page (sidepanel.html, another tab) to the question in My automations', async () => {
    await ext({ t: 'IMPORT_INSTALLS', installs: [inst('inst-a')] });
    expect(onceRouteToFollow(await session.get('onceRoute'))).toBe('/app/mine');
  });

  it('keeps saying "waiting" a little past the TTL, so a yes given at the end is seen once saved', async () => {
    const at = Date.now() - IMPORT_TTL_MS - IMPORT_GRACE_MS / 2;
    await session.set('hyImport', { id: 'x', origin: PAGE, installs: [], at, state: 'waiting' });
    expect(await ext({ t: 'HAS_INSTALLS', ids: ['inst-a'] })).toEqual({ ok: true, have: [], waiting: true });
    // ...but a new move is not held up by it.
    expect(await ext({ t: 'IMPORT_INSTALLS', installs: [inst('inst-b')] })).toEqual({ ok: true });
    await session.set('hyImport', { id: 'x', origin: PAGE, installs: [], at: Date.now() - IMPORT_TTL_MS - IMPORT_GRACE_MS - 1, state: 'waiting' });
    expect(await ext({ t: 'HAS_INSTALLS', ids: ['inst-a'] })).toEqual({ ok: true, have: [], waiting: false });
  });

  it('opens Once in a tab when the panel cannot open', async () => {
    chromeMock().sidePanel.open.mockRejectedValueOnce(new Error('no gesture'));
    await ext({ t: 'IMPORT_INSTALLS', installs: [inst('inst-a')] });
    expect(chromeMock().tabs.create).toHaveBeenCalledWith({ url: expect.stringMatching(/once\.html#\/app\/mine$/), active: true });
  });

  it('HAS_INSTALLS answers which ids are stored here, once the person answered', async () => {
    await local.set('once.installs.v1', JSON.stringify([inst('inst-a'), inst('inst-c')]));
    await session.set('hyImport', { id: 'x', origin: PAGE, installs: [], at: Date.now(), state: 'done' });
    expect(await ext({ t: 'HAS_INSTALLS', ids: ['inst-a', 'inst-b'] })).toEqual({ ok: true, have: ['inst-a'], waiting: false });
  });
});

describe('onceRoute (show the Once app\'s My automations)', () => {
  it('follows only a fresh request for a Once tab', () => {
    expect(onceRouteToFollow({ path: '/app/mine', at: 1000 }, 1000 + ONCE_ROUTE_TTL_MS)).toBe('/app/mine');
    expect(onceRouteToFollow({ path: '/app/mine', at: 1000 }, 1001 + ONCE_ROUTE_TTL_MS)).toBeUndefined();
    expect(onceRouteToFollow({ path: '/install/x', at: Date.now() })).toBeUndefined();
    expect(onceRouteToFollow({ path: 'javascript:1', at: Date.now() })).toBeUndefined();
    expect(onceRouteToFollow(undefined)).toBeUndefined();
  });

  it('a panel page follows one waiting when it opens and one made while it is open, once each', async () => {
    changeEvents();
    await session.set('onceRoute', { path: '/app/mine', at: Date.now() });
    const go = vi.fn();
    await followOnceRoute(go);
    expect(go).toHaveBeenCalledWith('/app/mine');
    await vi.waitFor(async () => expect(await session.get('onceRoute')).toBeUndefined());
    await session.set('onceRoute', { path: '/app/activity', at: Date.now() });
    await vi.waitFor(() => expect(go).toHaveBeenLastCalledWith('/app/activity'));
    expect(go).toHaveBeenCalledTimes(2);
  });
});
