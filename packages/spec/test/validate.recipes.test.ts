import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateRecipe } from '../src/index';

// A4 "Done when": every shipped recipe draft (F2/F3) validates. Demo recipes use localhost URLs.
const root = join(dirname(fileURLToPath(import.meta.url)), '../../../recipes');
const files = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'node_modules')
  .map((d) => join(root, d.name, 'recipe.json'))
  .filter(existsSync);

describe('shipped recipes', () => {
  it('lists recipe drafts (none yet is fine until F2/F3 land)', () => {
    expect(files.length).toBeGreaterThanOrEqual(0);
  });

  it.each(files)('%s validates', (file) => {
    const r = validateRecipe(JSON.parse(readFileSync(file, 'utf8')), { allowLocalhost: true });
    expect(r.ok ? [] : r.error).toEqual([]);
  });
});
