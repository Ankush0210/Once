import type { CaseResult, Json, TestCase } from '@once/spec';
import { describe, expect, it } from 'vitest';
import { fix, readPatch } from '../src/fix';
import { applyFix, applyPatch, patchIssues, PATCH_RULE, type RecipePatch } from '../src/patch';
import { buildFixPrompt, FIX_OUT } from '../src/prompts/fix';
import { ALLOW_LOCALHOST, makeDeps, shopRecipe } from './helpers';

const testCase: TestCase = { id: 't01', name: 'Two items on v2', kind: 'act', inputs: { shopUrl: 'http://localhost:5174/demo/shop', items: ['oat milk', 'tea'] }, startUrl: 'http://localhost:5174/demo/shop', layout: 'v2', asserts: [{ textContains: 'Added' }] };
const result: CaseResult = { id: 't01', pass: false, levels: { find: 'L1' }, failedChecks: ['assert'], ms: 900, error: { code: 'ASSERT_FAILED', message: 'text "added" not found', stepId: 'find' } };

const betterAssert: RecipePatch = {
  ops: [{ op: 'replace', path: '/steps/1/with/steps/3/with/textContains', value: 'Added to' }],
  explanation: 'The v2 layout says "Added to basket", so check for "Added to".',
};

describe('applyPatch', () => {
  const doc: Json = { a: { 'x/y': 1, 'm~n': 2 }, list: [1, 2, 3] };

  it('adds, replaces and removes in objects and arrays without touching the input', () => {
    const r = applyPatch(doc, [
      { op: 'add', path: '/a/new', value: true },
      { op: 'replace', path: '/a/x~1y', value: 10 },
      { op: 'remove', path: '/a/m~0n' },
      { op: 'add', path: '/list/1', value: 9 },
      { op: 'add', path: '/list/-', value: 4 },
      { op: 'remove', path: '/list/0' },
      { op: 'replace', path: '/list/0', value: 8 },
    ]);
    expect(r).toEqual({ ok: true, value: { a: { 'x/y': 10, new: true }, list: [8, 2, 3, 4] } });
    expect(doc).toEqual({ a: { 'x/y': 1, 'm~n': 2 }, list: [1, 2, 3] });
  });

  it.each([
    ['missing parent', { op: 'add', path: '/nope/x', value: 1 }],
    ['replace missing key', { op: 'replace', path: '/a/zz', value: 1 }],
    ['remove missing key', { op: 'remove', path: '/a/zz' }],
    ['index out of range', { op: 'replace', path: '/list/3', value: 1 }],
    ['non-numeric index', { op: 'add', path: '/list/x', value: 1 }],
    ['leading zero index', { op: 'remove', path: '/list/01' }],
    ['scalar parent', { op: 'add', path: '/a/x~1y/z', value: 1 }],
    ['whole document', { op: 'replace', path: '', value: 1 }],
  ] as const)('fails on %s', (_name, op) => {
    expect(applyPatch(doc, [op]).ok).toBe(false);
  });
});

describe('patchIssues (path limits)', () => {
  it.each([
    ['/permissions/0', 'replace'],
    ['/sites/0', 'replace'],
    ['/trigger', 'replace'],
    ['/inputs/0/default', 'replace'],
    ['/cloud', 'add'],
    ['/steps', 'replace'],
    ['steps/0', 'remove'],
    ['/targets/__proto__/x', 'add'],
  ] as const)('rejects %s', (path, op) => {
    const issues = patchIssues([{ op, path, value: 'x' }]);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.rule === PATCH_RULE)).toBe(true);
  });

  it('rejects other ops, missing values, empty and oversized patches', () => {
    expect(patchIssues([{ op: 'move' as 'add', path: '/steps/0', value: 1 }])).toHaveLength(1);
    expect(patchIssues([{ op: 'add', path: '/steps/0' }])).toHaveLength(1);
    expect(patchIssues([])).toHaveLength(1);
    expect(patchIssues(Array.from({ length: 21 }, () => ({ op: 'remove' as const, path: '/steps/0' })))).toHaveLength(1);
  });

  it('accepts steps, targets, examples and instructions', () => {
    expect(patchIssues([
      { op: 'replace', path: '/steps/2/instruction', value: 'x' },
      { op: 'add', path: '/steps/2/examples/0', value: { input: 'a', output: 1 } },
      { op: 'replace', path: '/targets/search/description', value: 'The search field' },
      { op: 'remove', path: '/steps/3' },
    ])).toEqual([]);
  });
});

