import { isPlainObject, type Json } from '@once/spec';
import type { StepHandler } from '../context';
import { storeKey } from './store';
import { done, fail, text } from './util';

/** Stored snapshot text is capped (LLD §11.4 `snap:<recipeId>:<key>`); the hash covers the whole text. */
export const SNAP_TEXT_LIMIT = 20_000;

interface Snap { hash: string; text: string; at: number }

/** FNV-1a 32-bit, hex. A change detector, not a security hash. */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

const linesOf = (s: string): string[] => s.split('\n').map((l) => l.trim()).filter(Boolean);

/** Lines of `a` not in `b`, counting duplicates. Moved lines are neither added nor removed. */
function minus(a: string[], b: string[]): string[] {
  const left = new Map<string, number>();
  for (const l of b) left.set(l, (left.get(l) ?? 0) + 1);
  return a.filter((l) => {
    const n = left.get(l) ?? 0;
    if (n > 0) left.set(l, n - 1);
    return n === 0;
  });
}

const readSnap = (v: Json | undefined): Snap | null =>
  isPlainObject(v) && typeof v.hash === 'string' && typeof v.text === 'string' && typeof v.at === 'number' ? (v as unknown as Snap) : null;

/**
 * code.diff: compares `text` with the snapshot saved under `key` by the previous run, then saves it.
 * The first run has nothing to compare with: changed = true, first = true and every line counts as added,
 * so a watch recipe checks the page once right away.
 */
export const diff: StepHandler = async (p, { ctx }) => {
  const key = text(p, 'key');
  if (!key || key.length > 200) return fail('diff key must be 1..200 chars');
  const now = text(p, 'text');
  const k = storeKey('snap', ctx.recipe.id, key);
  const prev = readSnap(await ctx.host.store.get(k));
  const hash = fnv1a(now);
  const saved = now.slice(0, SNAP_TEXT_LIMIT);
  await ctx.host.store.set(k, { hash, text: saved, at: ctx.now() });
  const lines = linesOf(saved);
  if (!prev) return done({ changed: true, added: lines, removed: [], first: true });
  const before = linesOf(prev.text);
  return done({ changed: prev.hash !== hash, added: minus(lines, before), removed: minus(before, lines), first: false });
};
