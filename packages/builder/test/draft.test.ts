import { validateRecipe } from '@once/spec';
import { describe, expect, it } from 'vitest';
import { draft } from '../src/draft';
import type { Plan } from '../src/plan';
import { buildDraftPrompt, EXAMPLE_RECIPE, RECIPE_OUT } from '../src/prompts/draft';
import { MAX_REPAIRS } from '../src/repair';
import { makeDeps, recipeReply, shopRecipe } from './helpers';

const plan: Plan = {
  title: 'Reorder my usual items', summary: 'Adds each item to the cart and stops at checkout.', kind: 'act', trigger: 'manual',
  inputs: [{ key: 'shopUrl', label: 'Shop address', kind: 'url' }, { key: 'items', label: 'Items', kind: 'list' }],
  targets: [{ key: 'placeOrder', description: 'The button that places the order', role: 'button', commit: true }],
  steps: [{ kind: 'act.open', does: 'Open the shop' }, { kind: 'act.sequence', does: 'Add each item' }, { kind: 'act.click', does: 'Place the order', target: 'placeOrder' }],
  permissions: ['act.sites', 'cloud.ai'], questions: [],
};
const input = { description: 'Reorder my usual groceries from the demo shop.' };

// The validator's rule 7 fires: code.copy without confirm.
const invalid = () => ({ ...shopRecipe(), steps: [...shopRecipe().steps, { id: 'copy', kind: 'code.copy', with: { text: 'done' } }] });

describe('draft', () => {
  it('plan → valid draft in one call', async () => {
    const { deps, cloud, quota } = makeDeps([{ json: recipeReply(shopRecipe()) }]);
    const r = await draft(deps, plan, input);
    expect(r).toEqual({ ok: true, value: shopRecipe() });
    expect(cloud.calls).toHaveLength(1);
    expect(cloud.calls[0]!.schema).toBe(RECIPE_OUT);
    expect(cloud.calls[0]!.text).toContain(JSON.stringify(plan));
    expect(await quota.remaining('build')).toBe(49);
  });

  it('invalid draft → repaired with the issues sent back', async () => {
    const { deps, cloud, asked } = makeDeps([
      { json: recipeReply(invalid()), times: 1 },
      { json: recipeReply(shopRecipe()) },
    ]);
    const r = await draft(deps, plan, input);
    expect(r.ok).toBe(true);
    expect(cloud.calls).toHaveLength(2);
    const repair = cloud.calls[1]!.text;
    expect(repair).toContain('It failed these checks:');
    expect(repair).toMatch(/- rule 7 at steps\.5/);
    expect(repair).toContain('"id":"copy"');
    expect(asked).toHaveLength(1);           // one consent for the whole operation
  });

  it('still invalid after two repairs → issues and the last draft come back', async () => {
    const { deps, cloud, quota } = makeDeps([{ json: recipeReply(invalid()) }]);
    const r = await draft(deps, plan, input);
    expect(cloud.calls).toHaveLength(1 + MAX_REPAIRS);
    expect(await quota.remaining('build')).toBe(50 - 1 - MAX_REPAIRS);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('INVALID_RECIPE');
    expect(r.error.issues.map((i) => i.rule)).toContain(7);
    expect(r.error.draft).toEqual(invalid());
  });

  it('a reply that is not recipe JSON is repaired like any other issue', async () => {
    const { deps, cloud } = makeDeps([
      { json: { recipe: '{not json' }, times: 1 },
      { json: { draft: 'wrong field' }, times: 1 },
      { json: recipeReply(shopRecipe()) },
    ]);
    const r = await draft(deps, plan, input);
    expect(r.ok).toBe(true);
    expect(cloud.calls[1]!.text).toContain('recipe is not valid JSON');
    expect(cloud.calls[2]!.text).toContain('reply must be {"recipe"');
  });

  it('a cloud error during repair ends the loop with the issues so far', async () => {
    const { deps } = makeDeps([{ json: recipeReply(invalid()), times: 1 }, { fail: 'timeout' }]);
    const r = await draft(deps, plan, input);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('TIMEOUT');
    expect(r.error.issues.map((i) => i.rule)).toContain(7);
    expect(r.error.draft).toEqual(invalid());
  });

  it('a draft outside localhost rules fails without allowLocalhost', async () => {
    const { deps } = makeDeps([{ json: recipeReply(shopRecipe()) }], { validate: {} });
    const r = await draft(deps, plan, input);
    expect(!r.ok && r.error.issues.some((i) => i.rule === 9)).toBe(true);
  });
});

describe('draft prompt', () => {
  it('the example recipe in the prompt is valid', () => {
    expect(validateRecipe(EXAMPLE_RECIPE).ok).toBe(true);
  });

  it('matches the snapshot', () => {
    expect(buildDraftPrompt({ plan, input }).text).toMatchSnapshot();
  });
});
