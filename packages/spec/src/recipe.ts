import { z } from 'zod';
import { BindingDefSchema } from './bindings';
import { CategorySchema } from './categories';
import { isPlainObject, JsonSchema } from './json';
import { OutSchemaSchema } from './outschema';
import { PermissionSchema } from './permissions';
import { IdSchema, TargetDefSchema } from './targets';

export const RECIPE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const RecipeIdSchema = z.string().regex(RECIPE_ID_PATTERN, 'must be a kebab slug ^[a-z0-9][a-z0-9-]{2,63}$');
export const SemverSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'must be semver');

export const MAX_STEPS = 40;
export const MAX_TARGETS = 30;
export const MAX_BINDINGS = 5;

// ---- Trigger --------------------------------------------------------------
// Time formats and bounds (HH:MM, monthly day 1..28, minimum interval) are validator rule 10.
const timeOfDay = z.string().max(5);
const scheduleTrigger = z.object({
  type: z.literal('schedule'),
  every: z.object({ minutes: z.number().int() }).strict().optional(),
  dailyAt: timeOfDay.optional(),
  weekly: z.object({ day: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]), at: timeOfDay }).strict().optional(),
  monthly: z.object({ day: z.number().int(), at: timeOfDay }).strict().optional(),
}).strict();

export const TriggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('manual') }).strict(),
  scheduleTrigger,
  z.object({ type: z.literal('page_visit'), urlPatterns: z.array(z.string().min(1).max(500)).min(1).max(20) }).strict(),
]).superRefine((t, ctx) => {
  if (t.type !== 'schedule') return;
  const n = [t.every, t.dailyAt, t.weekly, t.monthly].filter((x) => x !== undefined).length;
  if (n !== 1) ctx.addIssue({ code: 'custom', message: 'schedule needs exactly one of every, dailyAt, weekly, monthly' });
});
export type Trigger = z.infer<typeof TriggerSchema>;

// ---- Inputs ---------------------------------------------------------------
export const InputDefSchema = z.object({
  key: IdSchema,
  label: z.string().min(1).max(80),
  kind: z.enum(['text', 'longtext', 'url', 'number', 'select', 'list']),
  options: z.array(z.string().min(1).max(100)).min(1).max(50).optional(),
  required: z.boolean(),
  default: JsonSchema.optional(),
  scope: z.enum(['install', 'run']),
}).strict().refine((i) => i.kind !== 'select' || i.options !== undefined, { message: "kind 'select' needs options", path: ['options'] });
export type InputDef = z.infer<typeof InputDefSchema>;

// ---- Verifier checks (LLD §6) ----------------------------------------------
const fieldPath = z.string().min(1).max(100);
export const CheckSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('required'), fields: z.array(fieldPath).min(1) }).strict(),
  z.object({ type: z.literal('grounded'), fields: z.array(fieldPath).min(1) }).strict(),
  z.object({ type: z.literal('enum'), field: fieldPath, values: z.array(z.string()).min(1) }).strict(),
  z.object({ type: z.literal('length'), field: fieldPath, min: z.number().int().nonnegative().optional(), max: z.number().int().positive().optional() }).strict(),
  z.object({ type: z.literal('pattern'), field: fieldPath, regex: z.string().min(1).max(200) }).strict(),
  z.object({ type: z.literal('agree'), fields: z.array(fieldPath).min(1) }).strict(),
  z.object({ type: z.literal('not_equal_input'), field: fieldPath }).strict(),
  z.object({ type: z.literal('language'), field: fieldPath, lang: z.string().min(2).max(5) }).strict(),
]);
export type Check = z.infer<typeof CheckSchema>;

// ---- Steps ----------------------------------------------------------------
export const AI_KINDS = ['ai.extract', 'ai.classify', 'ai.rewrite', 'ai.summarize', 'ai.decide', 'ai.generate'] as const;
export type AIKind = (typeof AI_KINDS)[number];
export const ROUTES = ['local_first', 'cloud_first', 'local_only', 'cloud_only'] as const;
export type Route = (typeof ROUTES)[number];
export const RISKS = ['read', 'interact', 'commit'] as const;
export const RiskSchema = z.enum(RISKS);
export type Risk = z.infer<typeof RiskSchema>;

