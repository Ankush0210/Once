// Test world for the Once app in the extension (src/once, sw/once.ts): the web page's demo world (pages from memory,
// fake Nano and cloud), its storage in memory, and chrome.storage change events like Chrome's.
import { vi } from 'vitest';
import { setupPrice } from '@hybrid/configure-price';
import { browserKV, setHybridKV } from '@hybrid/platform/kv';
import type { HybridKV } from '@hybrid/platform/types';
import type { Install } from '@hybrid/storage';
import { demoWorld, install, memoryStorage, picksFor, PRODUCT_URL } from '@hybrid/testing';
import { chromeMock } from './chrome-mock';

/** chrome.storage.{local,session}.set also fire storage.onChanged, as they do in Chrome. */
export function changeEvents(): void {
  const m = chromeMock();
  for (const name of ['local', 'session'] as const) {
    const area = m.storage[name];
    const write = area.set.getMockImplementation()!;
    area.set.mockImplementation(async (items: Record<string, unknown>) => {
      const before = { ...area.data };
      await write(items);
      const changes = Object.fromEntries(Object.keys(items).map((k) => [k, { oldValue: before[k], newValue: area.data[k] }]));
      m.storage.onChanged.fire(changes, name);
    });
  }
}

/** The Once app's storage (installs, ledger, pending) in memory, with change events for its subscribers. */
export function memoryKV(): HybridKV {
  const ls = memoryStorage();
  vi.stubGlobal('localStorage', ls);
  const subs = new Set<(k: string) => void>();
  const kv: HybridKV = {
    get: (k) => ls.getItem(k),
    set: (k, v) => { ls.setItem(k, v); for (const f of [...subs]) f(k); },
    subscribe: (f) => { subs.add(f); return () => { subs.delete(f); }; },
  };
  setHybridKV(kv);
  return kv;
}

export function resetHybrid(): void {
  setHybridKV(browserKV);
  vi.unstubAllGlobals();
}

/** A price drop alert on the demo product page, set up (by the fake cloud) with a rule that reads $24.99. */
export async function pricedWorld(extra: Partial<Install> = {}) {
  const w = demoWorld();
  w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'In stock') }]);
  const s = await setupPrice(w.deps, { id: 'inst-price', title: 'Price drop alert', url: PRODUCT_URL });
  if (!s.ok) throw new Error(s.error);
  const setupCalls = w.cloud.calls.length;
  const inst: Install = { ...install('price-drop', { url: PRODUCT_URL, target: 30, every: 2 }), id: 'inst-price', state: { binding: s.binding }, ...extra };
  return { w, inst, cloudCallsAfterSetup: () => w.cloud.calls.length - setupCalls };
}

export const flush = () => new Promise((r) => setTimeout(r, 0));
