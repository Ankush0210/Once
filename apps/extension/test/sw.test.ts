import { describe, expect, it, vi } from 'vitest';
import { err, ok, onceError } from '@once/spec';
import { emit, on, onContentCall, send } from '../src/shared/messages';
import { session } from '../src/shared/storage';
import { startRouter } from '../src/sw/router';
import { ensureOffscreen, OFFSCREEN_PATH } from '../src/sw/offscreen';
import { initNotifications, notify } from '../src/sw/notifications';
import { callContent, closeTab, endRun, initTabs, openTab } from '../src/sw/tabs';
import { initBadge } from '../src/sw/badge';
import { chromeMock } from './chrome-mock';

const runResult = (runId: string, status = 'ok') => ({
  runId, status, outputs: {}, calls: { L1: 0, L2: 0 }, levels: {}, staleBindings: [], ms: 1,
}) as never;

describe('ensureOffscreen', () => {
  it('creates the document once, also under concurrent calls', async () => {
    await Promise.all([ensureOffscreen(), ensureOffscreen(), ensureOffscreen()]);
    await ensureOffscreen();
    const c = chromeMock().offscreen.createDocument;
    expect(c).toHaveBeenCalledOnce();
    expect(c.mock.calls[0]![0]).toMatchObject({ url: OFFSCREEN_PATH, reasons: ['DOM_PARSER'] });
  });

  it('recreates it after it was closed', async () => {
    await ensureOffscreen();
    await chrome.offscreen.closeDocument();
    await ensureOffscreen();
    expect(chromeMock().offscreen.createDocument).toHaveBeenCalledTimes(2);
  });
});

describe('router: side panel ↔ service worker ↔ offscreen (E2E-01 in unit form)', () => {
  it('relays a ping to the offscreen document, creating it first', async () => {
    startRouter();
    on('offscreen', { PING: () => ok({ from: 'offscreen' as const, at: 2 }) });
    const r = await send('sw', { t: 'PING', relay: 'offscreen' });
    expect(r.ok && r.value).toMatchObject({ from: 'sw', via: { from: 'offscreen' } });
    expect(chromeMock().offscreenOpen).toBe(true);
  });

  it('relays a ping to the side panel', async () => {
    startRouter();
    on('panel', { PING: () => ok({ from: 'panel' as const, at: 3 }) });
    const r = await send('sw', { t: 'PING', relay: 'panel' });
    expect(r.ok && r.value.via?.from).toBe('panel');
  });

  it('reports a relay failure', async () => {
    startRouter();
    const r = await send('sw', { t: 'PING', relay: 'panel' });
    expect(r.ok).toBe(false);
  });

  it('forwards RUN and RESUME to the offscreen document', async () => {
    startRouter();
    const run = vi.fn((_m: unknown) => ok({ runId: 'r9' }));
    on('offscreen', { RUN: run, RESUME: (m) => ok({ runId: m.runId }) });
    const r = await send('sw', { t: 'RUN', recipeId: 'page-watcher', mode: 'background' });
    expect(r).toEqual({ ok: true, value: { runId: 'r9' } });
    expect(run.mock.calls[0]![0]).toMatchObject({ recipeId: 'page-watcher', mode: 'background' });
    expect(await send('sw', { t: 'RESUME', runId: 'r9', decision: 'reject' })).toEqual({ ok: true, value: { runId: 'r9' } });
  });

  it('lets later units add handlers', async () => {
    startRouter({ SCHEDULES_CHANGED: () => ok(undefined) });
    expect((await send('sw', { t: 'SCHEDULES_CHANGED' })).ok).toBe(true);
  });
});

