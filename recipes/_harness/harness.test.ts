// The harness checks itself: a broken case or listing must fail, not pass quietly.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunResult } from '@once/runtime';
import { FakeHost } from '@once/runtime/testing/fake-host';
import type { AIStep, TestCase } from '@once/spec';
import { describe, expect, it } from 'vitest';
import {
  defaultFor, listingProblems, loadRecipeDir, mismatches, modesOf, outputAt, replyFor, runCase, sentenceOf, textToHtml,
} from './index';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const price = () => loadRecipeDir(join(root, 'price-stock-alert'));

const result = (outputs: RunResult['outputs'], over: Partial<RunResult> = {}): RunResult => ({
  runId: 'r', status: 'ok', outputs, calls: { L1: 1, L2: 0 }, levels: {}, staleBindings: [], ms: 1, ...over,
});

describe('mismatches', () => {
  const host = new FakeHost();
  it('passes on equal values, numbers within tolerance and anyOf', () => {
    const o = { result: result({ a: { n: 24.991, s: 'x', list: [1, 2] } }), host };
    expect(mismatches({ 'a.n': 24.99, 'a.s': { anyOf: ['y', 'x'] }, 'a.list': [1, 2], $aiCalls: 1 }, o)).toEqual([]);
  });

  it('reports wrong values, missing steps as null, wrong status and unknown $ keys', () => {
    const o = { result: result({ a: { n: 3 } }, { status: 'failed', error: { code: 'STEP_FAILED', message: 'boom' } }), host };
    const m = mismatches({ 'a.n': 4, b: { anyOf: [1] }, $nope: 1 }, o);
    expect(m).toEqual([
      '$status: expected "ok", got "failed"',
      'a.n: expected 4, got 3',
      'b: expected {"anyOf":[1]}, got null',
      '$nope: unknown expected key',
      '(run error: STEP_FAILED boom)',
    ]);
  });

  it('counts host effects', () => {
    const h = new FakeHost();
    void h.notify({ title: 't', body: 'b' });
    expect(mismatches({ $notifications: 1, $downloads: 0, $inbox: 0, $copied: 0, $shown: 0 }, { result: result({}), host: h })).toEqual([]);
  });

  it('outputAt reads array indexes and returns null for missing parts', () => {
    expect(outputAt({ s: { items: [{ v: 1 }] } }, 's.items.0.v')).toBe(1);
    expect(outputAt({ s: {} }, 's.x.y')).toBeNull();
  });
});

describe('replies', () => {
  const step = {
    id: 'facts', kind: 'ai.extract', instruction: 'x', input: '{{inputs.t}}', route: 'local_first', checks: [],
    output: { type: 'object', properties: {
      price: { type: 'number', min: 1 }, ok: { type: 'boolean' }, when: { type: 'string', format: 'date' },
      kind: { type: 'string', enum: ['a', 'b'] }, note: { type: 'string', maxLength: 10 }, tags: { type: 'array', items: { type: 'string' } },
    }, required: ['price'] },
  } as AIStep;
  const tc = (expected: TestCase['expected']): TestCase => ({ id: 't', name: 't', kind: 'data', expected });

  it('defaults satisfy the schema, and text comes from the page', () => {
    expect(defaultFor(step.output, 'short\nA line that is long enough to use')).toEqual({
      price: 1, ok: false, when: '2026-01-01', kind: 'a', note: 'A line tha', tags: ['A line that is long enough to use'],
    });
    expect(sentenceOf('')).toBe('No text.');
  });

  it('expected values override fill, which overrides defaults; anyOf takes the first option', () => {
    const r = replyFor(step, tc({ 'facts.price': 9.5, 'facts.kind': { anyOf: ['b', 'a'] }, 'other.x': 1 }), { text: 'page' }, () => ({ note: 'filled', price: 2 }));
    expect(r).toMatchObject({ price: 9.5, kind: 'b', note: 'filled' });
    expect(r).not.toHaveProperty('x');
  });
});

describe('listing', () => {
  const good = { title: 'T', description: 'D', category: 'money', tags: ['a'], price: { amount: 0, currency: 'USD' }, changelog: '' };
  it('accepts a valid listing and rejects bad ones', () => {
    expect(listingProblems(good)).toEqual([]);
    expect(listingProblems({ ...good, title: 'x'.repeat(61) })).toEqual(['title must be 1..60 chars']);
    expect(listingProblems({ ...good, category: 'games' })[0]).toMatch(/^category/);
    expect(listingProblems({ ...good, tags: ['a', 'b', 'c', 'd', 'e', 'f'] })[0]).toMatch(/^tags/);
    expect(listingProblems({ ...good, price: { amount: 1.5, currency: 'USD' } })[0]).toMatch(/^price/);
    expect(listingProblems({ ...good, price: 0 })[0]).toMatch(/^price/);
    expect(listingProblems({ ...good, extra: 1 })).toEqual(['unknown key "extra"']);
  });
});

describe('runCase', () => {
  it('a wrong expected value fails on the L0 path, where the rules (not the fake) answer', async () => {
    const pkg = price();
    const t01 = pkg.cases.find((c) => c.id === 't01')!;
    const run = await runCase(pkg, { ...t01, expected: { 'facts.price': 19.99 } }, { mode: 'L0' });
    expect(run.result.levels.facts).toBe('L0');
    expect(mismatches({ 'facts.price': 19.99 }, run)).toEqual(['facts.price: expected 19.99, got 24.99']);
  });

  it('a model answer not grounded in the page is rejected by the real verifier', async () => {
    const pkg = price();
    const t06 = pkg.cases.find((c) => c.id === 't06')!;
    const run = await runCase(pkg, { ...t06, expected: { 'facts.price': 19.99 } }, { mode: 'L1', consent: 'never' });
    expect(run.result).toMatchObject({ status: 'stopped', error: { code: 'CONSENT_DECLINED' } });
    expect(run.device.calls).toHaveLength(2);
    expect(run.ctx.ledger.entries.find((e) => e.stepId === 'facts')).toMatchObject({ verdict: 'fail', reason: expect.stringContaining('grounded (price)') });
    expect(run.host.notifications).toHaveLength(0);
  });

  it('modes: L0 only with bindings and an HTML source; no L1 when the device is unavailable', () => {
    const pkg = price();
    expect(modesOf(pkg, pkg.cases.find((c) => c.id === 't01')!)).toEqual(['L0', 'L1', 'L2']);
    expect(modesOf(pkg, pkg.cases.find((c) => c.id === 't11')!)).toEqual(['L1', 'L2']);
    expect(modesOf(pkg, { id: 'x', name: 'x', kind: 'data', deviceAvailable: false })).toEqual(['L2']);
  });

  it('a baseline that the recipe cannot store is an error, not a silent first run', async () => {
    const pkg = loadRecipeDir(join(root, 'polite-reply'));
    const tc: TestCase = { id: 'x', name: 'x', kind: 'data', inputs: { draft: 'hi there', $baselineText: 'old' } };
    await expect(runCase(pkg, tc, { mode: 'L1' })).rejects.toThrow(/baseline run stored nothing/);
  });

  it('textToHtml escapes markup and keeps one paragraph per line', () => {
    expect(textToHtml('a <b>\n\n c & d')).toContain('<p>a &lt;b&gt;</p>\n<p>c &amp; d</p>');
  });
});

describe('loadRecipeDir', () => {
  it('refuses paths that leave the recipe folder', () => {
    expect(() => price().text('../polite-reply/recipe.json')).toThrow(/leaves the recipe folder/);
  });
});
