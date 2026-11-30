import { describe, expect, it } from 'vitest';
import { validateRecipe } from '@once/spec';
import { CATALOG, DEMO_VALIDATE, aiStep, catalogItem, defaultValues, parseFields, servedLocally, validateFields } from '../src/hybrid/catalog';

describe('store catalog', () => {
  it.each(CATALOG.map((c) => [c.id, c] as const))('%s is a valid recipe (demo mode)', (_id, item) => {
    const r = validateRecipe(item.recipe, DEMO_VALIDATE);
    expect(r.ok ? [] : r.error).toEqual([]);
    expect(item.recipe.kind).toBe(item.kind);
  });

  it('has the four built-in automations with the AI steps the runs use', () => {
    expect(CATALOG.slice(0, 4).map((c) => c.id)).toEqual(['price-drop', 'results-watch', 'bill-reminder', 'polite-reply']);
    expect(aiStep(catalogItem('results-watch')!.recipe, 'judge').kind).toBe('ai.decide');
    expect(aiStep(catalogItem('bill-reminder')!.recipe, 'bill').kind).toBe('ai.extract');
    expect(aiStep(catalogItem('polite-reply')!.recipe, 'reply').kind).toBe('ai.rewrite');
  });

  it('validates setup fields with readable messages', () => {
    const price = catalogItem('price-drop')!;
    const defaults = Object.fromEntries(Object.entries(defaultValues(price)).map(([k, v]) => [k, String(v)]));
    expect(validateFields(price, defaults)).toEqual({ target: 'Alert me below is required.' });
    expect(validateFields(price, { ...defaults, target: '20', every: '0', url: 'ftp://x' })).toEqual({
      every: 'Enter 1 or more.', url: 'Enter a full web address starting with http:// or https://.',
    });
    expect(validateFields(price, { ...defaults, target: 'abc' })).toEqual({ target: 'Enter a number.' });
    expect(parseFields(price, { ...defaults, target: '20' })).toMatchObject({ target: 20, every: 2 });
    expect(validateFields(catalogItem('polite-reply')!, { tone: 'rude' })).toEqual({ tone: 'Choose one of: friendly, formal, brief.' });
  });
});

describe('localhost URLs in built recipes', () => {
  it('validate only while the page itself is served from this machine', () => {
    expect(servedLocally('http://localhost:5173')).toBe(true);
    expect(servedLocally('http://127.0.0.1:5000')).toBe(true);
    expect(servedLocally('https://once.example.app')).toBe(false);
    expect(servedLocally('http://localhost.evil.example')).toBe(false);
  });
});
