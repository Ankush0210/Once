// Test world for the hybrid page: demo pages from memory, fake Nano and cloud. Used only by apps/web/test/hybrid-*.
import { DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import { DEFAULT_DEMO_PAGE_STATE, isDemoPageName, render, type DemoPageState } from '../../../demo-apps/server/pages';
import { buildCandidates } from './candidates';
import { catalogItem, type CatalogId, type FieldValues } from './catalog';
import type { SetupDeps } from './configure-price';
import { parseDoc } from './page-doc';
import type { Install } from './storage';

export const PRODUCT_URL = 'http://localhost:5173/demo-pages/product';
export const RESULTS_URL = 'http://localhost:5173/demo-pages/results';

/** Demo pages served from memory (same renderer as the dev server), fake Nano and cloud, recorded notifications. */
export function demoWorld() {
  const state: DemoPageState = { ...DEFAULT_DEMO_PAGE_STATE };
  const device = new FakeAIClient('L1', []);
  const cloud = new FakeAIClient('L2', []);
  const notes: { title: string; body: string }[] = [];
  const consents: string[] = [];
  let allowCloud = true;
  const page = (name: string) => {
    if (!isDemoPageName(name)) throw new Error('404');
    return render(name, state);
  };
  const deps: SetupDeps = {
    device, cloud, builderCloud: cloud, policy: DEFAULT_POLICY,
    fetchPage: async (url) => page(new URL(url).pathname.split('/').pop() ?? ''),
    loadDoc: parseDoc,
    notify: (n) => notes.push(n),
    confirmCloud: async ({ preview }) => { consents.push(preview); return allowCloud; },
  };
  return { state, device, cloud, notes, consents, deps, page, setConsent: (v: boolean) => { allowCloud = v; } };
}

/** The pick reply naming the candidates whose text is `price` and `stock` on this HTML. */
export function picksFor(html: string, price: string, stock?: string) {
  const { outline } = buildCandidates(new DOMParser().parseFromString(html, 'text/html'), PRODUCT_URL);
  const cid = (t?: string) => outline.candidates.find((c) => c.name === t)?.cid ?? 'none';
  return { picks: [{ key: 'price', cid: cid(price) }, { key: 'stock', cid: cid(stock) }] };
}

export function install(catalogId: CatalogId, fields: FieldValues, extra: Partial<Install> = {}): Install {
  return {
    id: `i-${catalogId}`, catalogId, title: catalogItem(catalogId)!.title, fields, allowCloud: false, paused: false,
    createdAt: 0, state: {}, ...extra,
  };
}

/**
 * A working Storage for tests. Node's own global `localStorage` (no --localstorage-file) hides happy-dom's and
 * throws on use, so without this every save is silently dropped and persistence goes untested.
 */
export function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k); },
    setItem: (k, v) => { m.set(k, String(v)); },
  };
}
