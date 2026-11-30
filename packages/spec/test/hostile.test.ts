import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateRecipe } from '../src/index';

// TESTING §6.1: each file is { case, title, expectRule, recipe }.
const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../tests/security/hostile');
const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

describe('hostile recipe corpus', () => {
  it('has at least the 27 TESTING §6.1 cases, each with expectRule', () => {
    expect(files.length).toBeGreaterThanOrEqual(27);
  });

  it.each(files)('%s is rejected by its expected rule only', (file) => {
    const { expectRule, recipe } = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    expect(expectRule).toBeTypeOf('number');
    const r = validateRecipe(recipe);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.map((i) => i.rule)).toContain(expectRule);
    // The rest of each file is valid, so nothing else may fire.
    expect(r.error.filter((i) => i.rule !== expectRule)).toEqual([]);
  });
});
