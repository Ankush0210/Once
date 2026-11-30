// A small in-memory stand-in for the chrome.* APIs the extension uses. All extension contexts
// (service worker, offscreen, side panel) share one runtime.onMessage registry here; the envelope's
// `to` field keeps them apart, as it does in Chrome. Content scripts are per-tab handlers.
import { vi } from 'vitest';

export const EXT_ID = 'once-test-extension';
const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

type Fn = (...args: any[]) => any;
export interface MockEvent<F extends Fn> {
  addListener(f: F): void;
  removeListener(f: F): void;
  hasListener(f: F): boolean;
  listeners: F[];
  fire(...args: Parameters<F>): any[];
}

function event<F extends Fn = Fn>(): MockEvent<F> {
  const listeners: F[] = [];
  return {
    listeners,
    addListener: (f) => void listeners.push(f),
    removeListener: (f) => { const i = listeners.indexOf(f); if (i >= 0) listeners.splice(i, 1); },
    hasListener: (f) => listeners.includes(f),
    fire: (...args) => [...listeners].map((f) => f(...args)),
  };
}

// Chrome serializes messages and stored values; so do we, to catch values that would not survive.
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

function storageArea() {
  let data: Record<string, unknown> = {};
  return {
    get data() { return data; },
    get: vi.fn(async (keys?: string | string[] | null) => {
      if (keys == null) return clone(data);
      const out: Record<string, unknown> = {};
      for (const k of typeof keys === 'string' ? [keys] : keys) if (k in data) out[k] = clone(data[k]);
      return out;
    }),
    set: vi.fn(async (items: Record<string, unknown>) => { for (const [k, v] of Object.entries(items)) data[k] = clone(v); }),
    remove: vi.fn(async (keys: string | string[]) => { for (const k of typeof keys === 'string' ? [keys] : keys) delete data[k]; }),
    clear: vi.fn(async () => { data = {}; }),
  };
}

type Listener = (msg: unknown, sender: chrome.runtime.MessageSender, sendResponse: (r: unknown) => void) => unknown;

/** Delivers a message to listeners the way Chrome does: the first sendResponse wins. */
function deliver(listeners: Listener[], msg: unknown, sender: chrome.runtime.MessageSender): Promise<unknown> {
  if (listeners.length === 0) return Promise.reject(new Error(NO_RECEIVER));
  return new Promise((resolve) => {
    let answered = false;
    let open = 0;
    const respond = (r: unknown) => { if (!answered) { answered = true; resolve(clone(r)); } };
    for (const l of [...listeners]) if (l(clone(msg), sender, respond) === true) open++;
    // Nobody kept the channel open and nobody answered: Chrome resolves with undefined.
    if (open === 0 && !answered) resolve(undefined);
  });
}

export interface MockTab { id: number; url: string; windowId: number; active: boolean }
export interface MockWindow { id: number; state: string; focused: boolean }

