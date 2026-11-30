import { z } from 'zod';

/** JSON-Schema subset for AI step output (LLD §2.2). additionalProperties is always false. */
export type OutSchema =
  | { type: 'string'; enum?: string[]; maxLength?: number; format?: 'date' | 'url' | 'email' }
  | { type: 'number'; min?: number; max?: number }
  | { type: 'boolean' }
  | { type: 'array'; items: OutSchema; maxItems?: number }
  | { type: 'object'; properties: Record<string, OutSchema>; required?: string[] };

export const OUT_SCHEMA_MAX_DEPTH = 4;
export const OUT_SCHEMA_MAX_PROPERTIES = 30;
export const OUT_SCHEMA_MAX_ITEMS = 50;

const node: z.ZodType<OutSchema> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('string'),
      enum: z.array(z.string().max(100)).min(1).max(50).optional(),
      maxLength: z.number().int().positive().optional(),
      format: z.enum(['date', 'url', 'email']).optional(),
    }).strict(),
    z.object({ type: z.literal('number'), min: z.number().optional(), max: z.number().optional() }).strict(),
    z.object({ type: z.literal('boolean') }).strict(),
    z.object({ type: z.literal('array'), items: node, maxItems: z.number().int().positive().max(OUT_SCHEMA_MAX_ITEMS).optional() }).strict(),
    z.object({
      type: z.literal('object'),
      properties: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,31}$/), node),
      required: z.array(z.string()).optional(),
    }).strict(),
  ]),
);

/** Scalars have depth 1; arrays and objects add 1 to their deepest child. */
export function outSchemaDepth(s: OutSchema): number {
  if (s.type === 'array') return 1 + outSchemaDepth(s.items);
  if (s.type === 'object') return 1 + Math.max(0, ...Object.values(s.properties).map(outSchemaDepth));
  return 1;
}

export function countProperties(s: OutSchema): number {
  if (s.type === 'array') return countProperties(s.items);
  if (s.type === 'object') return Object.values(s.properties).reduce((n, p) => n + 1 + countProperties(p), 0);
  return 0;
}

function checkRequired(s: OutSchema, path: (string | number)[], ctx: z.RefinementCtx): void {
  if (s.type === 'array') return checkRequired(s.items, [...path, 'items'], ctx);
  if (s.type !== 'object') return;
  for (const [i, k] of (s.required ?? []).entries()) {
    if (!Object.hasOwn(s.properties, k)) ctx.addIssue({ code: 'custom', path: [...path, 'required', i], message: `required field "${k}" is not a property` });
  }
  for (const [k, p] of Object.entries(s.properties)) checkRequired(p, [...path, 'properties', k], ctx);
}

export const OutSchemaSchema: z.ZodType<OutSchema> = node.superRefine((s, ctx) => {
  checkRequired(s, [], ctx);
  const depth = outSchemaDepth(s);
  if (depth > OUT_SCHEMA_MAX_DEPTH) ctx.addIssue({ code: 'custom', message: `output schema depth ${depth} exceeds ${OUT_SCHEMA_MAX_DEPTH}` });
  const props = countProperties(s);
  if (props > OUT_SCHEMA_MAX_PROPERTIES) ctx.addIssue({ code: 'custom', message: `output schema has ${props} properties (max ${OUT_SCHEMA_MAX_PROPERTIES})` });
});
