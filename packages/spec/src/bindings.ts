import { z } from 'zod';
import { LevelSchema } from './errors';
import { JsonSchema } from './json';
import { FingerprintSchema, IdSchema, LocatorSchema } from './targets';

export const RULE_ATTRS = ['text', 'content', 'value', 'href', 'aria-label', 'title'] as const;
export const RULE_PARSERS = ['text', 'number', 'price', 'date', 'present', 'match'] as const;
export const RuleParseSchema = z.enum(RULE_PARSERS);

/** A data rule reads one field from HTML (L0 replacement for a compilable AI step). */
export const RuleSchema = z.object({
  field: z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]{0,63}$/),
  from: z.union([
    z.object({ css: z.string().min(1).max(500), attr: z.enum(RULE_ATTRS).optional(), nth: z.number().int().nonnegative().optional() }).strict(),
    // Safety of the pattern itself (no backrefs, no nested quantifiers) is validator rule 14.
    z.object({ textPattern: z.string().min(1).max(200), group: z.number().int().nonnegative().optional() }).strict(),
  ]),
  parse: RuleParseSchema,
  match: z.array(z.string().min(1).max(100)).min(1).max(30).optional(),
  trim: z.number().int().positive().optional(),
}).strict().refine((r) => r.parse !== 'match' || (r.match?.length ?? 0) > 0, { message: "parse 'match' needs a match list", path: ['match'] });
export type Rule = z.infer<typeof RuleSchema>;

export const BindingDefSchema = z.object({
  id: IdSchema,
  purpose: z.string().min(1).max(200),
  page: z.string().min(1).max(500),
  kind: z.enum(['fields', 'targets']),
  fields: z.array(z.object({
    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,31}$/),
    description: z.string().min(1).max(200),
    parse: RuleParseSchema,
    required: z.boolean(),
  }).strict()).min(1).max(30).optional(),
  targets: z.array(IdSchema).min(1).max(30).optional(),
  formOnly: z.boolean().optional(),
}).strict().superRefine((b, ctx) => {
  if (b.kind === 'fields' && !b.fields) ctx.addIssue({ code: 'custom', path: ['fields'], message: "kind 'fields' needs fields" });
  if (b.kind === 'targets' && !b.targets) ctx.addIssue({ code: 'custom', path: ['targets'], message: "kind 'targets' needs targets" });
});
export type BindingDef = z.infer<typeof BindingDefSchema>;

const bindingBase = z.object({
  recipeId: z.string(),
  recipeVersion: z.string(),
  bindingId: IdSchema,
  url: z.string(),
  rules: z.array(RuleSchema).optional(),
  locators: z.record(IdSchema, z.object({ locator: LocatorSchema, fingerprint: FingerprintSchema }).strict()).optional(),
  createdAt: z.number(),
  createdBy: LevelSchema,
  tested: z.object({ at: z.number(), pageHash: z.string(), values: z.record(JsonSchema).optional() }).strict(),
  status: z.enum(['ok', 'stale']),
  staleCount: z.number().int().nonnegative(),
}).strict();

export const BindingSchema = bindingBase.extend({ previous: bindingBase.optional() }).strict();
export type Binding = z.infer<typeof BindingSchema>;
