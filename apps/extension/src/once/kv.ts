// The Once app's storage in the extension (HybridKV, apps/web/src/hybrid/platform/types.ts): a synchronous cache of
// chrome.storage.local, loaded before the app renders. Writes go to the service worker as deltas (HY_PUT), which
// merges them into what is stored (merge.ts), so the side panel and the offscreen runner never overwrite each other.
// The panel hears other contexts' writes through storage.onChanged; the offscreen document (its storage is the
// service-worker shim, with no events) calls refresh() before each run.
import type { HybridKV } from '@hybrid/platform/types';
import { HY_KEYS, send, type HyKey } from '../shared/messages';
import { diff, parseRows } from './merge';

export interface ChromeKV extends HybridKV {
  load(): Promise<ChromeKV>;
  refresh(): Promise<void>;
  /** Settles when every write so far has reached the service worker. */
  flushed(): Promise<void>;
}

const isKey = (k: string): k is HyKey => (HY_KEYS as readonly string[]).includes(k);

export function chromeKV(): ChromeKV {
  const cache = new Map<string, string | null>();
  const listeners = new Set<(k: string) => void>();
  let writes: Promise<void> = Promise.resolve();
  const changed = (k: string) => { for (const f of [...listeners]) f(k); };
  const take = (k: string, v: unknown) => {
    const s = typeof v === 'string' ? v : null;
    if ((cache.get(k) ?? null) === s) return;
    cache.set(k, s);
    changed(k);
  };
  const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local') for (const k of HY_KEYS) if (k in changes) take(k, changes[k]!.newValue);
  };

  const kv: ChromeKV = {
    get: (k) => cache.get(k) ?? null,
    set(k, v) {
      const prev = cache.get(k) ?? null;
      if (prev === v) return;
      cache.set(k, v);
      // Another writer in this context (a background run, an import) changed it: the app reloads from here.
      changed(k);
      if (!isKey(k)) return; // not shared: kept for this session only
      const delta = diff(parseRows(prev), parseRows(v));
      writes = writes
        .then(() => send('sw', { t: 'HY_PUT', key: k, delta }))
        .then((r) => { if (!r.ok) console.warn(`[once] saving ${k} failed: ${r.error.message}`); });
    },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    async load() {
      chrome.storage.onChanged?.addListener(onChanged);
      await kv.refresh();
      return kv;
    },
    async refresh() {
      await writes;
      const got = await chrome.storage.local.get([...HY_KEYS]);
      for (const k of HY_KEYS) take(k, got[k]);
    },
    flushed: () => writes,
  };
  return kv;
}
