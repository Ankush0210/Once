// Eval runner (card F4, LLD §12): variants per case, grading like the recipe tests, configure, act dry runs on
// layouts v1/v2 with and without the device, the eval-only consent and quota, and the results file.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import type { ConfigureReport } from '@once/configure';
import type { RunResult } from '@once/runtime';
import { FakeHost } from '@once/runtime/testing/fake-host';
import type { Recipe, Rule, TestCase } from '@once/spec';
import { parseBundle, type EvalPackage, type RecipeFiles } from '../src/sidepanel/pages/eval/bundle';
import {
  configureInputs, EVAL_LIMITS, evalConsentStore, evalQuota, evalRecipe, gradeRun, liveSkipReason, ownActVariant, plannedRuns, runEval, runVariant,
  variantKeys, type EvalEnv, type EvalProgress,
} from '../src/sidepanel/pages/eval/runner';
import { localDate, resultsJson, chromeVersion } from '../src/sidepanel/pages/eval/results';
import { evalEnvFrom } from '../src/sidepanel/pages/eval/wiring';
import { actCase, actRecipe, dataCase, dataRecipe, fakeServices, MiniTabs, productBinding, registerFakeAct, SHOP, shopBinding } from './studio-b-fixtures';

const ROOT = join(__dirname, '..', '..', '..');
const PAGE = '<html><head><title>Blue kettle</title></head><body><h1>Blue kettle</h1><p class="price">24.99</p><p class="stock">In stock</p></body></html>';
const FACTS = { price: 24.99, inStock: true };

function pkgOf(recipe: Recipe, cases: TestCase[], o: { rules?: Record<string, Rule[]>; files?: Record<string, string> } = {}): EvalPackage {
  return {
    id: recipe.id, recipe, cases, rules: o.rules ?? {}, files: Object.keys(o.files ?? {}),
    text: (p) => { const v = o.files?.[p]; if (v === undefined) throw new Error(`no ${p}`); return v; },
    image: () => { throw new Error('no images'); },
  };
}

const kettle = (over: Partial<TestCase> = {}) => dataCase('t01', { source: { htmlFile: 'sources/p.html' }, ...over });
const dataPkg = (cases: TestCase[] = [kettle()]) => pkgOf(dataRecipe(), cases, { rules: { product: productBinding().rules! }, files: { 'sources/p.html': PAGE } });

function env(over: Partial<EvalEnv> = {}): EvalEnv & { device: FakeAIClient; cloud: FakeAIClient } {
  let t = 1_000;
  return {
    device: new FakeAIClient('L1', [{ json: FACTS }]),
    cloud: new FakeAIClient('L2', [{ json: FACTS }]),
    policy: () => DEFAULT_POLICY,
    consent: { store: evalConsentStore(), ask: async () => { throw new Error('the eval must never show a consent dialog'); } },
    quota: evalQuota(),
    allowLocalhost: true,
    now: () => (t += 5),
    sleep: async () => undefined,
    ...over,
  } as EvalEnv & { device: FakeAIClient; cloud: FakeAIClient };
}

/** recipes/<id>/{recipe.json,tests,bindings,sources} as the bundle sees them (images as data: URLs). */
function readRecipeFiles(root: string): RecipeFiles {
  const files: RecipeFiles = {};
  const dir = join(root, 'recipes');
  for (const id of readdirSync(dir)) {
    if (id.startsWith('_') || id === 'node_modules' || !statSync(join(dir, id)).isDirectory()) continue;
    const add = (rel: string) => {
      const abs = join(dir, id, rel);
      files[`${id}/${rel}`] = /\.png$/.test(rel) ? `data:image/png;base64,${readFileSync(abs).toString('base64')}` : readFileSync(abs, 'utf8');
    };
    try { add('recipe.json'); } catch { continue; }
    for (const sub of ['tests', 'bindings', 'sources']) {
      let names: string[] = [];
      try { names = readdirSync(join(dir, id, sub)); } catch { /* none */ }
      for (const n of names) if (!n.startsWith('.')) add(`${sub}/${n}`);
    }
  }
  return files;
}

