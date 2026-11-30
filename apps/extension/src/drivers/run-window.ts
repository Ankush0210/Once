// Service-worker side of the run tabs (B5): navigate and wait for the load, wait until a tab is ready, and
// screenshots (captureVisibleTab when the tab is visible, else CDP if the debugger permission is granted, else
// null). Opening tabs and the minimized run window live in sw/tabs.ts.
import { err, ok, onceError, type ImageRef, type Result } from '@once/spec';
import type { Handlers } from '../shared/messages';
import { cdpScreenshot, hasDebugger } from '../sw/cdp';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isGone = (e: unknown) => /no tab with id/i.test(text(e));
const tabClosed = (tabId: number) => err(onceError('STEP_FAILED', `tab closed (tab ${tabId})`));
export const LOAD_TIMEOUT_MS = 20_000;

/**
 * Resolves once the tab reports status 'complete'. With `navigating`, the current status is not trusted (it
 * may still be the old page's) and only a later 'complete' counts.
 */
export function waitForLoad(tabId: number, timeoutMs: number, navigating = false): Promise<Result<void>> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: Result<void>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      resolve(r);
    };
    const onUpdated = (id: number, info: { status?: string }) => { if (id === tabId && info.status === 'complete') finish(ok(undefined)); };
    const onRemoved = (id: number) => { if (id === tabId) finish(tabClosed(tabId)); };
    const timer = setTimeout(() => finish(err(onceError('TIMEOUT', `tab ${tabId} did not finish loading in ${timeoutMs} ms`))), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    if (navigating) return;
    chrome.tabs.get(tabId).then(
      (t) => { if (t.status === undefined || t.status === 'complete') finish(ok(undefined)); },
      (e: unknown) => finish(isGone(e) ? tabClosed(tabId) : err(onceError('INTERNAL', text(e)))),
    );
  });
}

export async function navigateTab(tabId: number, url: string, timeoutMs = LOAD_TIMEOUT_MS): Promise<Result<void>> {
  const loaded = waitForLoad(tabId, timeoutMs, true);
  try {
    await chrome.tabs.update(tabId, { url });
  } catch (e) {
    void loaded;
    return isGone(e) ? tabClosed(tabId) : err(onceError('STEP_FAILED', `could not open ${url}: ${text(e)}`));
  }
  const r = await loaded;
  // A slow page is still usable; the act step's own waits decide.
  return r.ok || r.error.code === 'TIMEOUT' ? ok(undefined) : r;
}

const fromDataUrl = (u: string): ImageRef | null => {
  const m = /^data:(image\/(?:png|jpeg));base64,(.*)$/.exec(u);
  return m ? { mime: m[1] as ImageRef['mime'], data: m[2]! } : null;
};

export async function screenshotTab(tabId: number): Promise<ImageRef | null> {
  let tab: chrome.tabs.Tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return null; }
  try {
    const win = await chrome.windows.get(tab.windowId);
    if (tab.active && win.state !== 'minimized') {
      // [VERIFY in S6] needs activeTab or a host permission for the page.
      return fromDataUrl(await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }));
    }
  } catch {
    // Not capturable this way; try CDP below.
  }
  return (await hasDebugger()) ? cdpScreenshot(tabId) : null;
}

export const runWindowHandlers: Handlers = {
  TAB_NAVIGATE: (m) => navigateTab(m.tabId, m.url),
  TAB_READY: (m) => waitForLoad(m.tabId, m.timeoutMs),
  TAB_SHOT: async (m) => ok(await screenshotTab(m.tabId)),
  PERM_HAS: async (m) => {
    try { return ok(await chrome.permissions.contains({ permissions: m.permissions })); } catch { return ok(false); }
  },
};
