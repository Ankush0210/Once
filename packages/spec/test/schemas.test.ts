import { describe, expect, it } from 'vitest';
import {
  BindingDefSchema, BindingSchema, CaseResultSchema, OutSchemaSchema, RecipeSchema, RecordedEventSchema,
  RecordingSchema, RuleSchema, TestCaseSchema, TestReportSchema, TriggerSchema, countSteps, subStepsOf,
  type OutSchema, type Recipe,
} from '../src/index';
import priceStockAlert from './fixtures/price-stock-alert.json';
import shopReorder from './fixtures/shop-reorder.json';

const clone = <T>(v: T): T => structuredClone(v);
type Mutable = Record<string, any>;

function issuePaths(input: unknown): string[] {
  const r = RecipeSchema.safeParse(input);
  expect(r.success).toBe(false);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
}

describe('LLD examples', () => {
  it('price-stock-alert parses', () => {
    const r = RecipeSchema.parse(priceStockAlert);
    expect(r.steps).toHaveLength(5);
    expect(r.steps[2]?.kind).toBe('ai.extract');
  });

  it('shop-reorder parses, with act.sequence sub-steps', () => {
    const r = RecipeSchema.parse(shopReorder);
    const find = r.steps.find((s) => s.id === 'find')!;
    expect(subStepsOf(find)).toHaveLength(4);
    expect(countSteps(r.steps)).toBe(9);
    expect(r.targets?.placeOrder?.commit).toBe(true);
  });
});

const aiStep = (output: OutSchema) => ({ id: 'x', kind: 'ai.extract', instruction: 'i', input: '{{inputs.url}}', output, route: 'local_first', checks: [] });
const nest = (depth: number): OutSchema => (depth <= 1 ? { type: 'string' } : { type: 'object', properties: { a: nest(depth - 1) } });

// Each case mutates a valid recipe and names the path the error must point at.
const invalid: [string, (r: Mutable) => void, string][] = [
  ['wrong specVersion', (r) => { r.specVersion = 2; }, 'specVersion'],
  ['bad recipe id (uppercase)', (r) => { r.id = 'Price-Alert'; }, 'id'],
  ['bad recipe id (too short)', (r) => { r.id = 'ab'; }, 'id'],
  ['bad semver', (r) => { r.version = '1.0'; }, 'version'],
  ['title over 60 chars', (r) => { r.title = 'x'.repeat(61); }, 'title'],
  ['description over 400 chars', (r) => { r.description = 'x'.repeat(401); }, 'description'],
  ['unknown kind', (r) => { r.kind = 'script'; }, 'kind'],
  ['unknown category', (r) => { r.category = 'gambling'; }, 'category'],
  ['6 tags', (r) => { r.tags = ['a', 'b', 'c', 'd', 'e', 'f']; }, 'tags'],
  ['unknown trigger type', (r) => { r.trigger = { type: 'cron', expr: '* * * * *' }; }, 'trigger.type'],
  ['schedule with two cadences', (r) => { r.trigger = { type: 'schedule', every: { minutes: 60 }, dailyAt: '08:00' }; }, 'trigger'],
  ['schedule with no cadence', (r) => { r.trigger = { type: 'schedule' }; }, 'trigger'],
  ['page_visit without patterns', (r) => { r.trigger = { type: 'page_visit', urlPatterns: [] }; }, 'trigger.urlPatterns'],
  ['unknown permission', (r) => { r.permissions.push('root'); }, 'permissions.4'],
  ['bad input key', (r) => { r.inputs[0].key = '1url'; }, 'inputs.0.key'],
  ['select input without options', (r) => { r.inputs[0].kind = 'select'; }, 'inputs.0.options'],
  ['no steps', (r) => { r.steps = []; }, 'steps'],
  ['41 steps', (r) => { r.steps = Array.from({ length: 41 }, (_, i) => ({ id: `s${i}`, kind: 'code.template', with: { text: 'x' } })); }, 'steps'],
  ['bad step id', (r) => { r.steps[0].id = 'Page'; }, 'steps.0.id'],
  ['step kind without family prefix', (r) => { r.steps[0].kind = 'shell.exec'; }, 'steps.0.kind'],
  ['unknown field on code step', (r) => { r.steps[0].script = 'alert(1)'; }, 'steps.0'],
  ['AI instruction over 1500 chars', (r) => { r.steps[2].instruction = 'x'.repeat(1501); }, 'steps.2.instruction'],
  ['4 examples', (r) => { r.steps[2].examples = Array(4).fill({ input: 'a', output: {} }); }, 'steps.2.examples'],
  ['example input over 1200 chars', (r) => { r.steps[2].examples[0].input = 'x'.repeat(1201); }, 'steps.2.examples.0.input'],
  ['bad route', (r) => { r.steps[2].route = 'anywhere'; }, 'steps.2.route'],
  ['unknown check type', (r) => { r.steps[2].checks = [{ type: 'vibes' }]; }, 'steps.2.checks.0.type'],
  ['missing checks', (r) => { delete r.steps[2].checks; }, 'steps.2.checks'],
  ['depth 5 output schema', (r) => { r.steps[2] = { ...aiStep(nest(5)), id: 'facts' }; }, 'steps.2.output'],
  ['required names a missing property', (r) => { r.steps[2].output.required = ['price', 'nope']; }, 'steps.2.output.required.1'],
  ['additionalProperties in output schema', (r) => { r.steps[2].output.additionalProperties = true; }, 'steps.2.output'],
  ['bad binding kind', (r) => { r.setup.bindings[0].kind = 'magic'; }, 'setup.bindings.0.kind'],
  ['fields binding without fields', (r) => { delete r.setup.bindings[0].fields; }, 'setup.bindings.0.fields'],
  ['6 bindings', (r) => { r.setup.bindings = Array.from({ length: 6 }, (_, i) => ({ ...r.setup.bindings[0], id: `b${i}` })); }, 'setup.bindings'],
  ['unknown top-level field', (r) => { r.code = 'fetch("x")'; }, ''],
];