describe('applyFix', () => {
  it('an applied patch gives a valid recipe', () => {
    const r = applyFix(shopRecipe(), betterAssert, ALLOW_LOCALHOST);
    expect(r.ok).toBe(true);
    if (r.ok) expect(JSON.stringify(r.value.steps[1])).toContain('"textContains":"Added to"');
  });

  it('a patch outside the allowed paths is rejected before applying', () => {
    const r = applyFix(shopRecipe(), { ops: [{ op: 'add', path: '/permissions/-', value: 'net.fetch' }], explanation: '' }, ALLOW_LOCALHOST);
    expect(r).toMatchObject({ ok: false, error: [{ rule: PATCH_RULE, path: '/permissions/-' }] });
  });

  it('a patch that breaks the recipe returns the validator issues', () => {
    const r = applyFix(shopRecipe(), { ops: [{ op: 'replace', path: '/steps/2/target', value: 'missing' }], explanation: '' }, ALLOW_LOCALHOST);
    expect(!r.ok && r.error.map((i) => i.rule)).toContain(11);
  });

  it('a patch may not remove a commit mark', () => {
    const r = applyFix(shopRecipe(), { ops: [{ op: 'remove', path: '/targets/placeOrder/commit' }], explanation: '' }, ALLOW_LOCALHOST);
    expect(r).toMatchObject({ ok: false, error: [{ rule: PATCH_RULE, path: 'targets.placeOrder.commit' }, { rule: PATCH_RULE, path: 'steps.4' }] });
  });

  it('a patch may not point a commit step at a harmless target', () => {
    const r = applyFix(shopRecipe(), { ops: [{ op: 'replace', path: '/steps/4/target', value: 'cart' }], explanation: '' }, ALLOW_LOCALHOST);
    expect(r).toMatchObject({ ok: false, error: [{ rule: PATCH_RULE, path: 'steps.4' }] });
  });
});

describe('readPatch', () => {
  it('parses value JSON text', () => {
    expect(readPatch({ ops: [{ op: 'add', path: '/steps/0/x', value: '{"a":1}' }, { op: 'remove', path: '/steps/1', value: '' }], explanation: 'e' }))
      .toEqual({ ok: true, value: { ops: [{ op: 'add', path: '/steps/0/x', value: { a: 1 } }, { op: 'remove', path: '/steps/1' }], explanation: 'e' } });
  });

  it.each([
    [{ ops: 'x', explanation: '' }],
    [{ ops: [{ path: '/steps/0' }], explanation: '' }],
    [{ ops: [{ op: 'add', path: '/steps/0', value: '{bad' }], explanation: '' }],
    [{ ops: [{ op: 'add', path: '/steps/0', value: 3 }], explanation: '' }],
  ])('rejects %j', (reply) => {
    expect(readPatch(reply).ok).toBe(false);
  });
});

describe('fix', () => {
  const wire = (p: RecipePatch) => ({ ops: p.ops.map((o) => ({ ...o, value: o.value === undefined ? '' : JSON.stringify(o.value) })), explanation: p.explanation });
  const failing = { case: testCase, result };

  it('returns a checked patch without applying it', async () => {
    const { deps, cloud } = makeDeps([{ json: wire(betterAssert) }]);
    const recipe = shopRecipe();
    const r = await fix(deps, recipe, failing);
    expect(r).toEqual({ ok: true, value: betterAssert });
    expect(recipe).toEqual(shopRecipe());
    expect(cloud.calls[0]!.schema).toBe(FIX_OUT);
  });

  it('a patch outside the allowed paths goes back for repair', async () => {
    const bad = { ops: [{ op: 'replace', path: '/permissions/0', value: '"act.unattended"' }], explanation: 'x' };
    const { deps, cloud } = makeDeps([{ json: bad, times: 1 }, { json: wire(betterAssert) }]);
    const r = await fix(deps, shopRecipe(), failing);
    expect(r.ok).toBe(true);
    expect(cloud.calls[1]!.text).toContain('a fix may only change /steps/… or /targets/…');
  });

  it('gives up with the issues after two repairs', async () => {
    const bad = { ops: [{ op: 'remove', path: '/targets/placeOrder/commit', value: '' }], explanation: 'x' };
    const { deps, cloud } = makeDeps([{ json: bad }]);
    const r = await fix(deps, shopRecipe(), failing);
    expect(cloud.calls).toHaveLength(3);
    expect(!r.ok && r.error.issues[0]?.message).toBe('a fix may not remove a commit mark');
  });

  it('prompt matches the snapshot', () => {
    expect(buildFixPrompt({ recipe: shopRecipe(), testCase, result }).text).toMatchSnapshot();
  });
});
