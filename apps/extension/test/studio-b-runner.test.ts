// D10 / D12: the Studio test bench runner, grading, report and "Fix this" proposal (E2E-15 / E2E-15b logic).
import { afterEach, describe, expect, it } from 'vitest';
import { contentHash, type CaseResult } from '@once/spec';
import {
  buildReport, caseLevel, gradeExpected, passRate, proposeFix, runCase, runCases, sameValue, urlMatches,
} from '../src/sidepanel/state/studio-test-runner';
import {
  actCase, actRecipe, benchEnv, dataCase, dataRecipe, MiniTabs, productBinding, registerFakeAct, SHOP, shopBinding,
} from './studio-b-fixtures';

const undo: (() => void)[] = [];
afterEach(() => { undo.splice(0).forEach((u) => u()); });

const HTML = '<html><body><h1>Blue kettle</h1><span class="price">24.99</span><span class="stock">In stock</span></body></html>';

describe('grading', () => {
  it('compares numbers within 0.005, strings loosely, and anyOf', () => {
    expect(sameValue(24.994, 24.99)).toBe(true);
    expect(sameValue('24.99', 24.99)).toBe(true);
    expect(sameValue(25, 24.99)).toBe(false);
    expect(sameValue(' In  Stock', 'in stock')).toBe(true);
    expect(sameValue(null, null)).toBe(true);
    expect(sameValue(undefined, null)).toBe(true);
    expect(sameValue([1, 'a'], [1, 'A'])).toBe(true);
    expect(sameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    const outputs = { facts: { price: 24.99, tags: ['x'] } };
    expect(gradeExpected({ 'facts.price': { anyOf: [10, 24.99] }, 'facts.tags.0': 'x' }, outputs)).toEqual([]);
    expect(gradeExpected({ 'facts.price': 9 }, outputs)).toEqual(['facts.price: expected 9, got 24.99']);
    expect(gradeExpected({ 'facts.missing': 1 }, outputs)).toEqual(['facts.missing: expected 1, got null']);
  });

  it('matches URLs by substring or * wildcard', () => {
    expect(urlMatches('http://localhost:5174/demo/shop/cart', '/demo/shop/')).toBe(true);
    expect(urlMatches('http://localhost:5174/demo/shop/cart', '*/shop/c*')).toBe(true);
    expect(urlMatches('http://localhost:5174/demo/mail/', '/demo/shop/')).toBe(false);
    expect(urlMatches('http://a.test/x.y', 'a.test/x?y')).toBe(false);
    // Regex like act.assert: every shop-reorder case asserts "/demo/shop/checkout$" (E2E-15).
    expect(urlMatches('http://localhost:5174/demo/shop/checkout', '/demo/shop/checkout$')).toBe(true);
    expect(urlMatches('http://localhost:5174/demo/shop/checkout/done', '/demo/shop/checkout$')).toBe(false);
  });

  it('a case level is the highest model level; code only counts as L0', () => {
    expect(caseLevel({ a: 'code', b: 'skipped' })).toBe('L0');
    expect(caseLevel({ a: 'L0', b: 'L1' })).toBe('L1');
    expect(caseLevel({ a: 'L2', b: 'L1' })).toBe('L2');
  });
});

describe('runCase: data recipes', () => {
  it('passes at L0 with the creator binding on an HTML source', async () => {
    const env = benchEnv();
    const r = await runCase(dataRecipe(), dataCase('t01', { source: { text: HTML } }), { product: productBinding() }, env);
    expect(r.result).toMatchObject({ id: 't01', pass: true, levels: { page: 'code', facts: 'L0' }, failedChecks: [] });
    expect(env.device.calls).toHaveLength(0);
  });

  it('passes at L1 on plain text (the binding does not apply) and runs as a dry test run', async () => {
    const env = benchEnv();
    const binding = productBinding();
    const r = await runCase(dataRecipe(), dataCase('t02'), { product: binding }, env);
    expect(r.result).toMatchObject({ pass: true, levels: { facts: 'L1' } });
    expect(r.entries.every((e) => e.runId === r.run!.runId)).toBe(true);
    expect(binding.staleCount).toBe(0); // each case works on a copy of the bindings
    expect(env.device.calls[0]!.text).toContain('Blue kettle');
  });

  it('fails with a readable check when a value is wrong', async () => {
    const env = benchEnv({ device: undefined as never });
    env.device = new (await import('@once/ai')).FakeAIClient('L1', [{ json: { price: 2.49, inStock: true } }]);
    const r = await runCase(dataRecipe(), dataCase('t03', { source: { text: 'Now 2.49 or 24.99. In stock.' } }), {}, env);
    expect(r.result.pass).toBe(false);
    expect(r.result.failedChecks).toContain('facts.price: expected 24.99, got 2.49');
  });

  it('the device-unavailable toggle sends the step to the cloud, with consent asked', async () => {
    const env = benchEnv();
    const r = await runCase(dataRecipe(), dataCase('t04'), {}, env, { toggles: { deviceUnavailable: true } });
    expect(r.result).toMatchObject({ pass: true, levels: { facts: 'L2' } });
    expect(env.device.calls).toHaveLength(0);
    expect(env.asked).toHaveLength(1);
    expect(r.entries.find((e) => e.stepId === 'facts')).toMatchObject({ leftDevice: true });
  });

  it('a case marked deviceAvailable:false also skips the device; declined consent fails the case', async () => {
    const env = benchEnv({ consent: { store: (await import('@once/ai')).memoryConsentStore(), ask: async () => ({ ok: false }) } });
    const r = await runCase(dataRecipe(), dataCase('t05', { deviceAvailable: false }), {}, env);
    expect(r.result.pass).toBe(false);
    expect(r.result.error?.code).toBe('CONSENT_DECLINED');
    expect(env.cloud.calls).toHaveLength(0);
  });
});

describe('runCase: act recipes (dry run, layouts)', () => {
  it('v1 locates at L0, v2 re-locates at L1, and the commit step is only recorded', async () => {
    undo.push(registerFakeAct());
    const tabs = new MiniTabs();
    const env = benchEnv({ tabs: async () => tabs, layoutUrl: (l) => `http://localhost:5174/demo/control?layout=${l}` });
    const v1 = await runCase(actRecipe(), actCase('a01'), { shop: shopBinding() }, env);
    expect(v1.result).toMatchObject({ pass: true, levels: { open: 'code', add: 'L0', order: 'L0' } });
    expect(v1.entries.find((e) => e.stepId === 'order')).toMatchObject({ dryRun: true, risk: 'commit', reason: 'would click: Place order' });
    expect(tabs.acted).toEqual(['#add']); // Place order was never clicked

    const v2 = await runCase(actRecipe(), actCase('a02', { layout: 'v2' }), { shop: shopBinding() }, env);
    expect(v2.result).toMatchObject({ pass: true, levels: { add: 'L1', order: 'L1' } });
    expect(tabs.acted).toEqual(['#add', '.basket-add']);
    expect(tabs.closed.length).toBeGreaterThanOrEqual(2); // the bench closes the tabs it opened
  });

  it('the layout toggle overrides the case', async () => {
    undo.push(registerFakeAct());
    const tabs = new MiniTabs();
    const env = benchEnv({ tabs: async () => tabs, layoutUrl: (l) => `http://localhost:5174/demo/control?layout=${l}` });
    const r = await runCase(actRecipe(), actCase('a03', { layout: 'v1' }), { shop: shopBinding() }, env, { toggles: { layout: 'v2' } });
    expect(r.result.levels.add).toBe('L1');
  });

  it('failed asserts fail the case and attach a screenshot', async () => {
    undo.push(registerFakeAct());
    const tabs = new MiniTabs();
    const shots: string[] = [];
    const env = benchEnv({ tabs: async () => tabs, screens: { put: async () => { shots.push('s'); return 's_1'; } } });
    const r = await runCase(actRecipe(), actCase('a04', { asserts: [{ textContains: 'Order placed' }, { urlMatches: '/checkout' }] }), { shop: shopBinding() }, env);
    expect(r.result.pass).toBe(false);
    expect(r.result.failedChecks).toEqual(['assert 1: page text does not contain "Order placed"', `assert 2: URL ${SHOP} does not match /checkout`]);
    expect(r.result.screenshotId).toBe('s_1');
  });

  it('checks target asserts with the binding', async () => {
    undo.push(registerFakeAct());
    const env = benchEnv({ tabs: async () => new MiniTabs() });
    const r = await runCase(actRecipe(), actCase('a05', { asserts: [{ target: 'addToCart', exists: true, textContains: 'add to' }, { target: 'placeOrder', exists: false }] }), { shop: shopBinding() }, env);
    expect(r.result.failedChecks).toEqual(['assert 2: "placeOrder" is still there']);
  });

  it('without a tab driver an act case fails with a clear reason', async () => {
    const r = await runCase(actRecipe(), actCase('a06'), {}, benchEnv());
    expect(r.result).toMatchObject({ pass: false, failedChecks: ['act cases need the tab driver, which is not available in this build'] });
  });
});

describe('E2E-15 logic: 10 cases incl. v2 → report with L0/L1 levels and the content hash', () => {
  it('runs all cases and builds a TestReport', async () => {
    undo.push(registerFakeAct());
    const tabs = new MiniTabs();
    const env = benchEnv({ tabs: async () => tabs, layoutUrl: (l) => `http://localhost:5174/demo/control?layout=${l}` });
    const cases = Array.from({ length: 10 }, (_, i) => actCase(`t${String(i + 1).padStart(2, '0')}`, i >= 7 ? { layout: 'v2' } : { layout: 'v1' }));
    const seen: string[] = [];
    const runs = await runCases(actRecipe(), cases, { shop: shopBinding() }, env, { onCase: (r) => seen.push(r.result.id) });
    expect(seen).toHaveLength(10);
    const report = await buildReport(actRecipe(), runs.map((r) => r.result), { now: 5 });
    expect(report).toMatchObject({ id: 'shop-buy', version: '1.0.0', n: 10, pass: 10, levels: { L0: 7, L1: 3, L2: 0 }, at: 5 });
    expect(report.contentHash).toBe(await contentHash(actRecipe()));
    expect(Object.keys(report.medianMs).sort()).toEqual(['L0', 'L1']);
    expect(passRate(report)).toBe(1);
  });
});

describe('Fix this (D12)', () => {
  const failing: CaseResult = { id: 't01', pass: false, levels: { facts: 'L1' }, failedChecks: ['facts.price: expected 24.99, got 2.49'], ms: 3 };

  it('applies the suggested patch to a copy and returns before/after', async () => {
    const recipe = dataRecipe();
    const builder = { fix: async () => ({ ok: true as const, value: { ops: [{ op: 'replace' as const, path: '/steps/1/instruction', value: 'Extract the current selling price (not the old price) and stock.' }], explanation: 'Point at the current price.' } }) };
    const r = await proposeFix(builder, recipe, dataCase('t01'), failing);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.explanation).toBe('Point at the current price.');
    expect((r.value.after.steps[1] as { instruction: string }).instruction).toMatch(/current selling price/);
    expect((recipe.steps[1] as { instruction: string }).instruction).toMatch(/^Extract the price/); // untouched
  });

  it('rejects a patch outside the allowed paths', async () => {
    const builder = { fix: async () => ({ ok: true as const, value: { ops: [{ op: 'replace' as const, path: '/permissions', value: ['net.fetch'] }], explanation: 'x' } }) };
    const r = await proposeFix(builder, dataRecipe(), dataCase('t01'), failing);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.error).toMatch(/may only change/);
  });

  it('passes builder errors through as text', async () => {
    const builder = { fix: async () => ({ ok: false as const, error: { code: 'CONSENT_DECLINED' as const, message: 'Not sent: you declined cloud AI for this build step.', issues: [] } }) };
    expect(await proposeFix(builder, dataRecipe(), dataCase('t01'), failing)).toEqual({ ok: false, error: 'Not sent: you declined cloud AI for this build step.' });
  });
});