describe('invalid recipes are rejected with paths', () => {
  it.each(invalid)('%s', (_name, mutate, path) => {
    const r = clone(priceStockAlert) as Mutable;
    mutate(r);
    expect(issuePaths(r)).toContain(path);
  });

  const act: [string, (r: Mutable) => void, string][] = [
    ['target with too long description', (r) => { r.targets.search.description = 'x'.repeat(161); }, 'targets.search.description'],
    ['target with unknown role', (r) => { r.targets.search.role = 'slider'; }, 'targets.search.role'],
    ['act step with bad risk', (r) => { r.steps[2].risk = 'safe'; }, 'steps.2.risk'],
    ['act.sequence without steps', (r) => { r.steps[1].with = {}; }, 'steps.1.with.steps'],
    ['act.sequence sub-step with id-like extra field', (r) => { r.steps[1].with.steps[0].id = 'x'; }, 'steps.1.with.steps.0'],
    ['41 steps counting sub-steps', (r) => { r.steps[1].with.steps = Array(36).fill({ kind: 'act.click', target: 'addToCart' }); }, 'steps'],
    ['31 targets', (r) => { r.targets = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`t${i}`, { description: 'd', binding: 'shop' }])); }, 'targets'],
  ];
  it.each(act)('%s', (_name, mutate, path) => {
    const r = clone(shopReorder) as Mutable;
    mutate(r);
    expect(issuePaths(r)).toContain(path);
  });

  it('a non-object input fails at the root', () => {
    expect(issuePaths('{"id":1}')).toContain('');
  });
});

describe('OutSchema', () => {
  it('accepts depth 4 and rejects depth 5', () => {
    expect(OutSchemaSchema.safeParse(nest(4)).success).toBe(true);
    expect(OutSchemaSchema.safeParse(nest(5)).success).toBe(false);
  });
  it('limits total properties to 30 and maxItems to 50', () => {
    const props = (n: number): OutSchema => ({ type: 'object', properties: Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, { type: 'boolean' }])) });
    expect(OutSchemaSchema.safeParse(props(30)).success).toBe(true);
    expect(OutSchemaSchema.safeParse(props(31)).success).toBe(false);
    expect(OutSchemaSchema.safeParse({ type: 'array', items: { type: 'string' }, maxItems: 51 }).success).toBe(false);
  });
  it('checks required inside nested objects', () => {
    const r = OutSchemaSchema.safeParse({ type: 'array', items: { type: 'object', properties: { a: { type: 'string' } }, required: ['toString'] } });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['items', 'required', 0]);
  });
});

