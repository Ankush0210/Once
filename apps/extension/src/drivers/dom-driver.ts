// The dom TabDriver (B5, LLD §4.1): runs in the side panel or the offscreen document and works through the
// service worker (tab APIs) and the tab's content script (DOM work). Content calls that hit a page mid-navigation
// are retried once after the tab finished loading; sw/tabs.ts re-injects content.js when it is missing.
import type { ActAction, ElementHandle, Outline, TabDriver, WaitCond } from '@once/runtime';
import { err, ok, onceError, type Fingerprint, type ImageRef, type Json, type Locator, type OnceError, type Result } from '@once/spec';
import { send, type ActAction as WireAction, type ContentCall, type WaitCond as WireWait } from '../shared/messages';

/** A TabDriver method failed; `error` carries the typed code (the runner turns throws into STEP_FAILED). */
export class DriverError extends Error {
  constructor(readonly error: OnceError) {
    super(`${error.code}: ${error.message}`);
  }
}

const must = <T>(r: Result<T>): T => {
  if (!r.ok) throw new DriverError(r.error);
  return r.value;
};

/** The page went away under a content call (navigation, reload): worth one retry once it has loaded. */
const TRANSIENT = /message (port|channel) closed|receiving end does not exist|frame .*(removed|error page)|back\/forward cache|document .*unloaded|no reply/i;
export const READY_TIMEOUT_MS = 10_000;
const POLL_MS = 100;
const REPLY_SLACK_MS = 2_000;

/** Runtime ActAction uses `type`; the wire uses `kind`. */
export function wireAction(a: ActAction): WireAction {
  const { type, ...rest } = a;
  return { kind: type, ...rest } as WireAction;
}

/** Runtime WaitCond → wire WaitCond, or 'poll' when a locator has no usable css (role + name only). */
export function wireWait(c: WaitCond): WireWait | 'poll' {
  switch (c.state) {
    case 'visible':
    case 'hidden':
      return c.locator.css && c.locator.css !== '*' && c.locator.nth === undefined ? { state: c.state, css: c.locator.css } : 'poll';
    case 'url': return { state: 'url', value: c.pattern };
    case 'text': return { state: 'text', value: c.text };
    case 'stable': return { state: 'stable' };
  }
}

export interface DomDriverOpts {
  /** Background runs pass their run id: the service worker closes the run's tabs when it ends. */
  runId?: string;
}

export interface ExtTabDriver extends TabDriver {
  /** Content call with the one-retry rule (also used by the cdp driver). */
  cs<T>(tabId: number, call: ContentCall, timeoutMs?: number): Promise<Result<T>>;
  ready(tabId: number, timeoutMs?: number): Promise<void>;
  /** Ends the driver's run (cdp: detaches). */
  release(): Promise<void>;
}

export function createDomDriver(o: DomDriverOpts = {}): ExtTabDriver {
  async function ready(tabId: number, timeoutMs = READY_TIMEOUT_MS): Promise<void> {
    const r = await send('sw', { t: 'TAB_READY', tabId, timeoutMs }, { timeoutMs: timeoutMs + REPLY_SLACK_MS });
    // A slow page is still usable; a closed tab is not.
    if (!r.ok && r.error.code !== 'TIMEOUT') throw new DriverError(r.error);
  }

  async function cs<T>(tabId: number, call: ContentCall, timeoutMs?: number): Promise<Result<T>> {
    const opts = timeoutMs === undefined ? {} : { timeoutMs };
    const r = await send('sw', { t: 'CS', tabId, call }, opts);
    if (r.ok || r.error.code !== 'INTERNAL' || !TRANSIENT.test(r.error.message)) return r as Result<T>;
    await ready(tabId);
    return (await send('sw', { t: 'CS', tabId, call }, opts)) as Result<T>;
  }

  async function navigate(tabId: number, url: string): Promise<void> {
    must(await send('sw', { t: 'TAB_NAVIGATE', tabId, url }, { timeoutMs: 30_000 }));
  }

  async function query(tabId: number, loc: Locator): Promise<ElementHandle[]> {
    return must(await cs<ElementHandle[]>(tabId, { fn: 'query', locator: loc }));
  }

  /** visible/hidden for role + name locators: query until it holds or time runs out. */
  async function poll(tabId: number, c: Extract<WaitCond, { locator: Locator }>, timeoutMs: number): Promise<Result<void>> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const n = (await query(tabId, c.locator)).length;
      if (c.state === 'visible' ? n > 0 : n === 0) return ok(undefined);
      if (Date.now() >= end) return err(onceError('TIMEOUT', `waited ${timeoutMs} ms for the element to be ${c.state}`));
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  return {
    driver: 'dom',
    cs,
    ready,
    release: async () => undefined,

    async open(url, { background, reuseTabId }) {
      if (reuseTabId !== undefined) {
        await navigate(reuseTabId, url);
        return { tabId: reuseTabId };
      }
      const opened = must(await send('sw', { t: 'TAB_OPEN', url, background, ...(background && o.runId ? { runId: o.runId } : {}) }));
      await ready(opened.tabId, 20_000);
      return { tabId: opened.tabId };
    },
    navigate,
    async url(tabId) {
      return must(await send('sw', { t: 'TAB_URL', tabId })).url;
    },
    async outline(tabId, kind, opts) {
      return must(await cs<Outline>(tabId, { fn: 'outline', kind, ...(opts?.maxCandidates ? { max: opts.maxCandidates } : {}) }));
    },
    query,
    async fingerprintOf(tabId, cid) {
      return must(await cs<{ handle: ElementHandle; fingerprint: Fingerprint; locator: Locator }>(tabId, { fn: 'fingerprintOf', cid }));
    },
    async act(tabId, h, a) {
      const r = await cs<void>(tabId, { fn: 'act', handle: h.id, action: wireAction(a) });
      return r.ok ? ok(undefined) : r;
    },
    async waitFor(tabId, cond, timeoutMs) {
      if (cond.state === 'stable') await ready(tabId, Math.max(1, timeoutMs)).catch(() => undefined);
      const w = wireWait(cond);
      if (w === 'poll') return poll(tabId, cond as Extract<WaitCond, { locator: Locator }>, timeoutMs);
      const r = await cs<void>(tabId, { fn: 'waitFor', cond: w, timeoutMs }, timeoutMs + REPLY_SLACK_MS);
      return r.ok ? ok(undefined) : r;
    },
    async readText(tabId, h, as) {
      const r = await cs<Json>(tabId, { fn: 'readText', target: 'css' in h ? { css: h.css } : h.id, as });
      if (!r.ok && r.error.code === 'TARGET_NOT_FOUND') return null;     // nothing to read, like the fake driver
      return must(r);
    },
    async closestForm(tabId, h) {
      return must(await cs<ElementHandle | null>(tabId, { fn: 'closestForm', handle: h.id }));
    },
    async highlight(tabId, h, label) {
      // Cosmetic: a page that refuses the overlay never fails a run.
      await cs(tabId, { fn: 'highlight', handle: h ? h.id : null, ...(label ? { label: label.slice(0, 200) } : {}) });
    },
    async screenshot(tabId): Promise<ImageRef | null> {
      const r = await send('sw', { t: 'TAB_SHOT', tabId });
      return r.ok ? r.value : null;
    },
    async html(tabId) {
      return must(await cs<string>(tabId, { fn: 'html' }));
    },
    async close(tabId) {
      must(await send('sw', { t: 'TAB_CLOSE', tabId }));
    },
  };
}
