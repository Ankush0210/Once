// Card C11 done-when: the mocked re-test flips `badge.stale` when the pass rate drops, and the local
// fallback (no GEMINI_API_KEY) only re-validates.
import { describe, expect, it } from 'vitest';
import { err, isAIStep, ok, onceError, RecipeSchema, type TestCase } from '@once/spec';
import type { GeminiClient, GeminiRequest } from '../src/lib/gemini';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isStale, LOCAL_FALLBACK_NOTE, retestUpdate, retestVersion, runnableCases } from '../src/retest';
import { fixture } from './helpers';

/** recipes/polite-reply: its AI step input is `Tone: {{inputs.tone}}\nDraft:\n{{inputs.draft | trim:4000}}`. */
const politeDir = fileURLToPath(new URL('../../../recipes/polite-reply/', import.meta.url));
const polite = () => RecipeSchema.parse(JSON.parse(readFileSync(`${politeDir}recipe.json`, 'utf8')));
const politeStored = (): TestCase[] => readdirSync(`${politeDir}tests`).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(`${politeDir}tests/${f}`, 'utf8')) as TestCase);

const NOW = 1_764_000_000_000;
const recipe = () => fixture('price-stock-alert');

const cases: TestCase[] = [19.99, 24.5, 31, 12.25, 8].map((price, i) => ({
  id: `c${i}`, name: `Case ${i}`, kind: 'data',
  source: { text: `Blue kettle. Now ${price}. In stock.` },
  expected: { 'facts.price': price, 'facts.inStock': true },
}));
const actCase: TestCase = { id: 'act', name: 'Act case', kind: 'act', startUrl: 'http://localhost:5174/demo/shop' };
const htmlCase: TestCase = { id: 'html', name: 'HTML case', kind: 'data', source: { htmlFile: 'page.html' } };

/** Answers with the price in the prompt's text, except for the first `wrong` calls (an invented price). */
function fakeGemini(wrong = 0): GeminiClient & { calls: GeminiRequest[] } {
  const calls: GeminiRequest[] = [];
  return {
    model: 'fake-gemini', calls,
    async generateJson(req) {
      calls.push(req);
      const text = req.prompt.slice(req.prompt.lastIndexOf('Text:'));
      const price = Number(/Now (\d+(?:\.\d+)?)/.exec(text)?.[1]);
      const json = calls.length <= wrong ? { price: 999.99, inStock: true } : { price, inStock: true };
      return ok({ json, raw: JSON.stringify(json), ms: 5 });
    },
  };
}

const listing = (passRate: number) => ({ id: 'price-stock-alert', kind: 'watch', badge: { passRate, n: 5 } });
const version = (extra: Record<string, unknown> = {}) => ({ recipe: recipe(), testCases: [...cases, actCase, htmlCase], ...extra });

describe('isStale', () => {
  it('is more than 20 points under the badge', () => {
    expect(isStale(1, 0.8)).toBe(false);
    expect(isStale(1, 0.79)).toBe(true);
    expect(isStale(0.6, 0.5)).toBe(false);
  });
});

describe('retestVersion', () => {
  it('runs the AI steps on text data cases only, with the step prompt and output schema', async () => {
    const gemini = fakeGemini();
    const r = await retestVersion(RecipeSchema.parse(recipe()), [...cases, actCase, htmlCase], gemini);
    expect(r).toEqual({ ok: true, value: { n: 5, pass: 5, passRate: 1 } });
    expect(gemini.calls).toHaveLength(5);
    expect(gemini.calls[0]?.prompt).toContain('Text:\nBlue kettle. Now 19.99. In stock.');
    expect(gemini.calls[0]?.schema).toMatchObject({ type: 'object', required: ['price', 'inStock'] });
  });

  it('fails a case on the shared verifier (ungrounded price) and on expected values', async () => {
    const r = await retestVersion(RecipeSchema.parse(recipe()), cases, fakeGemini(2));
    expect(r).toEqual({ ok: true, value: { n: 5, pass: 3, passRate: 0.6 } });
    const wrongExpected = cases.map((c) => ({ ...c, expected: { 'facts.price': 1 } }));
    expect(await retestVersion(RecipeSchema.parse(recipe()), wrongExpected, fakeGemini())).toMatchObject({ value: { pass: 0 } });
  });

  it('aborts on a Gemini error', async () => {
    const down: GeminiClient = { model: 'x', generateJson: async () => err(onceError('CLOUD_UNAVAILABLE', 'down')) };
    expect(await retestVersion(RecipeSchema.parse(recipe()), cases, down)).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' } });
  });
});

