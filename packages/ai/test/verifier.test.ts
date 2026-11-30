import type { Check, OutSchema } from '@once/spec';
import { describe, expect, it } from 'vitest';
import { select, verifier, verify } from '../src/index';
import { aiStep } from './helpers';

const SRC = 'Blue kettle. Was 1.234,50 now 24.99. In stock. Delivery on 5 March 2026. Contact help@shop.test';

const itemsSchema: OutSchema = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    items: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, price: { type: 'number' } }, required: ['name'] } },
    label: { type: 'string' },
    date: { type: 'string', format: 'date' },
  },
  required: ['title'],
};
const withChecks = (checks: Check[], output: OutSchema = itemsSchema) => aiStep({ output, checks });
const failuresOf = (out: unknown, checks: Check[], src = SRC, output?: OutSchema) => verify(out, withChecks(checks, output), src).failures;

describe('verify: JSON and schema', () => {
  it('fails non-JSON output first', () => {
    expect(verify(undefined, aiStep(), SRC)).toEqual({ pass: false, failures: [{ check: 'json', detail: 'reply is not valid JSON' }] });
  });

  it('passes output that fits the schema', () => {
    expect(verify({ price: 24.99, inStock: true }, aiStep(), SRC)).toEqual({ pass: true, failures: [] });
    expect(verifier.verify({ price: 24.99, inStock: true }, aiStep(), SRC).pass).toBe(true);
  });

  it.each<[string, OutSchema, unknown, string | undefined, RegExp]>([
    ['wrong root type', { type: 'object', properties: {} }, [], undefined, /expected an object, got array/],
    ['string type', { type: 'string' }, 3, undefined, /expected a string/],
    ['string enum', { type: 'string', enum: ['a'] }, 'b', undefined, /not one of a/],
    ['maxLength', { type: 'string', maxLength: 3 }, 'abcd', undefined, /longer than 3/],
    ['date format', { type: 'string', format: 'date' }, '2026-02-30', undefined, /YYYY-MM-DD/],
    ['url format', { type: 'string', format: 'url' }, 'javascript:alert(1)', undefined, /http\(s\) URL/],
    ['email format', { type: 'string', format: 'email' }, 'nope', undefined, /email/],
    ['number type', { type: 'number' }, '24.99', undefined, /expected a number/],
    ['NaN-like', { type: 'number' }, null, undefined, /expected a number, got null/],
    ['number min', { type: 'number', min: 0 }, -1, undefined, /below 0/],
    ['number max', { type: 'number', max: 10 }, 11, undefined, /above 10/],
    ['boolean', { type: 'boolean' }, 'true', undefined, /expected a boolean/],
    ['array type', { type: 'array', items: { type: 'string' } }, 'a', undefined, /expected an array/],
    ['maxItems', { type: 'array', items: { type: 'string' }, maxItems: 1 }, ['a', 'b'], undefined, /more than 1/],
    ['array item', { type: 'array', items: { type: 'number' } }, [1, 'x'], '1', /expected a number/],
    ['required property', { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, {}, 'a', /required property is missing/],
    ['required null', { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, { a: null }, 'a', /required property is missing/],
    ['extra property', { type: 'object', properties: {} }, { a: 1 }, 'a', /unexpected property/],
    ['nested path', itemsSchema, { title: 't', items: [{ name: 'a' }, { name: 'b', price: 'x' }] }, 'items.1.price', /expected a number/],
  ])('schema fail: %s', (_, schema, out, field, detail) => {
    const v = verify(out, aiStep({ output: schema }), SRC);
    expect(v.pass).toBe(false);
    expect(v.failures[0]).toMatchObject({ check: 'schema', ...(field && { field }) });
    expect(v.failures[0]!.detail).toMatch(detail);
  });

  it.each<[string, OutSchema, unknown]>([
    ['date', { type: 'string', format: 'date' }, '2026-03-05'],
    ['url', { type: 'string', format: 'url' }, 'http://localhost:5174/demo/shop'],
    ['email', { type: 'string', format: 'email' }, 'help@shop.test'],
    ['optional null and absent', itemsSchema, { title: 't', label: null }],
    ['empty array', itemsSchema, { title: 't', items: [] }],
  ])('schema pass: %s', (_, schema, out) => expect(verify(out, aiStep({ output: schema }), SRC).pass).toBe(true));

  it('skips declared checks when the schema fails', () => {
    const v = verify({ title: 5 }, withChecks([{ type: 'required', fields: ['label'] }]), SRC);
    expect(v.failures.map((f) => f.check)).toEqual(['schema']);
  });
});

describe('verify: declared checks', () => {
  it('required: pass and fail, with * paths', () => {
    expect(failuresOf({ title: 'Kettle', items: [{ name: 'a' }] }, [{ type: 'required', fields: ['title', 'items.*.name'] }])).toEqual([]);
    expect(failuresOf({ title: ' ', items: [{ name: 'a' }, { name: '' }] }, [{ type: 'required', fields: ['title', 'items.*.name', 'label'] }])).toEqual([
      { check: 'required', field: 'title', detail: 'missing or empty' },
      { check: 'required', field: 'items.1.name', detail: 'missing or empty' },
      { check: 'required', field: 'label', detail: 'missing or empty' },
    ]);
    expect(failuresOf({ title: 't' }, [{ type: 'required', fields: ['items'] }])).toHaveLength(1);
    expect(failuresOf({ title: 't', items: [] }, [{ type: 'required', fields: ['items'] }])).toHaveLength(1);
  });

  it('required: 0 and false are values, not missing', () => {
    const schema: OutSchema = { type: 'object', properties: { n: { type: 'number' }, b: { type: 'boolean' } } };
    expect(failuresOf({ n: 0, b: false }, [{ type: 'required', fields: ['n', 'b'] }], SRC, schema)).toEqual([]);
  });

  it('grounded: strings, numbers in other formats, ISO dates, arrays', () => {
    const ok = { title: 'BLUE KETTLE', items: [{ name: 'kettle', price: 1234.5 }, { name: 'blue', price: 24.99 }], date: '2026-03-05' };
    expect(failuresOf(ok, [{ type: 'grounded', fields: ['title', 'items.*.price', 'items.*.name', 'date'] }])).toEqual([]);
    const bad = { title: 'Red kettle', items: [{ name: 'kettle', price: 19.99 }], date: '2026-03-06' };
    expect(failuresOf(bad, [{ type: 'grounded', fields: ['title', 'items.*.price', 'date'] }])).toEqual([
      { check: 'grounded', field: 'title', detail: '"Red kettle" is not in the source text' },
      { check: 'grounded', field: 'items.0.price', detail: '19.99 is not in the source text' },
      { check: 'grounded', field: 'date', detail: '"2026-03-06" is not in the source text' },
    ]);
  });

  it('grounded: whole arrays at a path, numbers as strings, and nulls skipped', () => {
    const schema: OutSchema = { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } }, total: { type: 'string' } } };
    expect(failuresOf({ tags: ['blue', 'stock'], total: '1234.50' }, [{ type: 'grounded', fields: ['tags', 'total'] }], SRC, schema)).toEqual([]);
    expect(failuresOf({ tags: ['blue', 'green'], total: null }, [{ type: 'grounded', fields: ['tags', 'total'] }], SRC, schema)).toHaveLength(1);
  });

  it('enum: pass and fail', () => {
    expect(failuresOf({ title: 't', label: 'bill' }, [{ type: 'enum', field: 'label', values: ['bill', 'personal'] }])).toEqual([]);
    expect(failuresOf({ title: 't', label: 'Bill' }, [{ type: 'enum', field: 'label', values: ['bill', 'personal'] }])).toEqual([
      { check: 'enum', field: 'label', detail: '"Bill" is not one of bill, personal' },
    ]);
    expect(failuresOf({ title: 't', items: [{ name: 'a' }, { name: 'z' }] }, [{ type: 'enum', field: 'items.*.name', values: ['a'] }])).toHaveLength(1);
  });

  it('length: strings and arrays, min and max', () => {
    expect(failuresOf({ title: 'abc', items: [{ name: 'a' }] }, [{ type: 'length', field: 'title', min: 1, max: 3 }, { type: 'length', field: 'items', max: 1 }])).toEqual([]);
    expect(failuresOf({ title: 'abcd' }, [{ type: 'length', field: 'title', max: 3 }])).toEqual([{ check: 'length', field: 'title', detail: 'length 4 is above 3' }]);
    expect(failuresOf({ title: '' }, [{ type: 'length', field: 'title', min: 1 }])).toEqual([{ check: 'length', field: 'title', detail: 'length 0 is below 1' }]);
    expect(failuresOf({ title: 't', items: [] }, [{ type: 'length', field: 'items', min: 1 }])).toHaveLength(1);
  });

  it('pattern: pass, fail, and a pattern that does not compile', () => {
    expect(failuresOf({ title: 'A-1029' }, [{ type: 'pattern', field: 'title', regex: '^[A-Z]-\\d{4}$' }])).toEqual([]);
    expect(failuresOf({ title: 'A-10' }, [{ type: 'pattern', field: 'title', regex: '^[A-Z]-\\d{4}$' }])).toEqual([
      { check: 'pattern', field: 'title', detail: '"A-10" does not match the pattern' },
    ]);
    expect(failuresOf({ title: 'x' }, [{ type: 'pattern', field: 'title', regex: '(' }])).toEqual([
      { check: 'pattern', field: 'title', detail: 'pattern does not compile' },
    ]);
  });

  it('agree: compares with the second run when given, skips otherwise', () => {
    const step = withChecks([{ type: 'agree', fields: ['title', 'items.*.price'] }]);
    const a = { title: 'Blue Kettle', items: [{ name: 'x', price: 24.99 }] };
    expect(verify(a, step, SRC).pass).toBe(true);
    expect(verify(a, step, SRC, { second: { title: 'blue kettle!', items: [{ name: 'y', price: 24.991 }] } }).pass).toBe(true);
    expect(verify(a, step, SRC, { second: { title: 'Kettle', items: [{ name: 'x', price: 24.99 }] } }).failures).toEqual([
      { check: 'agree', field: 'title', detail: 'the second run gave a different answer' },
    ]);
    expect(verify(a, step, SRC, { second: { title: 'Blue Kettle', items: [] } }).failures).toHaveLength(1);
  });

  it('not_equal_input: fails when the output repeats the input', () => {
    const src = 'Send me the report now!';
    expect(failuresOf({ title: 'Could you please send me the report?' }, [{ type: 'not_equal_input', field: 'title' }], src)).toEqual([]);
    expect(failuresOf({ title: 'send me the report now' }, [{ type: 'not_equal_input', field: 'title' }], src)).toEqual([
      { check: 'not_equal_input', field: 'title', detail: 'output repeats the input unchanged' },
    ]);
  });

  it('language: pass and fail', () => {
    const en = 'Thank you for your message, we will reply as soon as we can.';
    const es = 'Gracias por su mensaje, le responderemos lo antes posible.';
    expect(failuresOf({ title: en }, [{ type: 'language', field: 'title', lang: 'en' }])).toEqual([]);
    expect(failuresOf({ title: es }, [{ type: 'language', field: 'title', lang: 'es' }])).toEqual([]);
    expect(failuresOf({ title: es }, [{ type: 'language', field: 'title', lang: 'en' }])).toEqual([
      { check: 'language', field: 'title', detail: 'text is not in language "en"' },
    ]);
    expect(failuresOf({ title: en }, [{ type: 'language', field: 'title', lang: 'ja' }])).toHaveLength(1);
  });

  it('runs declared checks in order and reports every failure', () => {
    const v = verify({ title: '' }, withChecks([
      { type: 'length', field: 'title', min: 1 },
      { type: 'required', fields: ['title'] },
    ]), SRC);
    expect(v.pass).toBe(false);
    expect(v.failures.map((f) => f.check)).toEqual(['length', 'required']);
  });

  it('works on the price-stock-alert step (LLD §2.5)', () => {
    const step = aiStep({ checks: [{ type: 'grounded', fields: ['price'] }] });
    expect(verify({ price: 24.99, inStock: true }, step, 'Blue kettle ... Now 24.99 ... In stock').pass).toBe(true);
    expect(verify({ price: 21.99, inStock: true }, step, 'Blue kettle ... Now 24.99 ... In stock').pass).toBe(false);
  });
});

describe('select', () => {
  const v = { a: { b: [{ c: 1 }, { c: 2 }, {}] }, list: [[1, 2], [3]] };
  it.each<[string, unknown]>([
    ['a.b.*.c', [{ path: 'a.b.0.c', value: 1 }, { path: 'a.b.1.c', value: 2 }, { path: 'a.b.2.c', value: undefined }]],
    ['a.b.1.c', [{ path: 'a.b.1.c', value: 2 }]],
    ['list.*.*', [{ path: 'list.0.0', value: 1 }, { path: 'list.0.1', value: 2 }, { path: 'list.1.0', value: 3 }]],
    ['missing.*', [{ path: 'missing.*', value: undefined }]],
    ['a.x', [{ path: 'a.x', value: undefined }]],
  ])('%s', (path, want) => expect(select(v, path)).toEqual(want));

  it('does not read inherited properties', () => {
    expect(select({}, 'constructor')).toEqual([{ path: 'constructor', value: undefined }]);
  });
});
