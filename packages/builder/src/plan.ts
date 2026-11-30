import type { PickOutline } from '@once/ai';
import { err, ok, onceError, type OutSchema, type Recording, type Result } from '@once/spec';
import { z } from 'zod';
import { cloudCaller, type BuilderDeps } from './call';
import { buildPlanPrompt } from './prompts/plan';

/** An example page: the outline of the current tab (the runtime Outline fits as is), plus optional visible text. */
export interface PageContext extends PickOutline { text?: string }

export interface BuildInput { description: string; pageContext?: PageContext; recording?: Recording }

const text = (max: number) => z.string().max(max);

/** The model's plan, read at the trust boundary. Mirrors PLAN_OUT. */
export const PlanSchema = z.object({
  title: text(60).min(1),
  summary: text(400),
  kind: z.enum(['watch', 'transform', 'act']),
  trigger: z.enum(['manual', 'schedule', 'page_visit']),
  inputs: z.array(z.object({ key: text(32), label: text(80), kind: z.enum(['text', 'longtext', 'url', 'number', 'select', 'list']) })).max(30),
  targets: z.array(z.object({ key: text(32), description: text(160), role: text(20), commit: z.boolean() })).max(30),
  steps: z.array(z.object({ kind: text(40), does: text(300), target: text(32).nullable().optional() })).min(1).max(40),
  permissions: z.array(text(40)).max(20),
  questions: z.array(text(300)).max(5),
});
export type Plan = z.infer<typeof PlanSchema>;

const s = (maxLength?: number): OutSchema => ({ type: 'string', ...(maxLength && { maxLength }) });
const list = (items: OutSchema, maxItems: number): OutSchema => ({ type: 'array', items, maxItems });

/** Structured output schema for the plan (depth 3, 19 properties). */
export const PLAN_OUT: OutSchema = {
  type: 'object',
  properties: {
    title: s(60),
    summary: s(400),
    kind: { type: 'string', enum: ['watch', 'transform', 'act'] },
    trigger: { type: 'string', enum: ['manual', 'schedule', 'page_visit'] },
    inputs: list({ type: 'object', properties: { key: s(32), label: s(80), kind: { type: 'string', enum: ['text', 'longtext', 'url', 'number', 'select', 'list'] } }, required: ['key', 'label', 'kind'] }, 30),
    targets: list({ type: 'object', properties: { key: s(32), description: s(160), role: s(20), commit: { type: 'boolean' } }, required: ['key', 'description', 'role', 'commit'] }, 30),
    steps: list({ type: 'object', properties: { kind: s(40), does: s(300), target: s(32) }, required: ['kind', 'does'] }, 40),
    permissions: list(s(40), 20),
    questions: list(s(300), 5),
  },
  required: ['title', 'summary', 'kind', 'trigger', 'inputs', 'targets', 'steps', 'permissions', 'questions'],
};

export async function plan(deps: BuilderDeps, input: BuildInput): Promise<Result<Plan>> {
  const ask = cloudCaller(deps, 'plan', 'Plan your recipe from your description');
  const reply = await ask(buildPlanPrompt(input, deps.validate?.minScheduleMinutes), PLAN_OUT);
  if (!reply.ok) return reply;
  const p = PlanSchema.safeParse(reply.value);
  if (!p.success) {
    return err(onceError('VERIFY_FAILED', 'The plan did not match its schema.', { detail: p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }));
  }
  return ok(p.data);
}
