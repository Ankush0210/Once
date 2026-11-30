// The Once app's stored lists (installs, ledger, pending OKs) are written by the side panel and the offscreen runner
// at once. Each sends only what it changed (diff) and the service worker applies it to the stored list (apply), one
// write at a time, so a panel edit (paused, fields) and a background run (state) on the same install both survive.
import type { Delta } from '../shared/messages';

export type { Delta };
type Row = { id: string } & Record<string, unknown>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const rev = (r: Record<string, unknown>) => (typeof r.configRev === 'number' ? r.configRev : 0);

/** `next` relative to `seen`: new and changed rows (only their changed top-level fields), and removed ids. */
export function diff(seen: Row[], next: Row[]): Delta {
  const before = new Map(seen.map((r) => [r.id, r]));
  const put: Delta['put'] = [];
  for (const n of next) {
    const s = before.get(n.id);
    before.delete(n.id);
    if (!s) { put.push({ id: n.id, whole: n }); continue; }
    if (same(s, n)) continue;
    // A field was removed: a patch can't say so, so the row goes whole.
    if (Object.keys(s).some((k) => !(k in n))) { put.push({ id: n.id, whole: n }); continue; }
    const patch = Object.fromEntries(Object.entries(n).filter(([k, v]) => !same(s[k], v)));
    // A run's new state without a new setup: it holds only for the setup (config revision) the writer saw.
    put.push({ id: n.id, patch, ...('state' in patch && !('configRev' in patch) && { ifRev: rev(s) }) });
  }
  return { put, del: [...before.keys()] };
}

/**
 * `stored` with `d` applied. A patch for a row that is gone (removed elsewhere meanwhile) is dropped, and so is a
 * run's `state` for a setup that changed meanwhile (the stored row has another config revision than `ifRev`).
 */
export function apply(stored: Row[], d: Delta, o: { sortBy?: 'at'; max?: number } = {}): Row[] {
  const rows = new Map(stored.map((r) => [r.id, r]));
  for (const p of d.put) {
    const cur = rows.get(p.id);
    if (p.whole) rows.set(p.id, { ...p.whole, id: p.id });
    else if (cur && p.patch) {
      const { state: _old, ...rest } = p.patch;
      const patch = p.ifRev !== undefined && rev(cur) !== p.ifRev ? rest : p.patch;
      rows.set(p.id, { ...cur, ...patch, id: p.id });
    }
  }
  for (const id of d.del) rows.delete(id);
  let out = [...rows.values()];
  if (o.sortBy) out = out.sort((a, b) => Number(a[o.sortBy!]) - Number(b[o.sortBy!]));
  return o.max === undefined ? out : out.slice(-o.max);
}

/** A stored JSON list, or [] when it is missing or malformed (each row must have a string id). */
export function parseRows(json: string | null | undefined): Row[] {
  try {
    const v: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(v) ? v.filter((r): r is Row => typeof r === 'object' && r !== null && typeof (r as Row).id === 'string') : [];
  } catch {
    return [];
  }
}