describe('tabs', () => {
  it('opens foreground tabs in the current window', async () => {
    startRouter();
    const r = await send('sw', { t: 'TAB_OPEN', url: 'https://shop.test/', background: false });
    expect(r.ok && r.value.t).toBe('TAB_OPENED');
    const tab = chromeMock().tabsById.get(r.ok ? r.value.tabId : -1)!;
    expect(tab).toMatchObject({ windowId: 1, active: true, url: 'https://shop.test/' });
  });

  it('opens background tabs in one minimized run window and reuses it', async () => {
    initTabs();
    const a = await openTab('https://shop.test/a', true, 'r1');
    const b = await openTab('https://shop.test/b', true, 'r2');
    const m = chromeMock();
    expect(m.windows.create).toHaveBeenCalledOnce();
    expect(m.windows.create.mock.calls[0]![0]).toMatchObject({ state: 'minimized', focused: false });
    const win = await session.get('runWindowId');
    expect(m.tabsById.get(a)!.windowId).toBe(win);
    expect(m.tabsById.get(b)).toMatchObject({ windowId: win, active: false });
    expect(await session.get('runTabs')).toEqual({ r1: [a], r2: [b] });
  });

  it('makes a new run window when the old one is gone', async () => {
    initTabs();
    const a = await openTab('https://shop.test/a', true);
    await closeTab(a);                               // last tab: Chrome closes the window
    expect(await session.get('runWindowId')).toBeUndefined();
    await openTab('https://shop.test/b', true);
    expect(chromeMock().windows.create).toHaveBeenCalledTimes(2);
  });

  it('closes a run’s tabs when the run ends, but not when it pauses', async () => {
    initTabs();
    startRouter();
    const a = await openTab('https://shop.test/a', true, 'r1');
    const b = await openTab('https://shop.test/b', true, 'r2');
    emit('all', { t: 'RUN_RESULT', result: runResult('r2', 'paused') });
    emit('all', { t: 'RUN_RESULT', result: runResult('r1', 'ok') });
    await vi.waitFor(() => expect(chromeMock().tabsById.has(a)).toBe(false));
    expect(chromeMock().tabsById.has(b)).toBe(true);
    expect(await session.get('runTabs')).toEqual({ r2: [b] });
  });

  it('endRun ignores tabs the user already closed', async () => {
    initTabs();
    const a = await openTab('https://shop.test/a', true, 'r1');
    await chrome.tabs.remove(a);
    await expect(endRun('r1')).resolves.toBeUndefined();
  });

  it('TAB_URL reports a closed tab as STEP_FAILED "tab closed"', async () => {
    startRouter();
    const t = await openTab('https://shop.test/x', false);
    expect(await send('sw', { t: 'TAB_URL', tabId: t })).toEqual({ ok: true, value: { url: 'https://shop.test/x' } });
    await send('sw', { t: 'TAB_CLOSE', tabId: t });
    const r = await send('sw', { t: 'TAB_URL', tabId: t });
    expect(!r.ok && r.error).toMatchObject({ code: 'STEP_FAILED', message: expect.stringContaining('tab closed') });
  });

  it('rejects non-http URLs before they reach chrome.tabs', async () => {
    startRouter();
    const r = await chromeMock().runtime.sendMessage({ to: 'sw', msg: { t: 'TAB_OPEN', url: 'javascript:alert(1)', background: false } });
    expect(r).toMatchObject({ ok: false });
    expect(chromeMock().tabs.create).not.toHaveBeenCalled();
  });
});

describe('content calls through the service worker', () => {
  it('injects the content script on first use, then forwards', async () => {
    const m = chromeMock();
    m.injectContent = (tabId) => {
      // What content.js does when injected: register its handler in that tab.
      const before = m.runtime.onMessage.listeners.length;
      onContentCall((call) => ok(`${call.fn} in ${tabId}`));
      m.content.set(tabId, m.runtime.onMessage.listeners.splice(before, 1)[0]!);
    };
    startRouter();
    const t = await openTab('https://shop.test/', false);
    const r = await send('sw', { t: 'CS', tabId: t, call: { fn: 'html' } });
    expect(r).toEqual({ ok: true, value: `html in ${t}` });
    await send('sw', { t: 'CS', tabId: t, call: { fn: 'html' } });
    expect(m.scripting.executeScript).toHaveBeenCalledOnce();
    expect(m.scripting.executeScript.mock.calls[0]![0]).toEqual({ target: { tabId: t }, files: ['content.js'] });
  });

  it('passes content-script errors through', async () => {
    const m = chromeMock();
    const t = await openTab('https://shop.test/', false);
    m.content.set(t, (_msg, _s, respond) => { respond(err(onceError('TARGET_NOT_FOUND', 'no such handle'))); return false; });
    const r = await callContent(t, { fn: 'highlight', handle: 'h_1' });
    expect(!r.ok && r.error.code).toBe('TARGET_NOT_FOUND');
  });

  it('reports a tab without permission as PERMISSION_DENIED', async () => {
    const m = chromeMock();
    const t = await openTab('https://other.test/', false);
    m.scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page.'));
    const r = await callContent(t, { fn: 'html' });
    expect(!r.ok && r.error.code).toBe('PERMISSION_DENIED');
  });

  it('reports a closed tab', async () => {
    const r = await callContent(999, { fn: 'html' });
    expect(!r.ok && r.error).toMatchObject({ code: 'STEP_FAILED', message: expect.stringContaining('tab closed') });
  });

  it('rejects malformed content-script replies', async () => {
    const m = chromeMock();
    const t = await openTab('https://shop.test/', false);
    m.content.set(t, (_msg, _s, respond) => { respond({ hacked: true }); return false; });
    const r = await callContent(t, { fn: 'html' });
    expect(!r.ok && r.error.code).toBe('INTERNAL');
  });
});

