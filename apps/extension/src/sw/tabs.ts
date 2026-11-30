// Tab lifecycle for runs: foreground tabs in the current window, background (unattended) tabs in one
// minimized "run window" (LLD §11.5), content-script calls with on-demand injection, cleanup on run end.
import { err, ok, onceError, type Result } from '@once/spec';
import { asResult, type ContentCall, type ContentWire } from '../shared/messages';
import { session } from '../shared/storage';

export const CONTENT_SCRIPT = 'content.js';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isGone = (e: unknown) => /no tab with id/i.test(text(e));
const tabClosed = (tabId: number) => err(onceError('STEP_FAILED', `tab closed (tab ${tabId})`));

async function runWindow(url: string): Promise<{ tabId: number; windowId: number }> {
  const id = await session.get('runWindowId');
  if (id !== undefined) {
    try {
      await chrome.windows.get(id);
      const tab = await chrome.tabs.create({ windowId: id, url, active: false });
      if (tab.id !== undefined) return { tabId: tab.id, windowId: id };
    } catch {
      // The window was closed; make a new one below.
    }
  }
  const w = await chrome.windows.create({ url, state: 'minimized', focused: false });
  const tabId = w?.tabs?.[0]?.id;
  if (!w?.id || tabId === undefined) throw new Error('could not open the run window');
  await session.set('runWindowId', w.id);
  return { tabId, windowId: w.id };
}

/** Opens a tab; `background` tabs go to the minimized run window. Returns the tab id. */
export async function openTab(url: string, background: boolean, runId?: string): Promise<number> {
  let tabId: number;
  if (background) tabId = (await runWindow(url)).tabId;
  else {
    const tab = await chrome.tabs.create({ url, active: true });
    if (tab.id === undefined) throw new Error('could not open a tab');
    tabId = tab.id;
  }
  if (runId) await session.update('runTabs', (r = {}) => ({ ...r, [runId]: [...(r[runId] ?? []), tabId] }));
  return tabId;
}

export async function closeTab(tabId: number): Promise<void> {
  try { await chrome.tabs.remove(tabId); } catch (e) { if (!isGone(e)) throw e; }
}

export async function tabUrl(tabId: number): Promise<Result<{ url: string }>> {
  try {
    return ok({ url: (await chrome.tabs.get(tabId)).url ?? '' });
  } catch (e) {
    return isGone(e) ? tabClosed(tabId) : err(onceError('INTERNAL', text(e)));
  }
}

/** Closes the tabs opened for a run (called when the run ends; a paused run keeps its tab). */
export async function endRun(runId: string): Promise<void> {
  const ids = (await session.get('runTabs'))?.[runId] ?? [];
  await session.update('runTabs', (r = {}) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== runId)));
  for (const id of ids) await closeTab(id);
}

/** Sends a call to the tab's content script, injecting content.js first if it isn't there. */
export async function callContent(tabId: number, call: ContentCall): Promise<Result<unknown>> {
  const wire: ContentWire = { call };
  try {
    return asResult(await chrome.tabs.sendMessage(tabId, wire));
  } catch (e) {
    if (isGone(e)) return tabClosed(tabId);
    if (!/receiving end does not exist/i.test(text(e))) return err(onceError('INTERNAL', text(e)));
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT] });
  } catch (e) {
    if (isGone(e)) return tabClosed(tabId);
    return err(onceError('PERMISSION_DENIED', `cannot run in tab ${tabId}: ${text(e)}`));
  }
  try {
    return asResult(await chrome.tabs.sendMessage(tabId, wire));
  } catch (e) {
    return isGone(e) ? tabClosed(tabId) : err(onceError('INTERNAL', text(e)));
  }
}

/** Keeps session bookkeeping in step with tabs and windows the user closes. */
export function initTabs(): void {
  chrome.windows.onRemoved.addListener((windowId) => {
    void session.get('runWindowId').then((id) => (id === windowId ? session.remove('runWindowId') : undefined));
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    void session.update('runTabs', (r = {}) =>
      Object.fromEntries(Object.entries(r).map(([k, ids]) => [k, ids.filter((x) => x !== tabId)])));
  });
}
