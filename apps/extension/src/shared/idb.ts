// Screenshots in IndexedDB `once/screens` (LLD §11.4), at most 200, least recently used evicted.
// Local only: screenshots never leave the device.
import type { ImageRef } from '@once/spec';

export const SCREENS_MAX = 200;
const DB = 'once';
const STORE = 'screens';

export interface ScreenRecord { id: string; mime: ImageRef['mime']; data: string; usedAt: number }

export interface ScreenBackend {
  put(r: ScreenRecord): Promise<void>;
  get(id: string): Promise<ScreenRecord | undefined>;
  delete(ids: string[]): Promise<void>;
  /** Ids, least recently used first. */
  idsByUse(): Promise<string[]>;
}

export interface ScreenStore {
  put(img: ImageRef): Promise<string>;
  get(id: string): Promise<(ImageRef & { id: string }) | undefined>;
  remove(ids: string[]): Promise<void>;
}

export function createScreenStore(backend: ScreenBackend = idbScreenBackend(), opts: { max?: number; now?: () => number } = {}): ScreenStore {
  const { max = SCREENS_MAX, now = Date.now } = opts;
  return {
    async put(img) {
      const id = img.id ?? `s_${crypto.randomUUID()}`;
      await backend.put({ id, mime: img.mime, data: img.data, usedAt: now() });
      const ids = await backend.idsByUse();
      if (ids.length > max) await backend.delete(ids.slice(0, ids.length - max));
      return id;
    },
    async get(id) {
      const r = await backend.get(id);
      if (!r) return undefined;
      await backend.put({ ...r, usedAt: now() });
      return { id: r.id, mime: r.mime, data: r.data };
    },
    remove: (ids) => backend.delete(ids),
  };
}

export function memoryScreenBackend(): ScreenBackend {
  const m = new Map<string, ScreenRecord>();
  return {
    put: async (r) => void m.set(r.id, { ...r }),
    get: async (id) => m.get(id),
    delete: async (ids) => ids.forEach((id) => m.delete(id)),
    idsByUse: async () => [...m.values()].sort((a, b) => a.usedAt - b.usedAt).map((r) => r.id),
  };
}

const done = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

let opening: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('usedAt', 'usedAt');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { opening = undefined; reject(r.error); };
  });
  return opening;
}

async function store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  return (await db()).transaction(STORE, mode).objectStore(STORE);
}

/** The IndexedDB backend (unit tests use memoryScreenBackend; this one is covered by E2E). */
export function idbScreenBackend(): ScreenBackend {
  return {
    put: async (r) => { await done((await store('readwrite')).put(r)); },
    get: async (id) => done((await store('readonly')).get(id)) as Promise<ScreenRecord | undefined>,
    delete: async (ids) => {
      const s = await store('readwrite');
      await Promise.all(ids.map((id) => done(s.delete(id))));
    },
    idsByUse: async () => done((await store('readonly')).index('usedAt').getAllKeys()) as Promise<string[]>,
  };
}
