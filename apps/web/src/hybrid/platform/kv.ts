// The store storage.ts reads and writes. The web page keeps localStorage; the extension sets a chrome.storage-backed
// one (apps/extension/src/once/kv.ts) before it renders, so its side panel and background runs share installs.
import type { HybridKV } from './types';

export const browserKV: HybridKV = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage full or blocked: the page still works this session */ } },
  subscribe: () => () => {},
};

let current: HybridKV = browserKV;
export const hybridKV = (): HybridKV => current;
export function setHybridKV(kv: HybridKV): void { current = kv; }