describe('other shapes', () => {
  it('triggers', () => {
    expect(TriggerSchema.safeParse({ type: 'schedule', weekly: { day: 1, at: '09:00' } }).success).toBe(true);
    expect(TriggerSchema.safeParse({ type: 'schedule', weekly: { day: 7, at: '09:00' } }).success).toBe(false);
    expect(TriggerSchema.safeParse({ type: 'manual', every: { minutes: 1 } }).success).toBe(false);
  });

  it('rules need match words for parse match, and one source', () => {
    expect(RuleSchema.safeParse({ field: 'inStock', from: { css: '.stock' }, parse: 'match', match: ['in stock'] }).success).toBe(true);
    expect(RuleSchema.safeParse({ field: 'inStock', from: { css: '.stock' }, parse: 'match' }).success).toBe(false);
    expect(RuleSchema.safeParse({ field: 'price', from: { textPattern: 'x'.repeat(201) }, parse: 'price' }).success).toBe(false);
    expect(RuleSchema.safeParse({ field: 'price', from: { css: '.p', textPattern: 'x' }, parse: 'price' }).success).toBe(false);
  });

  it('binding defs of kind targets need targets', () => {
    expect(BindingDefSchema.safeParse({ id: 'shop', purpose: 'p', page: '{{inputs.url}}', kind: 'targets' }).success).toBe(false);
  });

  it('bindings with one-level rollback', () => {
    const base = {
      recipeId: 'shop-reorder', recipeVersion: '1.0.0', bindingId: 'shop', url: 'http://localhost:5174/demo/shop',
      locators: { search: {
        locator: { css: '#q', role: 'searchbox', name: 'Search' },
        fingerprint: { role: 'searchbox', name: 'Search', text: '', tag: 'input', near: 'Demo Shop', region: 'header' },
      } },
      createdAt: 1, createdBy: 'L1', tested: { at: 1, pageHash: 'abc' }, status: 'ok', staleCount: 0,
    };
    expect(BindingSchema.safeParse({ ...base, previous: base }).success).toBe(true);
    expect(BindingSchema.safeParse({ ...base, previous: { ...base, previous: base } }).success).toBe(false);
    expect(BindingSchema.safeParse({ ...base, createdBy: 'L3' }).success).toBe(false);
  });

  it('test cases, case results and reports', () => {
    expect(TestCaseSchema.safeParse({ id: 't01', name: 'kettle', kind: 'data', source: { htmlFile: 'sources/kettle.html' }, expected: { price: 24.99, inStock: { anyOf: [true] } } }).success).toBe(true);
    expect(TestCaseSchema.safeParse({ id: 't02', name: 'reorder', kind: 'act', startUrl: 'http://localhost:5174/demo/shop', layout: 'v3' }).success).toBe(false);
    const c = { id: 't01', pass: true, levels: { facts: 'L0', page: 'code', alert: 'skipped' }, failedChecks: [], ms: 15 };
    expect(CaseResultSchema.safeParse(c).success).toBe(true);
    const report = { id: 'price-stock-alert', version: '1.0.0', n: 1, levels: { L0: 1, L1: 0, L2: 0 }, pass: 1, medianMs: { L0: 12 }, cases: [c] };
    expect(TestReportSchema.safeParse(report).success).toBe(true);
    expect(TestReportSchema.safeParse({ ...report, contentHash: 'nothex' }).success).toBe(false);
  });

  it('recorded events never carry a masked value', () => {
    expect(RecordedEventSchema.safeParse({ t: 1, kind: 'type', url: 'http://localhost:5174/demo/portal', masked: true }).success).toBe(true);
    expect(RecordedEventSchema.safeParse({ t: 1, kind: 'type', url: 'u', masked: true, value: 'hunter2' }).success).toBe(false);
    expect(RecordingSchema.safeParse({ url: 'u', events: [{ t: 1, kind: 'hover', url: 'u' }] }).success).toBe(false);
  });

  it('parsed recipes keep their shape (round trip)', () => {
    const r: Recipe = RecipeSchema.parse(shopReorder);
    expect(RecipeSchema.parse(JSON.parse(JSON.stringify(r)))).toEqual(r);
  });
});