describe('eval session consent and quota', () => {
  it('says always for every recipe and purpose and saves nothing', async () => {
    const s = evalConsentStore();
    await s.set('x', 'run', 'never');
    expect(await s.get('x', 'run')).toBe('always');
    expect(await s.get('y', 'relocate')).toBe('always');
  });

  it('caps the eval\'s cloud calls with its own quota', async () => {
    const q = evalQuota({ ...EVAL_LIMITS, userDailyCloud: 1 });
    expect(await q.allow('run')).toBe(true);
    await q.spend('run');
    expect(await q.allow('run')).toBe(false);
  });
});

describe('variants', () => {
  it('a data case with rules and an HTML source runs L0, L1 and L2 besides the ladder', () => {
    const pkg = dataPkg();
    expect(variantKeys(pkg, pkg.cases[0]!)).toEqual(['L0', 'L1', 'L2']);
    expect(plannedRuns(pkg, false)).toBe(4);
    expect(plannedRuns(pkg, true)).toBe(5);              // + configure
  });

  it('a case without the device skips L0 and L1; text sources skip L0; no rules, no L0', () => {
    const pkg = dataPkg();
    expect(variantKeys(pkg, kettle({ deviceAvailable: false }))).toEqual(['L2']);
    expect(variantKeys(pkg, dataCase('t02'))).toEqual(['L1', 'L2']);
    expect(variantKeys(pkgOf(dataRecipe(), []), kettle())).toEqual(['L1', 'L2']);
  });

  it('an act case runs v1 and v2 with and without the device; its own result is the matching variant', () => {
    const pkg = pkgOf(actRecipe(), [actCase('t01')]);
    expect(variantKeys(pkg, pkg.cases[0]!)).toEqual(['v1', 'v2', 'v1-nodevice', 'v2-nodevice']);
    expect(ownActVariant(actCase('a'))).toBe('v1');
    expect(ownActVariant(actCase('a', { layout: 'v2', deviceAvailable: false }))).toBe('v2-nodevice');
  });

  it('configure gets the inputs\' defaults and the first case\'s plain inputs', () => {
    const pkg = dataPkg([kettle({ inputs: { url: 'http://localhost:5174/demo-pages/product', $tabs: [] } })]);
    expect(configureInputs(pkg)).toEqual({ url: 'http://localhost:5174/demo-pages/product' });
  });
});

