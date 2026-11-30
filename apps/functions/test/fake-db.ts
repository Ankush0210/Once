// Just enough of the Admin Firestore API for the rate limiter and ban check: doc get/set and transactions.
import type { Firestore } from 'firebase-admin/firestore';

type Data = Record<string, unknown>;

export function fakeDb(initial: Record<string, Data> = {}) {
  const docs = new Map<string, Data>(Object.entries(initial));
  const snap = (path: string) => ({
    exists: docs.has(path),
    data: () => docs.get(path),
    get: (field: string) => docs.get(path)?.[field],
  });
  const ref = (path: string) => ({ path, id: path.split('/').pop(), get: async () => snap(path) });
  const db = {
    collection: (c: string) => ({ doc: (id: string) => ref(`${c}/${id}`) }),
    runTransaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({ get: async (r: { path: string }) => snap(r.path), set: (r: { path: string }, d: Data) => docs.set(r.path, d) }),
  };
  return { db: db as unknown as Firestore, docs };
}
