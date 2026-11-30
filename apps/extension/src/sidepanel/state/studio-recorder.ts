// Studio recorder session (card D7, LLD §11.8): opens a tab (or uses the current one), turns the content recorder
// on through the service worker (REC_START; the page shows "Recording, don't enter passwords" with a Stop
// button), collects REC_EVENT messages from that tab, and stops with REC_STOP. Framework-free; Build.tsx renders it.
import { PAGE_CONTEXT_CHARS, type PageContext } from '@once/builder';
import type { Outline } from '@once/runtime';
import { err, ok, RecordingSchema, type RecordedEvent, type Recording, type Result } from '@once/spec';
import { on, send } from '../../shared/messages';

export type RecorderStatus = 'idle' | 'starting' | 'recording' | 'stopped';

export interface RecorderView {
  status: RecorderStatus;
  tabId?: number;
  /** The page the recording started on. */
  startUrl?: string;
  events: RecordedEvent[];
  error?: string;
}

/** Host permission for the start page's origin, asked from the click that starts recording (Chrome needs a gesture). */
export async function askSitePermission(url: string): Promise<boolean> {
  if (typeof chrome.permissions?.request !== 'function') return true;     // test builds and the chrome mock
  let origin: string;
  try { origin = `${new URL(url).origin}/*`; } catch { return false; }
  try { return await chrome.permissions.request({ origins: [origin] }); } catch { return false; }
}

/** The recording schema's limit. */
export const MAX_EVENTS = 500;
const TAB_READY_MS = 20_000;

/** The active tab in the window the side panel belongs to. */
async function currentTab(): Promise<{ id: number; url?: string } | undefined> {
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return t?.id === undefined ? undefined : { id: t.id, ...(t.url ? { url: t.url } : {}) };
}

/**
 * "Use this page as an example": the current tab's field outline and text (≤ 3,000 chars) for the plan prompt.
 * Nothing is sent here; the builder shows it in its consent dialog first.
 */
export async function readCurrentPage(): Promise<Result<PageContext, string>> {
  const tab = await currentTab().catch(() => undefined);
  if (!tab) return err('There is no open page to use as an example.');
  const o = await send('sw', { t: 'CS', tabId: tab.id, call: { fn: 'outline', kind: 'fields', max: 80 } });
  if (!o.ok) return err(`Could not read the open page: ${o.error.message}`);
  const outline = o.value as Outline;
  const t = await send('sw', { t: 'CS', tabId: tab.id, call: { fn: 'readText', target: { css: 'body' }, as: 'text' } });
  const text = t.ok && typeof t.value === 'string' ? t.value.replace(/\s+/g, ' ').trim().slice(0, PAGE_CONTEXT_CHARS) : undefined;
  return ok({
    url: outline.url, title: outline.title,
    candidates: outline.candidates.map((c) => ({ cid: c.cid, role: c.role, name: c.name, region: c.region, near: c.near })),
    ...(text ? { text } : {}),
  });
}

export class StudioRecorder {
  private view: RecorderView = { status: 'idle', events: [] };
  private readonly subs = new Set<() => void>();
  private off?: () => void;

  constructor(initial?: Recording) {
    if (initial) this.view = { status: 'stopped', startUrl: initial.url, events: initial.events };
  }

  get = (): RecorderView => this.view;
  subscribe = (fn: () => void): (() => void) => { this.subs.add(fn); return () => { this.subs.delete(fn); }; };
  private set(p: Partial<RecorderView>) { this.view = { ...this.view, ...p }; this.subs.forEach((f) => f()); }