export function createChromeMock() {
  let nextTabId = 1;
  let nextWindowId = 100;
  const tabs = new Map<number, MockTab>();
  const windows = new Map<number, MockWindow>([[1, { id: 1, state: 'normal', focused: true }]]);
  const content = new Map<number, Listener>();     // tabId → content-script listener
  const notifications = new Map<string, chrome.notifications.NotificationOptions>();
  let offscreenOpen = false;

  const onMessage = event<Listener>();
  const tabsOnRemoved = event();
  const windowsOnRemoved = event();

  const addTab = (url: string, windowId: number, active: boolean): MockTab => {
    const t = { id: nextTabId++, url, windowId, active };
    tabs.set(t.id, t);
    return t;
  };
  const tabOrThrow = (id: number) => {
    const t = tabs.get(id);
    if (!t) throw new Error(`No tab with id: ${id}.`);
    return t;
  };

  const mock = {
    /** Test hook: what executeScript({ files }) does for a tab (register a content handler). */
    injectContent: (_tabId: number, _files: string[]): void => undefined,
    content,
    tabsById: tabs,
    windowsById: windows,
    notificationsById: notifications,
    get offscreenOpen() { return offscreenOpen; },
    /** Simulates runtime.sendMessage from a content script in `tabId`. */
    sendFromTab: (tabId: number, msg: unknown) =>
      deliver(onMessage.listeners, msg, { id: EXT_ID, url: 'https://page.test/', tab: { id: tabId } as chrome.tabs.Tab }),

    runtime: {
      id: EXT_ID,
      getURL: (p: string) => `chrome-extension://${EXT_ID}/${p.replace(/^\//, '')}`,
      onMessage,
      onInstalled: event(),
      onStartup: event(),
      sendMessage: vi.fn((msg: unknown) => deliver(onMessage.listeners, msg, { id: EXT_ID, url: `chrome-extension://${EXT_ID}/x.html` })),
      getContexts: vi.fn(async (_f: { contextTypes?: string[]; documentUrls?: string[] }) =>
        offscreenOpen ? [{ contextType: 'OFFSCREEN_DOCUMENT', documentUrl: `chrome-extension://${EXT_ID}/offscreen.html` }] : []),
    },
    storage: { local: storageArea(), session: storageArea(), onChanged: event() },
    action: { setBadgeText: vi.fn(async (_d: { text: string }) => undefined) },
    tabs: {
      create: vi.fn(async (p: { url: string; windowId?: number; active?: boolean }) => clone(addTab(p.url, p.windowId ?? 1, p.active ?? true))),
      get: vi.fn(async (id: number) => clone(tabOrThrow(id))),
      update: vi.fn(async (id: number, p: { url?: string }) => { const t = tabOrThrow(id); if (p.url) t.url = p.url; return clone(t); }),
      remove: vi.fn(async (ids: number | number[]) => {
        for (const id of typeof ids === 'number' ? [ids] : ids) {
          const t = tabOrThrow(id);
          tabs.delete(id);
          content.delete(id);
          tabsOnRemoved.fire(id, { windowId: t.windowId, isWindowClosing: false });
          // Chrome closes a window with its last tab.
          if (t.windowId !== 1 && ![...tabs.values()].some((x) => x.windowId === t.windowId)) {
            windows.delete(t.windowId);
            windowsOnRemoved.fire(t.windowId);
          }
        }
      }),
      sendMessage: vi.fn(async (tabId: number, msg: unknown) => {
        tabOrThrow(tabId);
        const l = content.get(tabId);
        return deliver(l ? [l] : [], msg, { id: EXT_ID, url: `chrome-extension://${EXT_ID}/sw.js` });
      }),
      onRemoved: tabsOnRemoved,
      onUpdated: event(),
    },
    windows: {
      create: vi.fn(async (p: { url?: string; state?: string; focused?: boolean }) => {
        const w = { id: nextWindowId++, state: p.state ?? 'normal', focused: p.focused ?? true };
        windows.set(w.id, w);
        const t = addTab(p.url ?? 'about:blank', w.id, true);
        return clone({ ...w, tabs: [t] });
      }),
      get: vi.fn(async (id: number) => { const w = windows.get(id); if (!w) throw new Error(`No window with id: ${id}.`); return clone(w); }),
      getLastFocused: vi.fn(async () => clone(windows.get(1))),
      remove: vi.fn(async (id: number) => {
        for (const t of [...tabs.values()]) if (t.windowId === id) { tabs.delete(t.id); content.delete(t.id); }
        windows.delete(id);
        windowsOnRemoved.fire(id);
      }),
      onRemoved: windowsOnRemoved,
    },
    scripting: {
      executeScript: vi.fn(async (p: { target: { tabId: number }; files?: string[] }) => {
        tabOrThrow(p.target.tabId);
        mock.injectContent(p.target.tabId, p.files ?? []);
        return [{ frameId: 0, result: undefined }];
      }),
    },
    notifications: {
      create: vi.fn(async (id: string, opts: chrome.notifications.NotificationOptions) => { notifications.set(id, opts); return id; }),
      clear: vi.fn(async (id: string) => notifications.delete(id)),
      onClicked: event(),
      onClosed: event(),
    },
    offscreen: {
      Reason: { DOM_PARSER: 'DOM_PARSER' },
      createDocument: vi.fn(async (_p: { url: string; reasons: string[]; justification: string }) => {
        if (offscreenOpen) throw new Error('Only a single offscreen document may be created.');
        offscreenOpen = true;
      }),
      closeDocument: vi.fn(async () => { offscreenOpen = false; }),
    },
    sidePanel: {
      setPanelBehavior: vi.fn(async () => undefined),
      open: vi.fn(async (_o: { windowId?: number }) => undefined),
    },
    alarms: { create: vi.fn(), clear: vi.fn(async () => true), getAll: vi.fn(async () => []), onAlarm: event() },
  };
  return mock;
}

export type ChromeMock = ReturnType<typeof createChromeMock>;

export function installChromeMock(): ChromeMock {
  const m = createChromeMock();
  (globalThis as { chrome?: unknown }).chrome = m;
  return m;
}

/** The current mock (installed fresh before each test by test/setup.ts). */
export const chromeMock = (): ChromeMock => (globalThis as unknown as { chrome: ChromeMock }).chrome;
