// chrome.debugger for the cdp driver (B6, LLD §7.4). The service worker attaches per tab, forwards a short
// allowlist of DevTools commands and detaches when the run ends, the tab closes or the user cancels the banner.
// No Runtime.* or DOM-changing commands: the driver only moves the mouse, types, presses keys and screenshots.
import { err, ok, onceError, type ImageRef, type Json, type Result } from '@once/spec';
import type { Handlers } from '../shared/messages';

export const CDP_VERSION = '1.3';
export const CDP_METHODS = new Set([
  'Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText', 'Page.captureScreenshot',
]);

const attached = new Set<number>();
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const hasDebugger = async (): Promise<boolean> => {
  try { return await chrome.permissions.contains({ permissions: ['debugger'] }); } catch { return false; }
};

export async function attach(tabId: number): Promise<Result<void>> {
  if (attached.has(tabId)) return ok(undefined);
  if (!chrome.debugger || !(await hasDebugger())) {
    return err(onceError('PERMISSION_DENIED', "Chrome's automation mode needs the debugger permission (Library → driver)"));
  }
  try {
    await chrome.debugger.attach({ tabId }, CDP_VERSION);
  } catch (e) {
    // [VERIFY in S6] Another debugger (DevTools) on the tab makes attach fail.
    if (!/already attached/i.test(text(e))) return err(onceError('STEP_FAILED', `could not attach to tab ${tabId}: ${text(e)}`));
  }
  attached.add(tabId);
  return ok(undefined);
}

export async function detach(tabId: number): Promise<void> {
  if (!attached.delete(tabId)) return;
  try { await chrome.debugger.detach({ tabId }); } catch { /* tab gone or already detached */ }
}

export async function command(tabId: number, method: string, params: Json): Promise<Result<unknown>> {
  if (!CDP_METHODS.has(method)) return err(onceError('PERMISSION_DENIED', `CDP command ${method} is not allowed`));
  if (!attached.has(tabId)) return err(onceError('STEP_FAILED', `not attached to tab ${tabId}`));
  try {
    return ok((await chrome.debugger.sendCommand({ tabId }, method, params as object)) ?? null);
  } catch (e) {
    return err(onceError('STEP_FAILED', `${method} failed: ${text(e)}`));
  }
}

/** Page.captureScreenshot for a tab that isn't visible; attaches only for the shot if needed. */
export async function cdpScreenshot(tabId: number): Promise<ImageRef | null> {
  const was = attached.has(tabId);
  if (!(await attach(tabId)).ok) return null;
  try {
    const r = await command(tabId, 'Page.captureScreenshot', { format: 'png' });
    const data = r.ok ? (r.value as { data?: unknown } | null)?.data : undefined;
    return typeof data === 'string' ? { mime: 'image/png', data } : null;
  } finally {
    if (!was) await detach(tabId);
  }
}

export const cdpHandlers: Handlers = {
  CDP_ATTACH: (m) => attach(m.tabId),
  CDP_CMD: (m) => command(m.tabId, m.method, m.params),
  async CDP_DETACH(m) {
    await detach(m.tabId);
    return ok(undefined);
  },
};

export function initCdp(): void {
  chrome.debugger?.onDetach.addListener((source) => { if (source.tabId !== undefined) attached.delete(source.tabId); });
  chrome.tabs.onRemoved.addListener((tabId) => { attached.delete(tabId); });
}

/** Test hook. */
export const attachedTabs = (): number[] => [...attached];
