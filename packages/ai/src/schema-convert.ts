import type { OutSchema } from '@once/spec';

export type JsonSchemaNode =
  | { type: 'string'; enum?: string[]; maxLength?: number; format?: 'date' | 'uri' | 'email' }
  | { type: 'number'; minimum?: number; maximum?: number }
  | { type: 'boolean' }
  | { type: 'array'; items: JsonSchemaNode; maxItems?: number }
  | { type: 'object'; properties: Record<string, JsonSchemaNode>; required?: string[]; additionalProperties: false };

/** OutSchema → JSON Schema, for the prompt text and Chrome's `responseConstraint` (LLD §9.4). */
export function toJsonSchema(s: OutSchema): JsonSchemaNode {
  switch (s.type) {
    case 'string':
      return {
        type: 'string',
        ...(s.enum && { enum: s.enum }),
        ...(s.maxLength !== undefined && { maxLength: s.maxLength }),
        // JSON Schema calls it 'uri'.
        ...(s.format && { format: s.format === 'url' ? 'uri' : s.format }),
      };
    case 'number':
      return {
        type: 'number',
        ...(s.min !== undefined && { minimum: s.min }),
        ...(s.max !== undefined && { maximum: s.max }),
      };
    case 'boolean':
      return { type: 'boolean' };
    case 'array':
      return { type: 'array', items: toJsonSchema(s.items), ...(s.maxItems !== undefined && { maxItems: s.maxItems }) };
    case 'object':
      return {
        type: 'object',
        properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)])),
        ...(s.required && { required: s.required }),
        additionalProperties: false,
      };
  }
}

/**
 * The slice of Firebase's `Schema` static builder that we use. The Firebase client passes the real `Schema`
 * class, so this file stays SDK-free (only firebase-client.ts may import firebase/ai).
 */
export interface SchemaBuilder<S> {
  string(p?: { description?: string }): S;
  enumString(p: { enum: string[] }): S;
  number(p?: { minimum?: number; maximum?: number }): S;
  boolean(): S;
  array(p: { items: S; maxItems?: number }): S;
  object(p: { properties: Record<string, S>; optionalProperties?: string[] }): S;
}

// The Gemini Developer API rejects string formats other than 'enum' and 'date-time', so formats go into the
// description; maxLength has no Firebase field. The verifier enforces both. [VERIFY mapping]
const FORMAT_HINT = { date: 'date as YYYY-MM-DD', url: 'absolute URL', email: 'email address' } as const;

/** OutSchema → Firebase `Schema`, for cloud `responseSchema` (LLD §9.4). */
export function toFirebaseSchema<S>(s: OutSchema, b: SchemaBuilder<S>): S {
  switch (s.type) {
    case 'string':
      if (s.enum) return b.enumString({ enum: s.enum });
      return b.string(s.format ? { description: FORMAT_HINT[s.format] } : undefined);
    case 'number':
      return b.number(s.min === undefined && s.max === undefined ? undefined : {
        ...(s.min !== undefined && { minimum: s.min }),
        ...(s.max !== undefined && { maximum: s.max }),
      });
    case 'boolean':
      return b.boolean();
    case 'array':
      return b.array({ items: toFirebaseSchema(s.items, b), ...(s.maxItems !== undefined && { maxItems: s.maxItems }) });
    case 'object': {
      // Firebase objects make every property required unless listed as optional.
      const keys = Object.keys(s.properties);
      const optional = keys.filter((k) => !(s.required ?? []).includes(k));
      return b.object({
        properties: Object.fromEntries(keys.map((k) => [k, toFirebaseSchema(s.properties[k]!, b)])),
        ...(optional.length > 0 && { optionalProperties: optional }),
      });
    }
  }
}
