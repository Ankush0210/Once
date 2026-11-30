// HostAdapter for the Studio fallback (LLD §15): foreground runs inside the web page, no extension.
// "The page" is a sample the creator pastes; confirms and output go to the page UI. There are no tabs.
import type { ImageRef, Json } from '@once/spec';
import type { ConfirmRequest, HostAdapter, PageContent } from '@once/runtime/context';
import { htmlText, htmlTitle } from '@once/runtime/html-text';

export interface WebHostUI {
  /** Shown as a ConfirmDialog. Never auto-approved. */
  confirm(req: ConfirmRequest): Promise<boolean>;
  show(content: string | Json): void;
  notify(n: { title: string; body: string; url?: string }): void;
}

export interface WebHostOptions {
  recipeId: string;
  ui: WebHostUI;
  page: () => PageContent;
  storage?: Storage;
  fetchFn?: typeof fetch;
  save?: (file: { name: string; mime: string; data: string }) => void;
}

const NEEDS_EXTENSION = 'This needs the Once extension; the web Studio has no access to your tabs.';

function saveInBrowser(file: { name: string; mime: string; data: string }) {
  const url = URL.createObjectURL(new Blob([file.data], { type: file.mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function webHost(o: WebHostOptions): HostAdapter {
  const storage = o.storage ?? localStorage;
  const fetchFn = o.fetchFn ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const key = (k: string) => `once:studio:${o.recipeId}:${k}`;
  let seq = 0;
  return {
    readPage: async () => o.page(),
    readSelection: async () => ({ text: o.page().text }),
    async fetchPage(url) {
      const res = await fetchFn(url, { credentials: 'omit' });
      const html = await res.text();
      // `url` (after redirects) lets the fetch step drop a page that ended on an undeclared host.
      return { html, text: htmlText(html), title: htmlTitle(html), status: res.status, ...(res.url ? { url: res.url } : {}) };
    },
    store: {
      async get(k) {
        const v = storage.getItem(key(k));
        return v === null ? undefined : (JSON.parse(v) as Json);
      },
      async set(k, v) { storage.setItem(key(k), JSON.stringify(v)); },
    },
    notify: async (n) => o.ui.notify(n),
    async inbox(item) {
      o.ui.notify({ title: item.title, body: item.body });
      return `web-${++seq}`;
    },
    show: async (c) => o.ui.show(c),
    confirm: (req) => o.ui.confirm(req),
    download: async (f) => (o.save ?? saveInBrowser)(f),
    copy: (text) => navigator.clipboard.writeText(text),
    listTabs: async () => [],
    async closeTabs() { throw new Error(NEEDS_EXTENSION); },
    captureTab: async (): Promise<ImageRef | null> => null,
    online: () => navigator.onLine,
  };
}
