// Test world for the run units (B5–B9): the chrome mock plus a small fake browser. Each tab is a happy-dom
// Window showing the demo-app snapshot for its URL, with the real content script (createContent) injected on
// demand. Link clicks and GET form submits navigate the tab (a new page, so the content script is gone and
// must be re-injected), the demo behaviors fill in status messages, and chrome.debugger is faked for the cdp driver.
import { Window } from 'happy-dom';
import { vi } from 'vitest';
import { DEMO_BEHAVIORS, PLACEHOLDER_PNG, snapshotForUrl } from '@once/runtime/testing';
import { createContent, type Content } from '../src/content/dispatch';
import { ContentWireSchema } from '../src/shared/messages';
import { chromeMock, type ChromeMock } from './chrome-mock';

export interface Page { url: string; doc: Document; content?: Content; pointer?: Element }

type Listener = (msg: unknown, sender: chrome.runtime.MessageSender, respond: (r: unknown) => void) => unknown;

export interface BrowserOpts {
  layout?: 'v1' | 'v2';
  /** Extra pages by URL without query (hostile pages, watched pages). */
  pages?: Record<string, string>;
  /** Optional permissions Chrome granted (e.g. 'debugger'). */
  granted?: string[];
}

export interface FakeBrowser {
  m: ChromeMock;
  pages: Map<number, Page>;
  layout: { v: 'v1' | 'v2' };
  /** Every page load, in order. */
  history: { tabId: number; url: string }[];
  /** Real CDP commands the fake debugger received. */
  cdp: { tabId: number; method: string; params: Record<string, unknown> }[];
  injections: number;
  /** What is on top at the pointer (elementFromPoint). Default: the element last scrolled into view. */
  hitTest: (p: Page) => Element | null;
  page(tabId: number): Page;
  /** Settles pending navigations and load events. */
  settle(): Promise<void>;
}

const later = (f: () => void) => setTimeout(f, 0);
const notFound = (url: string) => `<html><head><title>Not found</title></head><body><main><h1>Not found</h1><p>${url}</p></main></body></html>`;