describe('retestVersion with input templates (regression: polite-reply was never re-tested)', () => {
  const draftCases: TestCase[] = [
    { id: 'p1', name: 'formal', kind: 'data', inputs: { draft: 'Where is the report?? It was due Monday.', tone: 'formal' }, expected: { 'reply.before': 'rude' } },
    { id: 'p2', name: 'default tone', kind: 'data', inputs: { draft: 'Send the invoice now.' }, expected: { 'reply.before': 'rude' } },
  ];
  const politeGemini = (): GeminiClient & { calls: GeminiRequest[] } => {
    const calls: GeminiRequest[] = [];
    return {
      model: 'fake-gemini', calls,
      async generateJson(req) {
        calls.push(req);
        const json = { text: 'Hello, could you please share it when you have a moment? Thank you.', before: 'rude' };
        return ok({ json, raw: JSON.stringify(json), ms: 5 });
      },
    };
  };

  it('renders the step input from the case inputs and the input defaults', async () => {
    const gemini = politeGemini();
    expect(await retestVersion(polite(), draftCases, gemini)).toEqual({ ok: true, value: { n: 2, pass: 2, passRate: 1 } });
    expect(gemini.calls[0]?.prompt).toContain('Text:\nTone: formal\nDraft:\nWhere is the report?? It was due Monday.');
    expect(gemini.calls[1]?.prompt).toContain('Text:\nTone: friendly\nDraft:\nSend the invoice now.');
  });

  it("re-tests every one of polite-reply's stored cases", async () => {
    const stored = politeStored();
    expect(stored.length).toBeGreaterThan(0);
    expect(runnableCases(polite().steps.filter(isAIStep), stored)).toHaveLength(stored.length);
    const update = await retestUpdate({ badge: { passRate: 1, n: stored.length } }, { recipe: polite(), testCases: stored }, politeGemini(), NOW);
    expect(update).toMatchObject({ retest: { source: 'gemini', n: stored.length } });
  });

  it('still skips a case whose step reads a code step output and that has no source text', async () => {
    const noText: TestCase = { id: 'x', name: 'no text', kind: 'data', inputs: { url: 'http://localhost:5174/demo-pages/product' } };
    expect(await retestVersion(RecipeSchema.parse(recipe()), [noText], fakeGemini())).toEqual({ ok: true, value: { n: 0, pass: 0, passRate: 0 } });
  });
});

describe('retestUpdate', () => {
  it('keeps a fresh badge when the pass rate holds', async () => {
    expect(await retestUpdate(listing(1), version(), fakeGemini(), NOW)).toEqual({
      'badge.stale': false,
      retest: { source: 'gemini', model: 'fake-gemini', n: 5, pass: 5, passRate: 1, at: NOW },
    });
  });

  it('flips stale when the pass rate drops more than 20 points under the badge', async () => {
    // 2 of 5 wrong → 0.6 < 1 - 0.2
    expect(await retestUpdate(listing(1), version(), fakeGemini(2), NOW)).toMatchObject({ 'badge.stale': true, retest: { passRate: 0.6 } });
    // 1 of 5 wrong → 0.8, not under 0.8
    expect(await retestUpdate(listing(1), version(), fakeGemini(1), NOW)).toMatchObject({ 'badge.stale': false });
  });

  it('leaves the listing alone without a badge, a version, testable cases, or when Gemini fails', async () => {
    expect(await retestUpdate({ id: 'x' }, version(), fakeGemini(), NOW)).toBeUndefined();
    expect(await retestUpdate(listing(1), undefined, fakeGemini(), NOW)).toBeUndefined();
    expect(await retestUpdate(listing(1), version({ testCases: [actCase] }), fakeGemini(), NOW)).toBeUndefined();
    const down: GeminiClient = { model: 'x', generateJson: async () => err(onceError('TIMEOUT', 'slow')) };
    expect(await retestUpdate(listing(1), version(), down, NOW)).toBeUndefined();
  });

  it('without Gemini only re-validates, labeled local fallback', async () => {
    expect(await retestUpdate(listing(1), version(), undefined, NOW)).toEqual({
      retest: { source: 'local fallback', note: LOCAL_FALLBACK_NOTE, valid: true, at: NOW },
    });
    expect(LOCAL_FALLBACK_NOTE).toBe('local fallback, not re-tested');
    const broken = await retestUpdate(listing(1), version({ recipe: { ...recipe(), steps: [] } }), undefined, NOW);
    expect(broken).toEqual({ retest: { source: 'local fallback', note: LOCAL_FALLBACK_NOTE, valid: false, at: NOW }, 'badge.stale': true });
  });
});