const template = z.string().max(4000);
const params = z.record(JsonSchema);
// Kinds are checked by shape here; whether a kind exists in the catalog is validator rule 4.
const kindOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}\\.[a-z_]{1,40}$`), `must look like ${prefix}.<name>`);

export const CodeStepSchema = z.object({
  id: IdSchema,
  kind: kindOf('code'),
  with: params,
  confirm: z.boolean().optional(),
  if: template.optional(),
  forEach: template.optional(),
}).strict();
export type CodeStep = z.infer<typeof CodeStepSchema>;

export const AIStepSchema = z.object({
  id: IdSchema,
  kind: z.enum(AI_KINDS),
  instruction: z.string().min(1).max(1500),
  input: template,
  image: template.optional(),
  output: OutSchemaSchema,
  examples: z.array(z.object({ input: z.string().max(1200), output: JsonSchema }).strict()).max(3).optional(),
  route: z.enum(ROUTES),
  checks: z.array(CheckSchema).max(12),
  compile: z.object({ binding: IdSchema, source: template }).strict().optional(),
  maxInputChars: z.number().int().positive().optional(),
  if: template.optional(),
  forEach: template.optional(),
}).strict();
export type AIStep = z.infer<typeof AIStepSchema>;

/**
 * An `act.sequence` sub-step: no id, addressed as `<stepId>[i].n`. The schema accepts any kind and a
 * `forEach` so that the validator can report "act-only, not nested" as rule 12 instead of a shape error.
 */
export const ActSubStepSchema = z.object({
  kind: z.string().regex(/^[a-z]+\.[a-z_]{1,40}$/),
  target: IdSchema.optional(),
  with: params.optional(),
  risk: RiskSchema.optional(),
  timeoutMs: z.number().int().positive().max(120_000).optional(),
  if: template.optional(),
  forEach: template.optional(),
}).strict();
export type ActSubStep = z.infer<typeof ActSubStepSchema>;

export const ActStepSchema = z.object({
  id: IdSchema,
  kind: kindOf('act'),
  target: IdSchema.optional(),
  with: params.optional(),
  risk: RiskSchema.optional(),
  timeoutMs: z.number().int().positive().max(120_000).optional(),
  if: template.optional(),
  forEach: template.optional(),
}).strict().superRefine((s, ctx) => {
  if (s.kind !== 'act.sequence') return;
  const r = z.object({ steps: z.array(ActSubStepSchema).min(1).max(MAX_STEPS) }).strict().safeParse(s.with);
  if (!r.success) for (const i of r.error.issues) ctx.addIssue({ code: 'custom', path: ['with', ...i.path], message: i.message });
});
export type ActStep = z.infer<typeof ActStepSchema>;

export type Step = CodeStep | AIStep | ActStep;

function schemaForKind(kind: unknown) {
  if (typeof kind !== 'string') return null;
  if (kind.startsWith('code.')) return CodeStepSchema;
  if (kind.startsWith('ai.')) return AIStepSchema;
  if (kind.startsWith('act.')) return ActStepSchema;
  return null;
}

/** Dispatches on the kind prefix so errors point at the real field instead of a 3-way union failure. */
export const StepSchema: z.ZodType<Step, z.ZodTypeDef, unknown> = z.unknown().transform((v, ctx): Step => {
  const schema = schemaForKind(isPlainObject(v) ? v.kind : undefined);
  if (!schema) {
    ctx.addIssue({ code: 'custom', path: ['kind'], message: 'step kind must start with code., ai. or act.' });
    return z.NEVER;
  }
  const r = schema.safeParse(v);
  if (r.success) return r.data;
  for (const i of r.error.issues) ctx.addIssue({ code: 'custom', path: i.path, message: i.message });
  return z.NEVER;
});

export const isAIStep = (s: Step): s is AIStep => s.kind.startsWith('ai.');
export const isActStep = (s: Step): s is ActStep => s.kind.startsWith('act.');
export const isCodeStep = (s: Step): s is CodeStep => s.kind.startsWith('code.');

/** Sub-steps of an `act.sequence` (empty for every other step). */
export function subStepsOf(s: Step): ActSubStep[] {
  if (s.kind !== 'act.sequence' || !isActStep(s)) return [];
  const steps = s.with?.steps;
  return Array.isArray(steps) ? (steps as unknown as ActSubStep[]) : [];
}

/** Steps counted for the 40-step limit: every top-level step plus every sub-step. */
export const countSteps = (steps: Step[]): number => steps.reduce((n, s) => n + 1 + subStepsOf(s).length, 0);

// ---- Recipe ---------------------------------------------------------------
export const RecipeSchema = z.object({
  specVersion: z.literal(1),
  id: RecipeIdSchema,
  version: SemverSchema,
  author: z.string().max(80).optional(),
  title: z.string().min(1).max(60),
  description: z.string().min(1).max(400),
  kind: z.enum(['watch', 'transform', 'act']),
  category: CategorySchema,
  tags: z.array(z.string().min(1).max(30)).max(5).optional(),
  trigger: TriggerSchema,
  permissions: z.array(PermissionSchema).max(20),
  sites: z.array(z.string().min(1).max(500)).max(20).optional(),
  inputs: z.array(InputDefSchema).max(30),
  targets: z.record(IdSchema, TargetDefSchema).optional(),
  setup: z.object({ bindings: z.array(BindingDefSchema).max(MAX_BINDINGS) }).strict().optional(),
  steps: z.array(StepSchema).min(1).max(MAX_STEPS),
  cloud: z.object({ allow: z.boolean(), reason: z.string().max(200).optional() }).strict().optional(),
}).strict().superRefine((r, ctx) => {
  const n = countSteps(r.steps);
  if (n > MAX_STEPS) ctx.addIssue({ code: 'custom', path: ['steps'], message: `${n} steps including sub-steps (max ${MAX_STEPS})` });
  const t = Object.keys(r.targets ?? {}).length;
  if (t > MAX_TARGETS) ctx.addIssue({ code: 'custom', path: ['targets'], message: `${t} targets (max ${MAX_TARGETS})` });
});
export type Recipe = z.infer<typeof RecipeSchema>;
