import { describe, expect, it } from 'vitest';
import { CODE_KINDS, ok } from '@once/spec';
import { LEDGER_LIMIT, memoryLedger, pushRing, type LedgerEntry } from '../src/ledger';
import { CODE_STEPS, registerStep, registerSteps, stepHandler } from '../src/registry';
import { inputsWithDefaults, itemScope, resolveForEach, resolveIf, resolveText, resolveWith, runScope } from '../src/resolve';
import { recipe } from './helpers';

describe('resolve', () => {
  const r = recipe({
    inputs: [
      { key: 'url', label: 'Page', kind: 'url', required: true, scope: 'install', default: 'https://a.example.org/' },
      { key: 'target', label: 'Price', kind: 'number', required: true, scope: 'install' },
    ],
  });

  it('fills input defaults the user left out', () => {
    expect(inputsWithDefaults(r.inputs, { target: 20 })).toEqual({ url: 'https://a.example.org/', target: 20 });
    expect(inputsWithDefaults(r.inputs, { url: 'https://b.example.org/' })).toEqual({ url: 'https://b.example.org/' });
  });

  it('builds a scope with inputs, outputs, run and trigger', () => {
    const s = runScope(r, { target: 20 }, { page: { text: 'hi' } }, { now: 5, id: 'r1' }, 'https://t.example.org/');
    expect(resolveText('{{inputs.url}} {{steps.page.text}} {{run.id}} {{run.now}} {{trigger.url}}', s).value)
      .toBe('https://a.example.org/ hi r1 5 https://t.example.org/');
    expect(resolveText('{{trigger.url}}', runScope(r, {}, {}, { now: 1, id: 'x' })).warnings).toEqual(['missing value: {{trigger.url}}']);
  });

  it('if: absent runs, falsy skips, with warnings for missing values', () => {
    const s = runScope(r, {}, { a: { yes: true, no: 0, list: [] } }, { now: 1, id: 'x' });
    expect(resolveIf(undefined, s).value).toBe(true);
    expect(resolveIf('{{steps.a.yes}}', s).value).toBe(true);
    expect(resolveIf('{{steps.a.no}}', s).value).toBe(false);
    expect(resolveIf('{{steps.a.list}}', s).value).toBe(false);
    expect(resolveIf('{{steps.b.c}}', s)).toEqual({ value: false, warnings: ['missing value: {{steps.b.c}}'] });
  });

  it('forEach gives the array or null', () => {
    const s = runScope(r, { items: ['a', 'b'] } as never, { x: { n: 1 } }, { now: 1, id: 'x' });
    expect(resolveForEach('{{inputs.items}}', s).value).toEqual(['a', 'b']);
    expect(resolveForEach('{{steps.x.n}}', s).value).toBeNull();
  });

  it('params keep types for whole-expression strings and see item/index', () => {
    const s = itemScope(runScope(r, { target: 20 }, {}, { now: 1, id: 'x' }), { name: 'kettle' }, 2);
    expect(resolveWith({ left: '{{inputs.target}}', text: 'Item {{index}}: {{item.name}}', n: 3, nested: ['{{item}}'] }, s).value)
      .toEqual({ left: 20, text: 'Item 2: kettle', n: 3, nested: [{ name: 'kettle' }] });
  });
});

describe('registry', () => {
  it('has a handler for every code kind in the catalog', () => {
    expect(Object.keys(CODE_STEPS).sort()).toEqual([...CODE_KINDS].sort());
    for (const k of CODE_KINDS) expect(stepHandler(k)).toBeTypeOf('function');
  });

  it('registers act kinds and restores the previous handler', async () => {
    expect(stepHandler('act.click')).toBeUndefined();
    const undo = registerStep('act.click', async () => ok({ clicked: true }));
    expect(await stepHandler('act.click')!({}, {} as never)).toEqual({ ok: true, value: { clicked: true } });
    undo();
    expect(stepHandler('act.click')).toBeUndefined();
    const undoCode = registerStep('code.notify', async () => ok('fake'));
    undoCode();
    expect(stepHandler('code.notify')).toBe(CODE_STEPS['code.notify']);
  });

  it('refuses AI kinds and kinds outside the catalog', () => {
    expect(() => registerStep('ai.extract', async () => ok(1))).toThrow();
    expect(() => registerStep('code.exec', async () => ok(1))).toThrow();
    expect(() => registerStep('__proto__', async () => ok(1))).toThrow();
  });

  it('registerSteps adds a whole set (e.g. every act kind) and undoes it in one call', () => {
    const undo = registerSteps({ 'act.open': async () => ok({}), 'act.click': async () => ok({}) });
    expect(stepHandler('act.open')).toBeTypeOf('function');
    expect(stepHandler('act.click')).toBeTypeOf('function');
    undo();
    expect(stepHandler('act.open')).toBeUndefined();
    expect(stepHandler('act.click')).toBeUndefined();
  });

  it('registerSteps registers nothing when one kind is refused', () => {
    expect(() => registerSteps({ 'act.open': async () => ok({}), 'ai.extract': async () => ok({}) })).toThrow();
    expect(stepHandler('act.open')).toBeUndefined();
  });
});

describe('ledger', () => {
  const e = (i: number): LedgerEntry => ({
    runId: 'r', recipeId: 'x', recipeVersion: '1.0.0', stepId: `s${i}`, at: i, kind: 'code.template', level: 'code',
    attempt: 1, reason: 'ok', ms: 0, leftDevice: false,
  });

  it('pushRing keeps the newest items', () => {
    expect(pushRing([1, 2, 3], [4, 5], 4)).toEqual([2, 3, 4, 5]);
    expect(pushRing([1], [2], 4)).toEqual([1, 2]);
  });

  it('memoryLedger is a ring buffer of 1,000 entries by default', async () => {
    const l = memoryLedger();
    for (let i = 0; i < LEDGER_LIMIT + 5; i++) await l.write(e(i));
    expect(l.entries).toHaveLength(LEDGER_LIMIT);
    expect(l.entries[0]!.stepId).toBe('s5');
  });
});
