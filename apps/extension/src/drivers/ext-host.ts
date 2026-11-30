// HostAdapter for the extension (B7, LLD §4.1). Works in the side panel (full chrome.* APIs) and in the
// offscreen document (only chrome.runtime: tab work goes through the service worker, and reading the open
// page, the clipboard and downloads are refused there, since background runs never do them).
import type { ConfirmRequest, HostAdapter, InboxItemInput, TabInfo } from '@once/runtime';
import { htmlText, htmlTitle } from '@once/runtime';
import type { ImageRef, Json } from '@once/spec';
import { addInboxItem } from '../shared/inbox';
import { newReqId, request, send, type Ctx } from '../shared/messages';
import { local } from '../shared/storage';

export const CONFIRM_TIMEOUT_MS = 60_000;

export interface ExtHostOpts {
  recipeId: string;
  /** Which context the run lives in; dialogs from other contexts go to the side panel as messages. */
  context: Ctx;
  /** The side panel's own dialog; elsewhere CONFIRM_REQ goes to the panel (60 s, then no). */
  confirm?: (req: ConfirmRequest) => Promise<boolean>;
  /** Where code.show output goes; default: an `info` inbox item. */
  show?: (content: string | Json) => Promise<void>;
  fetch?: typeof fetch;
  online?: () => boolean;
  /**
   * page_visit runs: the tab that showed the trigger page. code.read_page reads that tab through the service worker
   * (so it also works in the offscreen document), and only while it still shows `url`.
   */
  page?: { tabId: number; url: string };
  /** policy approval_ttl_hours: approval inbox items carry when they expire. */
  approvalTtlHours?: () => number;
  now?: () => number;
}

const needsPanel = (what: string) => new Error(`${what} needs the side panel (this run has no open page)`);
const tabsApi = () => (typeof chrome.tabs?.query === 'function' ? chrome.tabs : undefined);

/** Recipe data lives only under its own `store:` and `snap:` keys (LLD §11.4). */
const STORE_KEY = /^(store|snap):[a-z0-9][a-z0-9-]*:.+$/;
function storeKeyOk(recipeId: string, k: string): k is `store:${string}` | `snap:${string}` {
  return STORE_KEY.test(k) && k.split(':')[1] === recipeId;
}

async function activeTab(): Promise<chrome.tabs.Tab> {
  const tabs = tabsApi();
  if (!tabs) throw needsPanel('Reading the open page');
  const [tab] = await tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id === undefined) throw new Error('there is no open page to read');
  return tab;
}

