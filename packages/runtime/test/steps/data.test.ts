import { describe, expect, it } from 'vitest';
import type { Json } from '@once/spec';
import { compare } from '../../src/steps/compare';
import { diff, fnv1a, SNAP_TEXT_LIMIT } from '../../src/steps/diff';
import { regex } from '../../src/steps/regex';
import { template } from '../../src/steps/template';
import { envFor, makeCtx } from '../helpers';

const value = (r: { ok: boolean; value?: Json }) => (r.ok ? r.value : undefined);

describe('code.diff', () => {
  it('first run: changed, first, every line added, snapshot saved', async () => {
    const ctx = makeCtx();
    const r = await diff({ key: 'page', text: 'Price 24.99\nIn stock\n\n' }, envFor(ctx));
    expect(value(r)).toEqual({ changed: true, added: ['Price 24.99', 'In stock'], removed: [], first: true });
    expect(ctx.host.data.get('snap:test-recipe:page')).toMatchObject({ hash: fnv1a('Price 24.99\nIn stock\n\n'), text: 'Price 24.99\nIn stock\n\n' });
  });

  it('same text: not changed', async () => {
    const ctx = makeCtx();
    await diff({ key: 'page', text: 'a\nb' }, envFor(ctx));
    expect(value(await diff({ key: 'page', text: 'a\nb' }, envFor(ctx)))).toEqual({ changed: false, added: [], removed: [], first: false });
  });

  it('reports added and removed lines, counting duplicates', async () => {
    const ctx = makeCtx();
    await diff({ key: 'k', text: 'Price 24.99\nIn stock\nx\nx' }, envFor(ctx));
    const r = await diff({ key: 'k', text: 'Price 19.99\nIn stock\nx\nNew colour' }, envFor(ctx));
    expect(value(r)).toEqual({ changed: true, added: ['Price 19.99', 'New colour'], removed: ['Price 24.99', 'x'], first: false });
  });

  it('a moved line changes the hash but adds and removes nothing', async () => {
    const ctx = makeCtx();
    await diff({ key: 'k', text: 'a\nb' }, envFor(ctx));
    expect(value(await diff({ key: 'k', text: 'b\na' }, envFor(ctx)))).toEqual({ changed: true, added: [], removed: [], first: false });
  });

  it('keys are per recipe and per key', async () => {
    const ctx = makeCtx();
    await diff({ key: 'one', text: 'a' }, envFor(ctx));
    expect(value(await diff({ key: 'two', text: 'a' }, envFor(ctx)))).toMatchObject({ first: true });
    expect([...ctx.host.data.keys()]).toEqual(['snap:test-recipe:one', 'snap:test-recipe:two']);
  });

  it('caps the stored text but detects changes past the cap', async () => {
    const ctx = makeCtx();
    const base = 'x'.repeat(SNAP_TEXT_LIMIT);
    await diff({ key: 'k', text: `${base}tail one` }, envFor(ctx));
    expect((ctx.host.data.get('snap:test-recipe:k') as { text: string }).text.length).toBe(SNAP_TEXT_LIMIT);
    expect(value(await diff({ key: 'k', text: `${base}tail two` }, envFor(ctx)))).toMatchObject({ changed: true });
  });

  it('treats a corrupt snapshot as a first run and rejects bad keys', async () => {
    const ctx = makeCtx();
    ctx.host.data.set('snap:test-recipe:k', 'garbage');
    expect(value(await diff({ key: 'k', text: 'a' }, envFor(ctx)))).toMatchObject({ first: true });
    expect(await diff({ key: '', text: 'a' }, envFor(ctx))).toMatchObject({ ok: false });
  });
});

describe('code.compare', () => {
  const cases: [Json, string, Json, boolean][] = [
    [19.99, 'lt', 20, true], [20, 'lt', 20, false], [20, 'lte', 20, true], ['24.99', 'gt', 20, true],
    [5, 'gte', 6, false], [3, 'eq', '3', true], ['abc', 'eq', 'abc', true], ['abc', 'ne', 'ABC', true],
    [{ a: 1 }, 'eq', { a: 1 }, true], [null, 'eq', null, true], [true, 'eq', false, false],
    ['Blue Kettle in stock', 'contains', 'IN STOCK', true], [['a', 'b'], 'contains', 'b', true], [[1, 2], 'contains', '2', true],
    [['a'], 'contains', 'c', false], ['abc', 'contains', 'x', false],
  ];
  it.each(cases)('%j %s %j → %s', async (left, op, right, result) => {
    expect(await compare({ left, op, right }, envFor(makeCtx()))).toEqual({ ok: true, value: { result } });
  });

  it('ordering needs two numbers (a missing price is an error, not "no alert")', async () => {
    for (const [left, right] of [[null, 20], ['$24.99', 20], [5, 'abc'], [true, 1]] as [Json, Json][]) {
      expect(await compare({ left, op: 'lt', right }, envFor(makeCtx()))).toMatchObject({ ok: false, error: { code: 'STEP_FAILED' } });
    }
  });

  it('rejects an unknown op', async () => {
    expect(await compare({ left: 1, op: 'like', right: 1 }, envFor(makeCtx()))).toMatchObject({ ok: false });
  });
});

describe('code.template', () => {
  it('returns its text as a string', async () => {
    expect(await template({ text: 'Now 24.99' }, envFor(makeCtx()))).toEqual({ ok: true, value: { text: 'Now 24.99' } });
    expect(await template({ text: 42 }, envFor(makeCtx()))).toEqual({ ok: true, value: { text: '42' } });
    expect(await template({ text: { a: 1 } }, envFor(makeCtx()))).toEqual({ ok: true, value: { text: '{"a":1}' } });
  });
});

describe('code.regex', () => {
  const run = (p: Record<string, Json>) => regex(p, envFor(makeCtx()));

  it('returns whole matches without groups', async () => {
    expect(await run({ text: 'a1 b22 c333', pattern: '\\d+' })).toEqual({ ok: true, value: { matches: ['1', '22', '333'] } });
  });
  it('returns the first group when there is one', async () => {
    expect(await run({ text: 'Order #123, order #456', pattern: 'order #(\\d+)', flags: 'i' })).toEqual({ ok: true, value: { matches: ['123', '456'] } });
  });
  it('returns [] when nothing matches', async () => {
    expect(await run({ text: 'abc', pattern: '\\d' })).toEqual({ ok: true, value: { matches: [] } });
  });
  it('stops at 100 matches', async () => {
    const r = await run({ text: 'a'.repeat(500), pattern: 'a' });
    expect(r.ok && (r.value as { matches: string[] }).matches.length).toBe(100);
  });
  it('refuses unsafe patterns and bad flags', async () => {
    expect(await run({ text: 'aaaa', pattern: '(a+)+$' })).toMatchObject({ ok: false });
    expect(await run({ text: 'abab', pattern: '(ab)\\1' })).toMatchObject({ ok: false });
    expect(await run({ text: 'a', pattern: 'a', flags: 'gy' })).toMatchObject({ ok: false });
  });
});
