// Offscreen documents get only chrome.runtime ("the only extensions API supported by offscreen documents",
// Chrome docs). Background runs still need chrome.storage, so the offscreen document installs a small
// chrome.storage.{local,session} stand-in that forwards get/set/remove to the service worker (STORAGE message).
// shared/storage.ts then works unchanged there. Only extension contexts may send STORAGE (messages.ts).
import { err, ok, onceError } from '@once/spec';
import { send, type Handlers } from '../shared/messages';

type AreaName = 'local' | 'session';
type Areas = () => { local: chrome.storage.StorageArea; session: chrome.storage.StorageArea };

/** Service-worker side, over the given storage (tests pass the real one while the shim is installed). */
export const storageHandlersFor = (areas: Areas): Handlers => ({
  async STORAGE(m) {
    const a = areas()[m.area];
    switch (m.op) {
      case 'get': return ok(await a.get(m.keys ?? null));
      case 'set':
        if (!m.items) return err(onceError('INTERNAL', 'STORAGE set needs items'));
        await a.set(m.items);
        return ok({});
      case 'remove':
        await a.remove(m.keys ?? []);
        return ok({});
    }
  },
});

export const storageHandlers: Handlers = storageHandlersFor(() => chrome.storage);

function proxyArea(name: AreaName) {
  const call = async (op: 'get' | 'set' | 'remove', extra: { keys?: string[] | null; items?: Record<string, unknown> }) => {
    const r = await send('sw', { t: 'STORAGE', area: name, op, ...extra });
    if (!r.ok) throw new Error(`storage ${op} failed: ${r.error.message}`);
    return r.value;
  };
  const keysOf = (k: string | string[] | null | undefined) => (k == null ? null : typeof k === 'string' ? [k] : k);
  return {
    get: (keys?: string | string[] | null) => call('get', { keys: keysOf(keys) }),
    set: async (items: Record<string, unknown>) => { await call('set', { items }); },
    remove: async (keys: string | string[]) => { await call('remove', { keys: keysOf(keys) ?? [] }); },
  };
}

/** Offscreen side: call before anything reads storage. A context that has chrome.storage keeps it. */
export function installStorageShim(): boolean {
  const c = chrome as unknown as { storage?: unknown };
  if (c.storage) return false;
  c.storage = { local: proxyArea('local'), session: proxyArea('session'), onChanged: { addListener() {}, removeListener() {} } };
  return true;
}