export function fakeBrowser(o: BrowserOpts = {}): FakeBrowser {
  const m = chromeMock();
  const b: FakeBrowser = {
    m, pages: new Map(), layout: { v: o.layout ?? 'v1' }, history: [], cdp: [], injections: 0, hitTest: (p) => p.pointer ?? null,
    page: (id) => { const p = b.pages.get(id); if (!p) throw new Error(`no page in tab ${id}`); return p; },
    settle: async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); },
  };
  const granted = new Set(o.granted ?? []);

  function navigateLater(tabId: number, url: string) {
    later(() => load(tabId, url));
  }

  function load(tabId: number, url: string) {
    const tab = m.tabsById.get(tabId) as (ReturnType<ChromeMock['tabsById']['get']> & { status?: string }) | undefined;
    if (!tab) return;
    m.content.delete(tabId);                          // the old page's content script is gone
    tab.url = url;
    tab.status = 'loading';
    const key = url.split(/[?#]/)[0]!;
    const html = o.pages?.[key] ?? snapshotForUrl(url, b.layout.v)?.html ?? notFound(url);
    const win = new Window({ url });
    const doc = win.document as unknown as Document;
    // happy-dom has no layout; give every element a box so the cdp driver sees it as visible.
    (win.Element.prototype as unknown as { getBoundingClientRect: () => object }).getBoundingClientRect = () =>
      ({ left: 10, top: 10, right: 110, bottom: 30, x: 10, y: 10, width: 100, height: 20 });
    doc.write(html);
    (doc as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => {
      const p = b.pages.get(tabId);
      return p ? b.hitTest(p) : null;
    };
    doc.addEventListener('click', (e) => {
      const el = e.target as Element;
      for (const beh of DEMO_BEHAVIORS) beh({ el, doc, url, action: { type: 'click' } });
      const a = el.closest?.('a[href]');
      if (!a) return;                                 // submit buttons go on to the submit handler below
      e.preventDefault();                             // happy-dom never navigates; we do
      navigateLater(tabId, new URL(a.getAttribute('href')!, url).href);
    }, true);
    doc.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target as HTMLFormElement;
      if ((f.getAttribute('method') ?? 'get').toLowerCase() !== 'get') return;
      const next = new URL(f.getAttribute('action') || url, url);
      next.search = '';
      for (const el of [...f.querySelectorAll('input[name], select[name], textarea[name]')] as HTMLInputElement[]) {
        next.searchParams.set(el.name, el.value);
      }
      navigateLater(tabId, next.href);
    }, true);
    b.pages.set(tabId, { url, doc });
    b.history.push({ tabId, url });
    later(() => {
      tab.status = 'complete';
      m.tabs.onUpdated.fire(tabId, { status: 'complete' }, { ...tab });
    });
  }

  // Injection registers a content listener for the tab, like content.js does.
  m.injectContent = (tabId) => {
    const p = b.pages.get(tabId);
    if (!p) return;
    b.injections++;
    p.content = createContent(p.doc);
    const listener: Listener = (raw, _s, respond) => {
      const w = ContentWireSchema.safeParse(raw);
      if (!w.success) { respond({ ok: false, error: { code: 'INTERNAL', message: 'bad call' } }); return false; }
      if (w.data.call.fn === 'rect') p.pointer = p.content!.handles.get(w.data.call.handle);
      void p.content!.handle(w.data.call).then(respond);
      return true;
    };
    m.content.set(tabId, listener as never);
  };

  const create = m.tabs.create.getMockImplementation()!;
  m.tabs.create.mockImplementation(async (p) => { const t = await create(p); load(t.id, p.url); return t; });
  const update = m.tabs.update.getMockImplementation()!;
  m.tabs.update.mockImplementation(async (id, p) => { const t = await update(id, p); if (p.url) load(id, p.url); return t; });
  const winCreate = m.windows.create.getMockImplementation()!;
  m.windows.create.mockImplementation(async (p) => { const w = await winCreate(p); load(w.tabs[0]!.id, p.url ?? 'about:blank'); return w; });

  const extra = m as unknown as Record<string, unknown>;
  (m.tabs as unknown as Record<string, unknown>).captureVisibleTab = vi.fn(async () => `data:image/png;base64,${PLACEHOLDER_PNG.data}`);
  (m.tabs as unknown as Record<string, unknown>).query = vi.fn(async () => [...m.tabsById.values()].filter((t) => t.active).map((t) => ({ ...t })));
  extra.permissions = { contains: vi.fn(async (p: { permissions?: string[] }) => (p.permissions ?? []).every((x) => granted.has(x))) };
  extra.debugger = fakeDebugger(b);
  (m.runtime as unknown as Record<string, unknown>).getManifest = () => ({ version: '0.1.0' });
  return b;
}

function setValue(el: HTMLInputElement, v: string) {
  el.value = v;
  el.dispatchEvent(new (el.ownerDocument.defaultView as unknown as typeof globalThis).Event('input', { bubbles: true }));
}

function fakeDebugger(b: FakeBrowser) {
  const attached = new Set<number>();
  const onDetach = { listeners: [] as ((s: { tabId?: number }) => void)[], addListener(f: (s: { tabId?: number }) => void) { this.listeners.push(f); } };
  return {
    attached,
    onDetach,
    attach: vi.fn(async ({ tabId }: { tabId: number }) => { if (attached.has(tabId)) throw new Error('Another debugger is already attached'); attached.add(tabId); }),
    detach: vi.fn(async ({ tabId }: { tabId: number }) => { attached.delete(tabId); }),
    sendCommand: vi.fn(async ({ tabId }: { tabId: number }, method: string, params: Record<string, unknown> = {}) => {
      if (!attached.has(tabId)) throw new Error('Debugger is not attached');
      b.cdp.push({ tabId, method, params });
      const p = b.page(tabId);
      const active = p.doc.activeElement as HTMLElement | null;
      switch (method) {
        case 'Input.dispatchMouseEvent':
          // happy-dom has no layout: the element under the pointer is b.hitTest (by default the one last scrolled into view).
          if (params.type === 'mouseReleased') {
            const hit = b.hitTest(p) as HTMLElement | null;
            hit?.focus?.();
            hit?.click();
          }
          return {};
        case 'Input.insertText':
          if (active && 'value' in active) setValue(active as HTMLInputElement, (active as HTMLInputElement).value + String(params.text));
          return {};
        case 'Input.dispatchKeyEvent':
          if (params.type === 'keyDown' && params.key === 'Enter' && active) {
            const form = active.closest('form');
            if (form) form.requestSubmit();
            else active.click();
          }
          return {};
        case 'Page.captureScreenshot':
          return { data: PLACEHOLDER_PNG.data };
        default:
          throw new Error(`unexpected ${method}`);
      }
    }),
  };
}
