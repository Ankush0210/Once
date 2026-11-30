import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJson, contentHash, normalizeText, RecipeSchema, sha256Hex, structureHash, type Recipe } from '../src/index';
import priceStockAlert from './fixtures/price-stock-alert.json';
import shopReorder from './fixtures/shop-reorder.json';

const recipe = RecipeSchema.parse(priceStockAlert);
const act = RecipeSchema.parse(shopReorder);

/** Rebuilds an object with its keys in reverse order at every level. */
function reverseKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reverseKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverseKeys(x)]));
  return v;
}

describe('canonicalJson', () => {
  it('sorts keys recursively with no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } })).toBe('{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
  });

  it('excludes top-level version and author only', () => {
    expect(canonicalJson({ id: 'x', version: '1.0.0', author: 'Ada', steps: [{ version: 2 }] })).toBe('{"id":"x","steps":[{"version":2}]}');
  });

  it('drops undefined fields like JSON does', () => {
    expect(canonicalJson({ a: undefined, b: [undefined] })).toBe('{"b":[null]}');
  });

  it('escapes strings like JSON', () => {
    expect(canonicalJson({ 'k"': 'line\n"q"' })).toBe('{"k\\"":"line\\n\\"q\\""}');
  });
});

describe('contentHash', () => {
  it('is sha256 hex', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await contentHash(recipe)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('matches node:crypto (browser WebCrypto and Node produce the same hash)', async () => {
    const expected = createHash('sha256').update(canonicalJson(act), 'utf8').digest('hex');
    expect(await contentHash(act)).toBe(expected);
    const unicode = { ...recipe, title: 'Préço ✓ 日本' };
    expect(await contentHash(unicode)).toBe(createHash('sha256').update(canonicalJson(unicode), 'utf8').digest('hex'));
  });

  it('ignores key order and whitespace', async () => {
    const reordered = reverseKeys(recipe) as Recipe;
    const reparsed = JSON.parse(JSON.stringify(recipe, null, 4)) as Recipe;
    expect(await contentHash(reordered)).toBe(await contentHash(recipe));
    expect(await contentHash(reparsed)).toBe(await contentHash(recipe));
  });

  it('ignores version and author, but not content', async () => {
    const h = await contentHash(recipe);
    expect(await contentHash({ ...recipe, version: '2.0.0', author: 'Someone' })).toBe(h);
    expect(await contentHash({ ...recipe, title: 'Price alert' })).not.toBe(h);
    expect(await contentHash({ ...recipe, steps: [...recipe.steps].reverse() })).not.toBe(h);
  });
});

describe('structureHash', () => {
  const withInstruction = (text: string): Recipe => ({
    ...recipe,
    steps: recipe.steps.map((s) => (s.id === 'facts' && 'instruction' in s ? { ...s, instruction: text } : s)),
  });

  it('normalizes case, punctuation and stop words', () => {
    expect(normalizeText('Extract the current PRICE, as a number!')).toBe('extract current price number');
  });

  it('keeps the hash for the same words in a different case and punctuation', async () => {
    const a = await structureHash(withInstruction('Extract the current price as a number and whether the item is in stock.'));
    expect(await structureHash(withInstruction('EXTRACT THE CURRENT PRICE, AS A NUMBER AND WHETHER THE ITEM IS IN STOCK'))).toBe(a);
    expect(await structureHash(withInstruction('extract  current price  number whether item stock'))).toBe(a);
  });

  it('changes when the words or kinds change', async () => {
    const a = await structureHash(recipe);
    expect(await structureHash(withInstruction('Summarize the review'))).not.toBe(a);
    expect(await structureHash({ ...recipe, steps: recipe.steps.slice(1) })).not.toBe(a);
  });

  it('ignores titles, ids and inputs, and covers target descriptions and sub-steps', async () => {
    const a = await structureHash(act);
    expect(await structureHash({ ...act, title: 'Something else', id: 'other-id' } as Recipe)).toBe(a);
    const targets = { ...act.targets!, search: { ...act.targets!.search!, description: 'THE product search box!' } };
    expect(await structureHash({ ...act, targets })).toBe(a);
    const changed = { ...act.targets!, search: { ...act.targets!.search!, description: 'The newsletter field' } };
    expect(await structureHash({ ...act, targets: changed })).not.toBe(a);
    const steps = act.steps.map((s) => (s.id === 'find' ? { ...s, with: { steps: [{ kind: 'act.click', target: 'cart' }] } } : s));
    expect(await structureHash({ ...act, steps })).not.toBe(a);
  });
});
