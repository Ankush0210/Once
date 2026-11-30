// Typed access to chrome.storage (LLD §11.4), ring buffers and the schema-version migration hook.
// Read-modify-write is serialized per key within one context; chrome.storage has no transactions,
// so two contexts updating the same key at the same moment can still race.
import type { LocalShape, SessionShape } from './keys';
import type { LedgerEntry } from './messages';

export const LEDGER_MAX = 1000;
export const INBOX_MAX = 200;

function typedArea<S>(area: () => chrome.storage.StorageArea) {
  type K = keyof S & string;
  const chains = new Map<string, Promise<unknown>>();
  const get = async <Key extends K>(k: Key): Promise<S[Key] | undefined> => (await area().get(k))[k] as S[Key] | undefined;
  const set = <Key extends K>(k: Key, v: S[Key]): Promise<void> => area().set({ [k]: v });
  return {
    get,
    set,
    remove: (...ks: K[]): Promise<void> => area().remove(ks),
    /** Read, change and write one key; calls on the same key run one after another. */
    update<Key extends K>(k: Key, fn: (prev: S[Key] | undefined) => S[Key]): Promise<S[Key]> {
      const run = async () => { const v = fn(await get(k)); await set(k, v); return v; };
      const p = (chains.get(k) ?? Promise.resolve()).then(run, run);
      chains.set(k, p.catch(() => undefined));
      return p;
    },
  };
}

export const local = typedArea<LocalShape>(() => chrome.storage.local);
export const session = typedArea<SessionShape>(() => chrome.storage.session);

/** Appends and keeps the newest `max` items. */
export function appendRing<K extends 'ledger' | 'inbox'>(key: K, items: LocalShape[K], max: number): Promise<LocalShape[K]> {
  return local.update(key, (prev) => [...(prev ?? []), ...items].slice(-max) as LocalShape[K]);
}

export const appendLedger = (entries: LedgerEntry[]) => appendRing('ledger', entries, LEDGER_MAX);

// Bump SCHEMA_VERSION and add MIGRATIONS[n] (from n-1 to n) when a stored shape changes.
export const SCHEMA_VERSION = 1;
export type Migration = () => Promise<void>;
export const MIGRATIONS: Record<number, Migration> = {};

/**
 * Brings stored data to `target`. A fresh install is stamped with `target`; data without a version is
 * version 0. Each migration runs once and the version is saved after each, so a failure resumes there.
 */
export async function migrate(migrations: Record<number, Migration> = MIGRATIONS, target = SCHEMA_VERSION): Promise<number> {
  const all = await chrome.storage.local.get(null);
  let v = typeof all.schemaVersion === 'number' ? all.schemaVersion : Object.keys(all).length === 0 ? target : 0;
  if (v > target) console.warn(`[once] stored schema ${v} is newer than ${target}; leaving it`);
  while (v < target) {
    await migrations[v + 1]?.();
    v++;
    await local.set('schemaVersion', v);
  }
  if (all.schemaVersion !== v) await local.set('schemaVersion', v);
  return v;
}
