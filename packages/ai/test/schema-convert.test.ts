import type { OutSchema } from '@once/spec';
import { describe, expect, it } from 'vitest';
import { toFirebaseSchema, toJsonSchema, type SchemaBuilder } from '../src/index';

// Records builder calls as plain data, the way the real Firebase `Schema` builder would build nodes.
type Node = { kind: string; [k: string]: unknown };
const builder: SchemaBuilder<Node> = {
  string: (p) => ({ kind: 'string', ...p }),
  enumString: (p) => ({ kind: 'enumString', ...p }),
  number: (p) => ({ kind: 'number', ...p }),
  boolean: () => ({ kind: 'boolean' }),
  array: (p) => ({ kind: 'array', ...p }),
  object: (p) => ({ kind: 'object', ...p }),
};

const cases: [string, OutSchema, unknown, Node][] = [
  ['plain string', { type: 'string' }, { type: 'string' }, { kind: 'string' }],
  ['string enum', { type: 'string', enum: ['a', 'b'] }, { type: 'string', enum: ['a', 'b'] }, { kind: 'enumString', enum: ['a', 'b'] }],
  ['string maxLength', { type: 'string', maxLength: 50 }, { type: 'string', maxLength: 50 }, { kind: 'string' }],
  ['string date', { type: 'string', format: 'date' }, { type: 'string', format: 'date' }, { kind: 'string', description: 'date as YYYY-MM-DD' }],
  ['string url', { type: 'string', format: 'url' }, { type: 'string', format: 'uri' }, { kind: 'string', description: 'absolute URL' }],
  ['string email', { type: 'string', format: 'email' }, { type: 'string', format: 'email' }, { kind: 'string', description: 'email address' }],
  ['number', { type: 'number' }, { type: 'number' }, { kind: 'number' }],
  ['number min/max', { type: 'number', min: 0, max: 10 }, { type: 'number', minimum: 0, maximum: 10 }, { kind: 'number', minimum: 0, maximum: 10 }],
  ['number min only', { type: 'number', min: 1 }, { type: 'number', minimum: 1 }, { kind: 'number', minimum: 1 }],
  ['boolean', { type: 'boolean' }, { type: 'boolean' }, { kind: 'boolean' }],
  ['array', { type: 'array', items: { type: 'string' } }, { type: 'array', items: { type: 'string' } }, { kind: 'array', items: { kind: 'string' } }],
  ['array maxItems', { type: 'array', items: { type: 'number' }, maxItems: 5 }, { type: 'array', items: { type: 'number' }, maxItems: 5 },
    { kind: 'array', items: { kind: 'number' }, maxItems: 5 }],
  ['object, all required', { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
    { type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false },
    { kind: 'object', properties: { a: { kind: 'string' } } }],
  ['object, some optional', { type: 'object', properties: { a: { type: 'string' }, b: { type: 'boolean' } }, required: ['a'] },
    { type: 'object', properties: { a: { type: 'string' }, b: { type: 'boolean' } }, required: ['a'], additionalProperties: false },
    { kind: 'object', properties: { a: { kind: 'string' }, b: { kind: 'boolean' } }, optionalProperties: ['b'] }],
  ['object, no required list', { type: 'object', properties: { a: { type: 'number' } } },
    { type: 'object', properties: { a: { type: 'number' } }, additionalProperties: false },
    { kind: 'object', properties: { a: { kind: 'number' } }, optionalProperties: ['a'] }],
];

describe('schema converters', () => {
  it.each(cases)('%s → JSON Schema', (_, s, json) => expect(toJsonSchema(s)).toEqual(json));
  it.each(cases)('%s → Firebase Schema', (_, s, _json, fb) => expect(toFirebaseSchema(s, builder)).toEqual(fb));

  it('converts nested objects in arrays (depth 4)', () => {
    const s: OutSchema = {
      type: 'object',
      properties: { items: { type: 'array', items: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string', enum: ['x'] } } }, required: ['tags'] } } },
      required: ['items'],
    };
    expect(toJsonSchema(s)).toEqual({
      type: 'object', additionalProperties: false, required: ['items'],
      properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['tags'], properties: { tags: { type: 'array', items: { type: 'string', enum: ['x'] } } } } } },
    });
    expect(toFirebaseSchema(s, builder)).toEqual({
      kind: 'object',
      properties: { items: { kind: 'array', items: { kind: 'object', properties: { tags: { kind: 'array', items: { kind: 'enumString', enum: ['x'] } } } } } },
    });
  });

  it('every object node in JSON Schema forbids additional properties', () => {
    const out = JSON.stringify(toJsonSchema({ type: 'array', items: { type: 'object', properties: { a: { type: 'object', properties: {} } } } }));
    expect(out.match(/"additionalProperties":false/g)).toHaveLength(2);
  });
});