  /** Starts recording in a new tab at `url`, or in the current tab when no url is given. */
  async start(url?: string): Promise<boolean> {
    if (this.view.status === 'starting' || this.view.status === 'recording') return false;
    this.set({ status: 'starting', error: undefined, events: [], tabId: undefined, startUrl: url });
    let tabId: number;
    let startUrl = url;
    if (url) {
      const opened = await send('sw', { t: 'TAB_OPEN', url, background: false });
      if (!opened.ok) return this.fail(`Could not open ${url}: ${opened.error.message}`);
      tabId = opened.value.tabId;
      const ready = await send('sw', { t: 'TAB_READY', tabId, timeoutMs: TAB_READY_MS }, { timeoutMs: TAB_READY_MS + 1000 });
      if (!ready.ok) return this.fail(`The page did not finish loading: ${ready.error.message}`);
    } else {
      const tab = await currentTab().catch(() => undefined);
      if (!tab) return this.fail('There is no open page to record. Enter a start page instead.');
      tabId = tab.id;
      startUrl = tab.url;
    }
    // Listen before the recorder starts, so the first click is never missed.
    this.off?.();
    this.off = on('panel', {
      REC_EVENT: (m, sender) => {
        // Content scripts send from their tab; navigations come from the service worker (no tab).
        if (sender.tab?.id !== undefined && sender.tab.id !== tabId) return { ok: true, value: undefined };
        if ((this.view.status === 'recording' || this.view.status === 'starting') && this.view.events.length < MAX_EVENTS) {
          this.set({ events: [...this.view.events, m.event], ...(this.view.startUrl ? {} : { startUrl: m.event.url }) });
        }
        return { ok: true, value: undefined };
      },
      // Stop pressed on the page's banner: stop here too (REC_STOP also ends the re-arming after navigation).
      REC_STOPPED: (_m, sender) => {
        if (sender.tab?.id === tabId) void this.stop();
        return { ok: true, value: undefined };
      },
    });
    const r = await send('sw', { t: 'REC_START', tabId });
    if (!r.ok) {
      this.off();
      this.off = undefined;
      return this.fail(`Recording could not start on this page: ${r.error.message}`);
    }
    this.set({ status: 'recording', tabId, ...(startUrl ? { startUrl } : {}) });
    return true;
  }

  async stop(): Promise<void> {
    const { tabId, status } = this.view;
    if (status !== 'recording' && status !== 'starting') return;
    this.off?.();
    this.off = undefined;
    if (tabId !== undefined) await send('sw', { t: 'REC_STOP', tabId });
    this.set({ status: 'stopped' });
  }

  clear(): void {
    if (this.view.status === 'recording') return;
    this.set({ status: 'idle', events: [], startUrl: undefined, tabId: undefined, error: undefined });
  }

  /** The recording for the builder, or null when nothing usable was recorded. */
  recording(): Recording | null {
    const url = this.view.startUrl ?? this.view.events[0]?.url;
    if (!url || !this.view.events.length) return null;
    const r = RecordingSchema.safeParse({ url, events: this.view.events });
    return r.success ? r.data : null;
  }

  /** Stops listening (the page unmounts). A running recording is stopped in the tab too. */
  dispose(): void {
    if (this.view.status === 'recording') void this.stop();
    this.off?.();
    this.off = undefined;
  }

  private fail(error: string): false {
    this.set({ status: 'idle', error });
    return false;
  }
}

/** One line per recorded event, for the preview list. Masked values are never shown (there are none to show). */
export function describeEvent(e: RecordedEvent): string {
  const what = e.fingerprint ? `${e.fingerprint.role} "${e.fingerprint.name || e.fingerprint.text}"` : '';
  switch (e.kind) {
    case 'navigate': return `went to ${e.url}`;
    case 'type': return e.masked ? `typed in ${what} (hidden: sensitive field)` : `typed "${e.value ?? ''}" in ${what}`;
    case 'select': return `chose "${e.value ?? ''}" in ${what}`;
    case 'check': return `${e.value === 'false' ? 'unchecked' : 'checked'} ${what}`;
    case 'press': return `pressed ${e.value ?? 'a key'}${what ? ` in ${what}` : ''}`;
    case 'submit': return `submitted ${what || 'a form'}`;
    default: return `clicked ${what || 'the page'}`;
  }
}
