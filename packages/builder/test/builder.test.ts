import { describe, expect, it } from 'vitest';
import { createBuilder, EXAMPLE_RECIPE } from '../src/index';
import { loadRecording, makeDeps, recipeReply, shopRecipe } from './helpers';

describe('createBuilder', () => {
  it('wires every operation to the same deps, each with its own consent', async () => {
    const { deps, cloud, asked, quota } = makeDeps([
      { match: 'You plan a Once recipe', json: { title: 'T', summary: '', kind: 'watch', trigger: 'manual', inputs: [], targets: [], steps: [{ kind: 'code.fetch_page', does: 'fetch' }], permissions: [], questions: [] } },
      { match: 'You write a Once recipe', json: recipeReply(EXAMPLE_RECIPE) },
      { match: 'recorded browser session', json: recipeReply(shopRecipe()) },
      { match: 'You write test cases', json: { cases: JSON.stringify([{ name: 'a', source: { text: 'x' } }]) } },
      { match: 'You fix a Once recipe', json: { ops: [{ op: 'replace', path: '/steps/2/instruction', value: '"Read the price."' }], explanation: 'clearer' } },
      { match: 'You review automations', json: { ok: true, reasons: [] } },
    ]);
    const b = createBuilder(deps);
    const input = { description: 'Price alert' };
    const p = await b.plan(input);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect((await b.draft(p.value, input)).ok).toBe(true);
    // Only targets the model kept under their recorded key get a recorded locator.
    const rec = await b.fromRecording(loadRecording());
    expect(rec.ok && rec.value.creatorBindings.map((x) => [x.bindingId, Object.keys(x.locators ?? {})])).toEqual([['shop', ['addToCart', 'cart', 'placeOrder']]]);
    expect((await b.testCases(EXAMPLE_RECIPE, 1)).ok).toBe(true);
    const tc = { id: 't01', name: 'a', kind: 'data' as const };
    expect((await b.fix(EXAMPLE_RECIPE, { case: tc, result: { id: 't01', pass: false, levels: {}, failedChecks: [], ms: 1 } })).ok).toBe(true);
    expect(await b.moderate({ title: 'T', description: 'D', category: 'shopping' }, EXAMPLE_RECIPE)).toEqual({ ok: true, value: { ok: true, reasons: [] } });
    expect(asked.map((a) => a.call)).toEqual(['plan', 'draft', 'recording', 'tests', 'fix', 'moderate']);
    expect(cloud.calls).toHaveLength(6);
    expect(await quota.remaining('build')).toBe(44);
  });
});