describe('notifications', () => {
  it('NOTIFY shows a notification and a click opens its URL', async () => {
    initNotifications();
    startRouter();
    const m = chromeMock();
    expect((await send('sw', { t: 'NOTIFY', title: 'Price dropped', body: 'Now 19.99', url: 'https://shop.test/p/1' })).ok).toBe(true);
    const [id, opts] = m.notifications.create.mock.calls[0]!;
    expect(opts).toMatchObject({ type: 'basic', title: 'Price dropped', message: 'Now 19.99' });
    expect(opts.iconUrl).toMatch(/^data:image\/png;base64,/);
    m.notifications.onClicked.fire(id);
    await vi.waitFor(() => expect(m.tabs.create).toHaveBeenCalledWith({ url: 'https://shop.test/p/1', active: true }));
    expect(m.notifications.clear).toHaveBeenCalledWith(id);
    expect(m.sidePanel.open).not.toHaveBeenCalled();
  });

  it('a click without a URL opens the side panel on My automations, wherever the panel was', async () => {
    initNotifications();
    const id = await notify({ title: 'Approval needed', body: 'Place order?' });
    chromeMock().notifications.onClicked.fire(id);
    await vi.waitFor(() => expect(chromeMock().sidePanel.open).toHaveBeenCalledWith({ windowId: 1 }));
    expect(chromeMock().tabs.create).not.toHaveBeenCalled();
    await vi.waitFor(async () => expect((await session.get('onceRoute'))?.path).toBe('/app/mine'));
  });

  it('falls back to the Once app in a tab when the panel cannot open', async () => {
    initNotifications();
    const m = chromeMock();
    m.sidePanel.open.mockRejectedValueOnce(new Error('requires a user gesture'));
    const id = await notify({ title: 't', body: 'b' });
    m.notifications.onClicked.fire(id);
    await vi.waitFor(() => expect(m.tabs.create).toHaveBeenCalledWith({ url: expect.stringMatching(/once\.html#\/app\/mine$/), active: true }));
  });

  it('never opens a non-http URL', async () => {
    initNotifications();
    const m = chromeMock();
    const id = await notify({ title: 't', body: 'b', url: 'javascript:alert(1)' });
    m.notifications.onClicked.fire(id);
    await vi.waitFor(() => expect(m.sidePanel.open).toHaveBeenCalled());
    expect(m.tabs.create).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'javascript:alert(1)' }));
  });

  it('forgets the URL when the notification is dismissed', async () => {
    initNotifications();
    const id = await notify({ title: 't', body: 'b', url: 'https://a.test/' });
    chromeMock().notifications.onClosed.fire(id, true);
    await vi.waitFor(async () => expect(await chrome.storage.session.get(null)).toEqual({}));
  });
});

describe('toolbar badge', () => {
  it('shows the open inbox count from any context, also with the panel closed', async () => {
    const setBadgeText = vi.fn(async () => undefined);
    (chrome as unknown as { action: unknown }).action = { setBadgeText };
    await chrome.storage.local.set({ inbox: [{ status: 'open' }, { status: 'done' }] });
    initBadge();
    await vi.waitFor(() => expect(setBadgeText).toHaveBeenLastCalledWith({ text: '1' }));
    chromeMock().storage.onChanged.fire({ inbox: { newValue: [] } }, 'local');
    await vi.waitFor(() => expect(setBadgeText).toHaveBeenLastCalledWith({ text: '' }));
    chromeMock().storage.onChanged.fire({ inbox: { newValue: [{ status: 'open' }, { status: 'open' }] } }, 'session');
    expect(setBadgeText).toHaveBeenCalledTimes(2);       // other areas are ignored
  });
});

describe('service worker entry', () => {
  it('opens the side panel from the action, migrates storage and answers pings', async () => {
    vi.resetModules();
    await import('../src/sw/index');
    const m = chromeMock();
    expect(m.sidePanel.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
    m.runtime.onInstalled.fire({ reason: 'install' });
    await vi.waitFor(async () => expect((await chrome.storage.local.get('schemaVersion')).schemaVersion).toBe(1));
    // First run: the starter pack (PLAN §9) is pre-installed, every recipe off.
    await vi.waitFor(async () => expect((await chrome.storage.local.get('starterPackAt')).starterPackAt).toBeTypeOf('number'));
    const { installed } = await chrome.storage.local.get('installed') as { installed: Record<string, { enabled: boolean }> };
    expect(Object.keys(installed)).toEqual(expect.arrayContaining(['page-watcher', 'polite-reply']));
    expect(Object.values(installed).every((i) => !i.enabled)).toBe(true);
    expect((await send('sw', { t: 'PING' })).ok).toBe(true);
  });
});
