// Eval bundle (card F4): every recipe folder in recipes/ parses for the eval page, broken files are reported, and
// the dev build's import.meta.glob finds the same files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundledFileCount, imageFromDataUrl, loadBundledRecipes, parseBundle, type RecipeFiles } from '../src/sidepanel/pages/eval/bundle';

const ROOT = join(__dirname, '..', '..', '..');
const RECIPES = join(ROOT, 'recipes');
const recipeIds = readdirSync(RECIPES).filter((d) => !d.startsWith('_') && d !== 'node_modules'
  && statSync(join(RECIPES, d)).isDirectory() && statSync(join(RECIPES, d, 'recipe.json'), { throwIfNoEntry: false }));

function readRecipeFiles(): RecipeFiles {
  const files: RecipeFiles = {};
  for (const id of recipeIds) {
    const add = (rel: string) => {
      const abs = join(RECIPES, id, rel);
      files[`${id}/${rel}`] = /\.png$/.test(rel) ? `data:image/png;base64,${readFileSync(abs).toString('base64')}` : readFileSync(abs, 'utf8');
    };
    add('recipe.json');
    for (const sub of ['tests', 'bindings', 'sources']) {
      let names: string[] = [];
      try { names = readdirSync(join(RECIPES, id, sub)); } catch { /* none */ }
      for (const n of names) if (!n.startsWith('.')) add(`${sub}/${n}`);
    }
  }
  return files;
}

describe('parseBundle on the real recipes', () => {
  const bundle = parseBundle(readRecipeFiles(), { allowLocalhost: true });

  it('loads every recipe folder with no issues', () => {
    expect(bundle.issues).toEqual([]);
    expect(bundle.packages.map((p) => p.id)).toEqual([...recipeIds].sort());
    expect(bundle.packages.length).toBeGreaterThanOrEqual(13);
  });

  it('keeps every test case, sorted, and every case source resolves', () => {
    for (const p of bundle.packages) {
      const n = readdirSync(join(RECIPES, p.id, 'tests')).filter((f) => f.endsWith('.json')).length;
      expect(p.cases, p.id).toHaveLength(n);
      expect(p.cases.map((c) => c.id), p.id).toEqual([...p.cases.map((c) => c.id)].sort());
      for (const tc of p.cases) {
        if (tc.source?.htmlFile) expect(p.text(tc.source.htmlFile), `${p.id}/${tc.id}`).toMatch(/</);
        if (tc.source?.imageFile) expect(p.image(tc.source.imageFile).mime, `${p.id}/${tc.id}`).toBe('image/png');
      }
    }
  });

  it('reads fields rules from bindings/*.json and leaves the fake-tab *.targets.json out', () => {
    const price = bundle.packages.find((p) => p.id === 'price-stock-alert')!;
    expect(Object.keys(price.rules)).toEqual(['product']);
    const portal = bundle.packages.find((p) => p.id === 'portal-statement')!;
    expect(Object.keys(portal.rules)).toEqual(['statement']);
    expect(portal.files).toContain('bindings/portal.targets.json');
  });
});

describe('parseBundle on broken files', () => {
  const good = readFileSync(join(RECIPES, 'polite-reply', 'recipe.json'), 'utf8');

  it('reports a bad recipe, a bad case and a bad rules file, and keeps the rest', () => {
    const b = parseBundle({
      'a/recipe.json': '{ not json',
      'polite-reply/recipe.json': good,
      'polite-reply/tests/t01.json': JSON.stringify({ id: 't01', name: 'ok', kind: 'data' }),
      'polite-reply/tests/t02.json': JSON.stringify({ id: 't02', kind: 'data' }),
      'polite-reply/bindings/x.json': '[]',
      '_harness/recipe.json': good,
      'notes/readme.txt': 'no recipe here',
    }, { allowLocalhost: true });
    expect(b.packages.map((p) => p.id)).toEqual(['polite-reply']);
    expect(b.packages[0]!.cases.map((c) => c.id)).toEqual(['t01']);
    expect(b.issues.map((i) => `${i.recipe}/${i.file}`)).toEqual(['a/recipe.json', 'polite-reply/bindings/x.json', 'polite-reply/tests/t02.json']);
  });

  it('rejects localhost sites when the build does not allow localhost', () => {
    const shop = readFileSync(join(RECIPES, 'shop-reorder', 'recipe.json'), 'utf8');
    const b = parseBundle({ 'shop-reorder/recipe.json': shop }, { allowLocalhost: false });
    expect(b.packages).toEqual([]);
    expect(b.issues[0]).toMatchObject({ recipe: 'shop-reorder', file: 'recipe.json' });
  });

  it('a missing source file is an error that names it', () => {
    const b = parseBundle({ 'polite-reply/recipe.json': good }, { allowLocalhost: true });
    expect(() => b.packages[0]!.text('sources/none.html')).toThrow(/polite-reply: sources\/none.html/);
    expect(() => b.packages[0]!.image('sources/x.gif')).toThrow(/png or .jpg/);
  });

  it('decodes base64 data: URLs into image refs', () => {
    expect(imageFromDataUrl('data:image/png;base64,AAAA')).toEqual({ mime: 'image/png', data: 'AAAA' });
    expect(imageFromDataUrl('data:image/gif;base64,AAAA')).toBeNull();
    expect(imageFromDataUrl('/assets/x.png')).toBeNull();
  });
});

describe('bundled recipe files (import.meta.glob)', () => {
  it('finds the same recipes and cases as the folder', async () => {
    expect(bundledFileCount()).toBeGreaterThan(100);
    const b = await loadBundledRecipes({ allowLocalhost: true });
    expect(b.issues).toEqual([]);
    expect(b.packages.map((p) => p.id)).toEqual([...recipeIds].sort());
    const fromDisk = parseBundle(readRecipeFiles(), { allowLocalhost: true });
    expect(b.packages.map((p) => p.cases.length)).toEqual(fromDisk.packages.map((p) => p.cases.length));
    const receipt = b.packages.find((p) => p.id === 'receipt-to-expense')!;
    const withImage = receipt.cases.find((c) => c.source?.imageFile)!;
    expect(receipt.image(withImage.source!.imageFile!).data.length).toBeGreaterThan(100);
  });
});