describe('data runs', () => {
  it('L0: the binding rules alone answer, with no model call', async () => {
    const e = env();
    const pkg = dataPkg();
    const r = await runVariant(pkg, pkg.cases[0]!, 'L0', {}, e);
    expect(r).toMatchObject({ pass: true, levels: { facts: 'L0' }, calls: { L1: 0, L2: 0 } });
    expect(e.device.calls.length + e.cloud.calls.length).toBe(0);
  });

  it('L1: Nano only, without a binding and with the cloud off', async () => {
    const e = env();
    const pkg = dataPkg();
    const r = await runVariant(pkg, pkg.cases[0]!, 'L1', {}, e);
    expect(r).toMatchObject({ pass: true, levels: { facts: 'L1' } });
    expect(e.device.calls).toHaveLength(1);
    expect(e.cloud.calls).toHaveLength(0);
  });

  it('L2: cloud only, with consent from the eval session and no dialog', async () => {
    const e = env();
    const pkg = dataPkg();
    const r = await runVariant(pkg, pkg.cases[0]!, 'L2', {}, e);
    expect(r).toMatchObject({ pass: true, levels: { facts: 'L2' }, calls: { L1: 0, L2: 1 } });
    expect(e.device.calls).toHaveLength(0);
  });

  it('a wrong Nano answer fails L1 (the cloud is off) and says why', async () => {
    const e = env({ device: new FakeAIClient('L1', [{ json: { price: 19.99, inStock: true } }]) });
    const pkg = dataPkg();
    const r = await runVariant(pkg, pkg.cases[0]!, 'L1', {}, e);
    expect(r.pass).toBe(false);
    expect(r.failedChecks.join('\n')).toMatch(/\$status: expected "ok"/);
    expect(e.cloud.calls).toHaveLength(0);
  });

  it('the ladder falls from a binding that misses to Nano', async () => {
    const e = env();
    const pkg = pkgOf(dataRecipe(), [kettle()], {
      rules: { product: [{ field: 'price', from: { css: '.nope' }, parse: 'price' }, { field: 'inStock', from: { css: '.nope' }, parse: 'match', match: ['in stock'] }] },
      files: { 'sources/p.html': PAGE },
    });
    const r = await runVariant(pkg, pkg.cases[0]!, 'case', {}, e);
    expect(r).toMatchObject({ pass: true, levels: { facts: 'L1' } });
  });

  it('a capped eval quota stops cloud calls and fails the case instead', async () => {
    const e = env({ quota: evalQuota({ ...EVAL_LIMITS, userDailyCloud: 0 }) });
    const pkg = dataPkg();
    const r = await runVariant(pkg, pkg.cases[0]!, 'L2', {}, e);
    expect(r.pass).toBe(false);
    expect(e.cloud.calls).toHaveLength(0);
  });

  it('grades "$…" host counts and "$status" like the recipe tests', () => {
    const host = new FakeHost();
    host.notifications.push({ title: 't', body: 'b' });
    const result: RunResult = { runId: 'r', status: 'ok', outputs: { facts: { price: 24.991 } }, calls: { L1: 1, L2: 0 }, levels: {}, staleBindings: [], ms: 1 };
    expect(gradeRun({ 'facts.price': 24.99, $notifications: 1, $aiCalls: 1 }, result, host)).toEqual([]);
    expect(gradeRun({ 'facts.price': { anyOf: [1, 24.99] } }, result, host)).toEqual([]);
    expect(gradeRun({ $inbox: 1, 'facts.missing': 3 }, result, host)).toEqual([
      '$inbox: expected 1, got 0', 'facts.missing: expected 3, got null',
    ]);
    expect(gradeRun({ $status: 'failed' }, result, host)).toEqual(['$status: expected "failed", got "ok"']);
    expect(gradeRun({ $nope: 1 }, result, host)).toEqual(['$nope: unknown expected key']);
  });
});

describe('a real recipe (price-stock-alert)', () => {
  const bundle = parseBundle(readRecipeFiles(ROOT), { allowLocalhost: true });
  const pkg = bundle.packages.find((p) => p.id === 'price-stock-alert')!;

  it('every v1 case passes on its committed rules alone, baseline cases included, with no model call', async () => {
    const e = env({ device: new FakeAIClient('L1', []), cloud: new FakeAIClient('L2', []) });
    const v1 = pkg.cases.filter((tc) => tc.layout === 'v1' && variantKeys(pkg, tc).includes('L0'));
    expect(v1.length).toBeGreaterThanOrEqual(5);
    expect(v1.some((tc) => tc.inputs?.$baselineFile)).toBe(true);
    for (const tc of v1) {
      const r = await runVariant(pkg, tc, 'L0', {}, e);
      expect(r.failedChecks, tc.id).toEqual([]);
      expect(r.calls, tc.id).toEqual({ L1: 0, L2: 0 });
    }
    expect(e.device.calls.length + e.cloud.calls.length).toBe(0);
  });

  it('on a v2 page the v1 rules fail, so the rules-only variant fails and says so', async () => {
    const e = env({ device: new FakeAIClient('L1', []), cloud: new FakeAIClient('L2', []) });
    const v2 = pkg.cases.find((tc) => tc.layout === 'v2' && variantKeys(pkg, tc).includes('L0'))!;
    const r = await runVariant(pkg, v2, 'L0', {}, e);
    expect(r.pass).toBe(false);
  });
});

