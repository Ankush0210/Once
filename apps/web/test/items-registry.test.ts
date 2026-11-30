// The real registry: what every registered item must hold to (recipe validity is checked for all of CATALOG in
// hybrid-catalog.test.ts), and the load-order rule from items/index.ts.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG, type BuiltinId } from '../src/hybrid/catalog';
import { ITEMS } from '../src/hybrid/items';

const BUILTIN: BuiltinId[] = ['price-drop', 'results-watch', 'bill-reminder', 'polite-reply'];
const DIR = join(__dirname, '../src/hybrid/items');
const folders = readdirSync(DIR).filter((f) => statSync(join(DIR, f)).isDirectory());

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe('item registry', () => {
  it('lists the built-ins first, then each registered item once', () => {
    expect(CATALOG.map((c) => c.id)).toEqual([...BUILTIN, ...ITEMS.map((m) => m.item.id)]);
    expect(new Set(CATALOG.map((c) => c.id)).size).toBe(CATALOG.length);
  });

  it.each(ITEMS.map((m) => [m.item.id, m] as const))('%s lives in items/<id>/ and has what its kind needs', (id, m) => {
    expect(folders).toContain(id);
    if (m.item.scheduled) expect(m.run).toBeTypeOf('function');
    else expect(m.run).toBeUndefined();
    expect(m.specs.length).toBeGreaterThan(0);
  });

  it('item code never imports catalog.ts or runs.ts at runtime (they import the registry)', () => {
    const bad = sources(DIR).flatMap((p) =>
      [...readFileSync(p, 'utf8').matchAll(/^import\s+(?!type\b)[^;]*from\s+'(?:\.\.\/)+(?:catalog|runs)'/gm)].map((m) => `${p}: ${m[0]}`));
    expect(bad).toEqual([]);
  });
});
