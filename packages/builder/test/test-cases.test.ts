import { describe, expect, it } from 'vitest';
import { EXAMPLE_RECIPE } from '../src/prompts/draft';
import { buildTestsPrompt, TESTS_OUT } from '../src/prompts/tests';
import { readTestCases, testCases } from '../src/test-cases';
import { makeDeps, shopRecipe } from './helpers';

const reply = (cases: unknown[]) => ({ cases: JSON.stringify(cases) });

describe('testCases', () => {
  it('data recipes get source text and expected values; code sets kind and ids', async () => {
    const { deps, cloud } = makeDeps([{ json: reply([
      { name: 'Cheaper', inputs: { url: 'https://shop.example.org/p/1', target: 30 }, source: { text: 'Kettle now 24.99, in stock' }, expected: { 'facts.price': 24.99 } },
      { id: 'mine', kind: 'act', name: 'Odd format', source: { text: 'Price: 1.234,50' }, expected: { 'facts.price': { anyOf: [1234.5] } }, hard: true },
    ]) }]);
    const r = await testCases(deps, EXAMPLE_RECIPE, 2);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.map((c) => [c.id, c.kind, c.name])).toEqual([['t01', 'data', 'Cheaper'], ['t02', 'data', 'Odd format']]);
    expect(cloud.calls[0]!.schema).toBe(TESTS_OUT);
    expect(cloud.calls[0]!.text).toContain('Write 2 cases.');
    expect(cloud.calls[0]!.text).toContain('"source"');
  });

  it('act recipes get inputs, startUrl, layout and asserts', async () => {
    const { deps, cloud } = makeDeps([{ json: reply([
      { name: 'v1', inputs: { items: ['tea'] }, startUrl: 'http://localhost:5174/demo/shop', asserts: [{ textContains: 'Added' }] },
      { name: 'v2', inputs: { items: ['tea'] }, startUrl: 'http://localhost:5174/demo/shop', layout: 'v2', asserts: [{ textContains: 'Added' }] },
    ]) }]);
    const r = await testCases(deps, shopRecipe());
    expect(r.ok && r.value.map((c) => [c.kind, c.layout])).toEqual([['act', undefined], ['act', 'v2']]);
    expect(cloud.calls[0]!.text).toContain('Write 10 cases.');
    expect(cloud.calls[0]!.text).toContain('"startUrl"');
  });

  it('drops unusable cases and keeps at most n', () => {
    const cases = [
      { name: 'unknown input', inputs: { nope: 1 }, source: { text: 'x' } },
      { name: 'no source', expected: {} },
      { name: 'bad shape', source: 'text' },
      'not an object',
      { name: 'ok 1', source: { text: 'a' } },
      { name: 'ok 2', inputs: { url: 'https://shop.example.org' } },
      { name: 'ok 3', source: { text: 'c' } },
    ];
    const r = readTestCases(reply(cases), EXAMPLE_RECIPE, 2);
    expect(r.ok && r.value.map((c) => [c.id, c.name])).toEqual([['t01', 'ok 1'], ['t02', 'ok 2']]);
    expect(readTestCases(reply([{ name: 'no url', inputs: {} }]), shopRecipe(), 5).ok).toBe(false);
  });

  it('fails when nothing usable comes back', async () => {
    const { deps } = makeDeps([{ json: { cases: 'not json' } }]);
    const r = await testCases(deps, EXAMPLE_RECIPE);
    expect(!r.ok && r.error.code).toBe('VERIFY_FAILED');
    expect(readTestCases(reply([]), EXAMPLE_RECIPE, 3).ok).toBe(false);
  });

  it('prompts match the snapshot', () => {
    expect(buildTestsPrompt(EXAMPLE_RECIPE, 10).text).toMatchSnapshot();
    expect(buildTestsPrompt(shopRecipe(), 10).text).toMatchSnapshot();
  });
});