describe('act runs (dry run on the demo apps)', () => {
  let undo: () => void;
  beforeEach(() => { undo = registerFakeAct(); });
  afterEach(() => undo());

  const configured = (): ConfigureReport => ({ bindings: { shop: shopBinding() }, issues: [], cost: {}, total: { L1Calls: 0, L2Calls: 0 } });
  const actEnv = (tabs: MiniTabs, over: Partial<EvalEnv> = {}) => env({
    tabs: async () => tabs, executors: {},
    layoutUrl: (l) => `http://localhost:5174/demo/control?layout=${l}`,
    configure: async () => configured(),
    ...over,
  });

  it('configures on v1, then runs v1 and v2 with and without the device; commits are only recorded', async () => {
    const tabs = new MiniTabs();
    const pkg = pkgOf(actRecipe(), [actCase('t01', { asserts: [{ urlMatches: '/demo/shop/$' }] })]);
    const r = await evalRecipe(pkg, actEnv(tabs));
    expect(r.configure).toMatchObject({ ok: 1, level: 'L0', L1Calls: 0, L2Calls: 0 });
    expect(r.bindings).toEqual({ shop: 'configure' });
    const c = r.cases[0]!;
    expect(Object.keys(c.variants)).toEqual(['v1', 'v2', 'v1-nodevice', 'v2-nodevice']);
    expect(c.variants.v1).toMatchObject({ pass: true, levels: { add: 'L0', order: 'L0' } });
    expect(c.variants.v2).toMatchObject({ pass: true, levels: { add: 'L1' } });
    expect(c.pass).toBe(c.variants.v1!.pass);
    expect(r.variants).toMatchObject({ v1: { n: 1, pass: 1 }, v2: { n: 1, pass: 1 } });
    expect(tabs.acted).not.toContain('#place');          // Place order is never clicked
    expect(tabs.acted).not.toContain('.order-now');
    expect(tabs.closed.length).toBeGreaterThan(0);
    expect(tabs.layout).toBe('v2');                       // the last variant ran on v2
  });

  it('checks asserts on the last tab and reports a URL that does not match', async () => {
    const pkg = pkgOf(actRecipe(), [actCase('t01', { asserts: [{ urlMatches: '/demo/mail/' }] })]);
    const r = await runVariant(pkg, pkg.cases[0]!, 'v1', { shop: shopBinding() }, actEnv(new MiniTabs()));
    expect(r.pass).toBe(false);
    expect(r.failedChecks.join('\n')).toMatch(/does not match \/demo\/mail\//);
  });

  it('skips act cases that need $pages snapshots, records why, and still counts the run complete', async () => {
    const tabs = new MiniTabs();
    const snap = actCase('t02', { inputs: { shopUrl: SHOP, $pages: { [`${SHOP}p`]: 'sources/x.html' } } });
    const pkg = pkgOf(actRecipe(), [actCase('t01'), snap]);
    expect(liveSkipReason(pkg, snap)).toMatch(/\$pages/);
    expect(plannedRuns(pkg, false)).toBe(4);
    const file = await runEval([pkg], actEnv(tabs), { date: 'd', chrome: '', sdk: '', cloudModel: '', machine: '' });
    expect(file.complete).toBe(true);
    expect(file.recipes[0]).toMatchObject({ n: 1, skipped: [{ id: 't02', reason: expect.stringMatching(/live demo apps/) }] });
  });

  it('fails clearly without a tab driver', async () => {
    const pkg = pkgOf(actRecipe(), [actCase('t01')]);
    const r = await runVariant(pkg, pkg.cases[0]!, 'v1', {}, env());
    expect(r).toMatchObject({ pass: false, failedChecks: ['act cases need the tab driver, which is not available here'] });
  });

  it('a configure that fails is recorded with its issues, and the runs go on without the binding', async () => {
    const tabs = new MiniTabs();
    const pkg = pkgOf(actRecipe(), [actCase('t01')]);
    const r = await evalRecipe(pkg, actEnv(tabs, {
      configure: async () => ({ bindings: {}, issues: [{ bindingId: 'shop', code: 'TARGET_NOT_FOUND', message: 'no button' }], cost: {}, total: { L1Calls: 2, L2Calls: 1 } } as unknown as ConfigureReport),
    }));
    expect(r.configure).toMatchObject({ ok: 0, level: 'L2', L1Calls: 2, L2Calls: 1, issues: ['shop: no button'] });
    expect(r.bindings).toEqual({ shop: 'none' });
    expect(r.calls.L2).toBeGreaterThanOrEqual(1);
  });
});

describe('runEval', () => {
  const meta = { date: '2026-11-29', chrome: '139.0.1', sdk: '12.6.0', cloudModel: 'cloud-model', machine: 'test machine' };

  it('runs every package, reports each run, and writes the results file', async () => {
    const progress: EvalProgress[] = [];
    const pkg = dataPkg([kettle(), dataCase('t02', { source: { text: 'Blue kettle. Now 24.99. In stock.' } })]);
    const file = await runEval([pkg], env(), meta, { onProgress: (p) => progress.push(p) });
    expect(file).toMatchObject({ ...meta, deviceAvailable: true, cloudAvailable: true, complete: true });
    expect(progress.map((p) => p.done)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(progress.every((p) => p.total === 7)).toBe(true);
    const r = file.recipes[0]!;
    expect(r).toMatchObject({ id: 'price-check', version: '1.0.0', kind: 'watch', n: 2, pass: 2, levels: { L0: 1, L1: 1, L2: 0 } });
    expect(r.variants).toMatchObject({ L0: { n: 1, pass: 1 }, L1: { n: 2, pass: 2 }, L2: { n: 2, pass: 2 } });
    expect(r.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(r.bindings).toEqual({ product: 'test-rules' });
    expect(r.calls).toEqual({ L1: 3, L2: 2 });
    const json = JSON.parse(resultsJson(file));
    expect(json.recipes[0].cases[0]).not.toHaveProperty('outputs');
    expect(json.recipes[0].cases[0]).toMatchObject({ id: 't01', name: 'case t01', pass: true });
  });

  it('a stopped run is marked partial and keeps only finished cases', async () => {
    const ac = new AbortController();
    const pkg = dataPkg([kettle(), dataCase('t02')]);
    const file = await runEval([pkg, dataPkg()], env(), meta, { signal: ac.signal, onProgress: (p) => { if (p.done === 4) ac.abort(); } });
    expect(file.complete).toBe(false);
    expect(file.recipes).toHaveLength(1);
    expect(file.recipes[0]!.cases.map((c) => c.id)).toEqual(['t01']);
  });

  it('records a device that is not available', async () => {
    const device = new FakeAIClient('L1', []);
    device.setAvailable(false);
    const file = await runEval([dataPkg()], env({ device }), meta);
    expect(file.deviceAvailable).toBe(false);
    expect(file.recipes[0]!.variants.L1).toMatchObject({ n: 1, pass: 0 });
  });

  it('pauses between runs when asked', async () => {
    const waits: number[] = [];
    await runEval([dataPkg()], env({ gapMs: 1500, sleep: async (ms) => { waits.push(ms); } }), meta);
    expect(waits).toEqual([1500, 1500, 1500, 1500]);
  });
});

describe('results helpers', () => {
  it('local date and Chrome version', () => {
    expect(localDate(new Date(2026, 10, 9, 23, 0).getTime())).toBe('2026-11-09');
    expect(chromeVersion('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.7258.5 Safari/537.36')).toBe('139.0.7258.5');
    expect(chromeVersion('happy-dom')).toBe('');
  });
});


describe('evalEnvFrom (the real wiring)', () => {
  it('uses the Studio\'s models and tabs with the eval-only consent and quota, and configures when tabs exist', async () => {
    const tabs = new MiniTabs();
    const s = fakeServices({ tabs: async () => tabs, layoutUrl: (l) => `http://localhost:5174/demo/control?layout=${l}` });
    const e = evalEnvFrom(s, { gapMs: 250 });
    expect(e.device).toBe(s.device);
    expect(e.cloud).toBe(s.cloud);
    expect(e.quota).not.toBe(s.quota);
    expect(await e.consent.store.get('any', 'run')).toBe('always');
    expect(await s.consentStore.get('any', 'run')).toBe('ask');          // the user's own choices are untouched
    expect(e.gapMs).toBe(250);
    expect(e.configure).toBeTypeOf('function');
    expect(e.layoutUrl?.('v2')).toContain('layout=v2');
    expect(evalEnvFrom(fakeServices()).configure).toBeUndefined();
  });
});