export function createExtHost(o: ExtHostOpts): HostAdapter {
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const now = o.now ?? Date.now;

  /** The page code.read_page and captureTab work on: the trigger tab, else the active tab. */
  async function pageTab(): Promise<{ id: number; url: string; title?: string }> {
    if (!o.page) {
      const t = await activeTab();
      return { id: t.id!, url: t.url ?? '', ...(t.title ? { title: t.title } : {}) };
    }
    const r = await send('sw', { t: 'TAB_URL', tabId: o.page.tabId });
    if (!r.ok) throw new Error(r.error.message);
    if (r.value.url !== o.page.url) throw new Error('the page changed before it could be read');
    return { id: o.page.tabId, url: r.value.url };
  }

  async function confirmByMessage(req: ConfirmRequest): Promise<boolean> {
    const r = await request(o.context, 'panel', {
      t: 'CONFIRM_REQ', reqId: newReqId(), stepId: req.stepId, summary: req.summary.slice(0, 2000),
      ...(req.preview ? { preview: req.preview.slice(0, 4000) } : {}), ...(req.screenshotId ? { screenshotId: req.screenshotId } : {}),
    }, CONFIRM_TIMEOUT_MS);
    return r.ok && r.value.ok;                       // no answer in time is a no
  }

  return {
    async readPage(selector) {
      const tab = await pageTab();
      const r = await send('sw', { t: 'CS', tabId: tab.id, call: { fn: 'html' } });
      if (!r.ok) throw new Error(r.error.message);
      let html = String(r.value);
      if (selector) {
        const el = new DOMParser().parseFromString(html, 'text/html').querySelector(selector);
        html = el?.outerHTML ?? '';
      }
      return { html, text: htmlText(html), title: tab.title ?? htmlTitle(html), url: tab.url ?? '' };
    },
    async readSelection() {
      const tab = await activeTab();
      const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id! }, func: () => String(getSelection() ?? '') });
      return { text: typeof res?.result === 'string' ? res.result : '' };
    },
    async fetchPage(url) {
      // The fetch step checks the scheme and the recipe's declared hosts before calling this, and checks `url`
      // (where redirects ended) after. A browser fetch can't follow redirects by hand (manual gives an opaque
      // response), so the step drops a page that ended on an undeclared host. No cookies are sent.
      const res = await doFetch(url, { credentials: 'omit', redirect: 'follow' });
      const html = await res.text();
      return { html, text: htmlText(html), title: htmlTitle(html), status: res.status, ...(res.url ? { url: res.url } : {}) };
    },
    store: {
      async get(k) {
        if (!storeKeyOk(o.recipeId, k)) throw new Error(`store key ${k} is outside this recipe`);
        return (await local.get(k)) as Json | undefined;
      },
      async set(k, v) {
        if (!storeKeyOk(o.recipeId, k)) throw new Error(`store key ${k} is outside this recipe`);
        await local.set(k, v as never);
      },
    },
    async notify(n) {
      const r = await send('sw', { t: 'NOTIFY', title: n.title.slice(0, 200), body: n.body.slice(0, 2000), ...(n.url ? { url: n.url } : {}) });
      if (!r.ok) throw new Error(r.error.message);
    },
    async inbox(item: InboxItemInput) {
      // An approval expires after approval_ttl_hours (resume refuses it then); the item says when. The runtime's
      // own expiresAt / screenshotId win.
      const ttl = o.approvalTtlHours?.();
      const expiresAt = item.expiresAt ?? (item.kind === 'approval' && ttl !== undefined && ttl > 0 ? now() + ttl * 3_600_000 : undefined);
      return addInboxItem({
        kind: item.kind, recipeId: item.recipeId, title: item.title.slice(0, 200), body: item.body.slice(0, 2000),
        ...(item.runId ? { runId: item.runId } : {}), ...(item.action !== undefined ? { data: item.action } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}), ...(item.screenshotId ? { screenshotId: item.screenshotId.slice(0, 128) } : {}),
      });
    },
    async show(content) {
      if (o.show) return o.show(content);
      const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
      await addInboxItem({ kind: 'info', recipeId: o.recipeId, title: 'Result', body: text.slice(0, 2000) });
    },
    confirm: (req) => (o.confirm ? o.confirm(req) : confirmByMessage(req)).catch(() => false),
    async download(file) {
      if (typeof document === 'undefined' || !tabsApi()) throw needsPanel('Saving a file');
      const a = document.createElement('a');
      a.href = `data:${file.mime};charset=utf-8,${encodeURIComponent(file.data)}`;
      a.download = file.name;
      a.click();
    },
    async copy(text) {
      if (!tabsApi() || !navigator.clipboard) throw needsPanel('Copying');
      await navigator.clipboard.writeText(text);
    },
    async listTabs(scope) {
      const tabs = tabsApi();
      if (!tabs) throw needsPanel('Listing tabs');
      const all = await tabs.query(scope === 'current' ? { currentWindow: true } : {});
      return all.filter((t) => t.id !== undefined).map((t): TabInfo => ({
        id: t.id!, title: t.title ?? '', url: t.url ?? '', lastAccessed: (t as { lastAccessed?: number }).lastAccessed ?? 0,
      }));
    },
    async closeTabs(ids) {
      for (const tabId of ids) await send('sw', { t: 'TAB_CLOSE', tabId });
    },
    async captureTab(): Promise<ImageRef | null> {
      const tab = await pageTab().catch(() => undefined);
      if (!tab) return null;
      const r = await send('sw', { t: 'TAB_SHOT', tabId: tab.id });
      return r.ok ? r.value : null;
    },
    online: o.online ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine)),
  };
}
