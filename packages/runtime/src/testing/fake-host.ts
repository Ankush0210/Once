// FakeHost (TESTING §4): an in-memory HostAdapter that records everything a run asks the host to do.
import type { ImageRef, Json } from '@once/spec';
import type { ConfirmRequest, FetchedPage, HostAdapter, InboxItemInput, PageContent, TabInfo } from '../context';
import { htmlText, htmlTitle } from '../html-text';

export interface FakePage { html: string; status?: number; url?: string }

export interface FakeHostOptions {
  /** Pages by URL for fetchPage; readPage uses `current`. */
  pages?: Record<string, FakePage>;
  current?: FakePage;
  selection?: string;
  /** Answers for confirm dialogs in order; a function decides per request. Default: yes. */
  confirm?: boolean[] | ((req: ConfirmRequest) => boolean);
  tabs?: TabInfo[];
  online?: boolean;
  store?: Record<string, Json>;
  /** What captureTab returns. Default: a 1×1 PNG placeholder. */
  capture?: ImageRef | null;
}

export const PLACEHOLDER_PNG: ImageRef = {
  mime: 'image/png',
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
};

const pageOf = (p: FakePage, url: string): PageContent => ({ text: htmlText(p.html), html: p.html, title: htmlTitle(p.html), url: p.url ?? url });

export class FakeHost implements HostAdapter {
  readonly data = new Map<string, Json>();
  readonly notifications: { title: string; body: string; url?: string }[] = [];
  readonly inboxItems: (InboxItemInput & { id: string })[] = [];
  readonly shown: (string | Json)[] = [];
  readonly confirms: ConfirmRequest[] = [];
  readonly downloads: { name: string; mime: string; data: string }[] = [];
  readonly clipboard: string[] = [];
  readonly closed: number[] = [];
  readonly fetched: string[] = [];
  pages: Record<string, FakePage>;
  current: FakePage;
  selection: string;
  tabs: TabInfo[];
  capture: ImageRef | null;
  isOnline: boolean;
  private answers: FakeHostOptions['confirm'];

  constructor(o: FakeHostOptions = {}) {
    this.pages = o.pages ?? {};
    this.current = o.current ?? { html: '<html><head><title>Blank</title></head><body></body></html>', url: 'https://example.org/' };
    this.selection = o.selection ?? '';
    this.tabs = o.tabs ?? [];
    this.capture = o.capture === undefined ? PLACEHOLDER_PNG : o.capture;
    this.isOnline = o.online ?? true;
    this.answers = o.confirm;
    for (const [k, v] of Object.entries(o.store ?? {})) this.data.set(k, v);
  }

  store = {
    get: async (k: string): Promise<Json | undefined> => structuredClone(this.data.get(k)),
    set: async (k: string, v: Json): Promise<void> => { this.data.set(k, structuredClone(v)); },
  };

  async readPage(selector?: string): Promise<PageContent> {
    const page = pageOf(this.current, this.current.url ?? 'https://example.org/');
    if (!selector) return page;
    const el = new DOMParser().parseFromString(this.current.html, 'text/html').querySelector(selector);
    const html = el?.outerHTML ?? '';
    return { ...page, html, text: htmlText(html) };
  }

  async readSelection(): Promise<{ text: string }> { return { text: this.selection }; }

  async fetchPage(url: string): Promise<FetchedPage> {
    this.fetched.push(url);
    if (!this.isOnline) throw new Error('offline');
    const p = this.pages[url];
    if (!p) return { text: 'Not found', html: '<html><body>Not found</body></html>', title: '', status: 404 };
    const { text, html, title } = pageOf(p, url);
    return { text, html, title, status: p.status ?? 200 };
  }

  async notify(n: { title: string; body: string; url?: string }): Promise<void> { this.notifications.push(n); }

  async inbox(item: InboxItemInput): Promise<string> {
    const id = `inbox_${this.inboxItems.length + 1}`;
    this.inboxItems.push({ ...item, id });
    return id;
  }

  async show(content: string | Json): Promise<void> { this.shown.push(content); }

  async confirm(req: ConfirmRequest): Promise<boolean> {
    this.confirms.push(req);
    const a = this.answers;
    if (typeof a === 'function') return a(req);
    return a?.[this.confirms.length - 1] ?? true;
  }

  async download(file: { name: string; mime: string; data: string }): Promise<void> { this.downloads.push(file); }
  async copy(text: string): Promise<void> { this.clipboard.push(text); }
  async listTabs(_scope: 'current' | 'all'): Promise<TabInfo[]> { return this.tabs.map((t) => ({ ...t })); }

  async closeTabs(ids: number[]): Promise<void> {
    this.closed.push(...ids);
    this.tabs = this.tabs.filter((t) => !ids.includes(t.id));
  }

  async captureTab(): Promise<ImageRef | null> { return this.capture; }
  online(): boolean { return this.isOnline; }
}
