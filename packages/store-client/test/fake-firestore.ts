// A tiny in-memory stand-in for the firebase/firestore functions reads.ts uses. `deny` plays the rules.
type Data = Record<string, unknown>;
export interface FakeDb {
  docs: Map<string, Data>;
  deny: (path: string) => boolean;
  queries: { path: string; cs: Constraint[] }[];
}
type Constraint =
  | { type: 'where'; field: string; op: string; value: unknown }
  | { type: 'orderBy'; field: string; dir: 'asc' | 'desc' }
  | { type: 'limit'; n: number };
interface Ref { db: FakeDb; path: string; cs?: Constraint[] }

export const ID = '__id__';
export const fakeDb = (docs: Record<string, Data> = {}): FakeDb => ({ docs: new Map(Object.entries(docs)), deny: () => false, queries: [] });
export const ts = (ms: number) => ({ toMillis: () => ms });

const denied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
const lastSeg = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const field = (id: string, d: Data, f: string): unknown => (f === ID ? id : d[f]);
const plain = (v: unknown): unknown => (v && typeof v === 'object' && 'toMillis' in v ? (v as { toMillis(): number }).toMillis() : v);

function matches(id: string, d: Data, c: Constraint): boolean {
  if (c.type !== 'where') return true;
  const v = field(id, d, c.field);
  if (c.op === '==') return v === c.value;
  if (c.op === '>=') return (v as string | number) >= (c.value as string | number);
  if (c.op === 'array-contains-any') return Array.isArray(v) && (c.value as unknown[]).some((x) => v.includes(x));
  throw new Error(`fake: op ${c.op}`);
}

export const firestoreModule = {
  doc: (db: FakeDb, path: string): Ref => ({ db, path }),
  collection: (db: FakeDb, path: string): Ref => ({ db, path }),
  where: (f: string, op: string, value: unknown): Constraint => ({ type: 'where', field: f, op, value }),
  orderBy: (f: string, dir: 'asc' | 'desc' = 'asc'): Constraint => ({ type: 'orderBy', field: f, dir }),
  limit: (n: number): Constraint => ({ type: 'limit', n }),
  documentId: () => ID,
  query: (ref: Ref, ...cs: Constraint[]): Ref => ({ ...ref, cs }),
  getDoc: async ({ db, path }: Ref) => {
    if (db.deny(path)) throw denied();
    const data = db.docs.get(path);
    return { id: lastSeg(path), exists: () => data !== undefined, data: () => data };
  },
  getDocs: async ({ db, path, cs = [] }: Ref) => {
    db.queries.push({ path, cs });
    if (db.deny(path)) throw denied();
    let rows = [...db.docs.entries()]
      .filter(([p]) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
      .map(([p, d]) => ({ id: lastSeg(p), d }))
      .filter(({ id, d }) => cs.every((c) => matches(id, d, c)));
    for (const c of cs) {
      if (c.type !== 'orderBy') continue;
      const sign = c.dir === 'desc' ? -1 : 1;
      rows = rows.sort((a, b) => {
        const x = plain(field(a.id, a.d, c.field)) as number | string;
        const y = plain(field(b.id, b.d, c.field)) as number | string;
        return x < y ? -sign : x > y ? sign : 0;
      });
    }
    const lim = cs.find((c) => c.type === 'limit');
    if (lim) rows = rows.slice(0, lim.n);
    return { docs: rows.map(({ id, d }) => ({ id, data: () => d })) };
  },
};
