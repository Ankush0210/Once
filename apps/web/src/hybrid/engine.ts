// Hybrid demo engine: the big cloud model builds an automation once; Gemini Nano runs it locally, many times.
// Uses the real packages: @once/builder (L2 build + validator repair), @once/ai router + verifier (L1 → retry → L2 ladder).
import {
  createQuotaStore, createRouter, memoryConsentStore, normText, select, verifier,
  type AIClient, type BuiltPrompt, type Failure, type Policy, type QuotaStore, type Router, type StepOutcome, type Verifier,
} from '@once/ai';
import { createBuilder } from '@once/builder';
import { resolve, toText, type AIStep, type Json, type Recipe, type Result, type Step, type TemplateScope } from '@once/spec';
import { DEMO_VALIDATE } from './demo-origin';

export interface HybridDeps {
  /** Gemini Nano on device (FirebaseAIClient L1). */
  device: AIClient;
  /** Cloud model for run-time fallback (FirebaseAIClient L2, policy.cloudModel). */
  cloud: AIClient;
  /** Cloud model for building (FirebaseAIClient L2, policy.builderModel). */
  builderCloud: AIClient;
  policy: Policy;
  online?: () => boolean;
  now?: () => number;
  /** Shared cloud quota (LLD §14.6); a fresh in-memory one when left out. */
  quota?: QuotaStore;
}

export interface BuildReport {
  recipe: Recipe;
  ms: number;
  planTitle: string;
}

const isAI = (s: Step): s is AIStep => s.kind.startsWith('ai.');

/**
 * Passes every call through to `client` and reports each prompt it sends first, so the ledger can count real
 * cloud calls and record the full data part of each prompt (the router's `sentPreview` keeps only 500 chars).
 */
export function recordingClient(client: AIClient, onSend: (p: BuiltPrompt) => void): AIClient {
  return {
    level: client.level,
    available: () => client.available(),
    generate: (p, schema, opts) => { onSend(p); return client.generate(p, schema, opts); },
  };
}

export interface BuildOpts {
  /** Called with the user data of each prompt the builder sends to the cloud (plan, draft, repairs). */
  onSend?: (userText: string) => void;
}

/** Step 1 (cloud, once): description → plan → validated recipe. */
export async function buildAutomation(deps: HybridDeps, description: string, opts: BuildOpts = {}): Promise<Result<BuildReport>> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const builder = createBuilder({
    cloud: opts.onSend ? recordingClient(deps.builderCloud, (p) => opts.onSend!(p.userText)) : deps.builderCloud,
    quota: deps.quota ?? createQuotaStore({ limits: () => deps.policy.quotas }),
    consent: async () => true, // the creator pressed "Build with cloud"; the page shows what is sent
    validate: { allowLocalhost: DEMO_VALIDATE.allowLocalhost, minScheduleMinutes: deps.policy.minScheduleMinutes },
  });
  const plan = await builder.plan({ description });
  if (!plan.ok) return plan;
  const drafted = await builder.draft(plan.value, { description });
  if (!drafted.ok) return { ok: false, error: { code: drafted.error.code, message: describeDraftError(drafted.error) } };
  if (!drafted.value.steps.some(isAI)) {
    return { ok: false, error: { code: 'INVALID_RECIPE', message: 'The built recipe has no AI step to run on device. Describe a task that needs judgment (extract, classify, rewrite, summarize).' } };
  }
  return { ok: true, value: { recipe: drafted.value, ms: now() - t0, planTitle: plan.value.title } };
}

function describeDraftError(e: { message: string; issues?: { rule: number; path: string; message: string }[] }): string {
  const issues = (e.issues ?? []).slice(0, 5).map((i) => `rule ${i.rule} at ${i.path}: ${i.message}`).join('; ');
  return issues ? `${e.message} (${issues})` : e.message;
}

/** The input the user's text goes into: the first text-like input, else the first input. */
export function textInputKey(recipe: Recipe): string | undefined {
  const text = recipe.inputs.find((i) => i.kind === 'longtext' || i.kind === 'text');
  return (text ?? recipe.inputs[0])?.key;
}

export interface StepRecord {
  stepId: string;
  kind: string;
  /** 'code' for code steps (L0), or the router's level for AI steps. */
  level: 'code' | 'L0' | 'L1' | 'L2' | 'none';
  attempt?: number;
  ms: number;
  ok: boolean;
  reason: string;
  verdict?: 'pass' | 'fail';
  failedChecks?: string[];
  leftDevice: boolean;
  /** Exactly what of the user's data went to the cloud (each prompt's full userText), when anything did. */
  sent?: string;
  output?: Json;
}

export interface RunReport {
  runId: string;
  ok: boolean;
  ms: number;
  steps: StepRecord[];
  calls: { L1: number; L2: number };
}

/** Code steps that read text get the pasted text, so the demo needs no page or tab. */
const TEXT_SOURCES = new Set(['code.read_selection', 'code.read_page', 'code.fetch_page']);

export interface DemoRouterOpts {
  /** Asks before each cloud send with exactly what is sent (before quota or the L2 count); without it, `allowCloud` is standing consent. */
  confirm?: (req: { preview: string; reason: string }) => Promise<boolean>;
  /** Called with the full userText of every prompt sent to the cloud. */
  onSend?: (userText: string) => void;
  /**
   * The person's own text (e.g. the pasted message). A step input often wraps it ("Tone: …\nMessage:\n…"), so the
   * stock not_equal_input check never sees a model that hands the message back unchanged; this one also does.
   */
  rawInputs?: string[];
}

/** The stock verifier, plus not_equal_input against each raw input, not only the whole step input. */
export function echoAwareVerifier(rawInputs: string[]): Verifier {
  const raws = rawInputs.map(normText).filter(Boolean);
  return {
    verify(output, step, source, opts) {
      const v = verifier.verify(output, step, source, opts);
      const extra: Failure[] = [];
      for (const c of step.checks) {
        if (c.type !== 'not_equal_input') continue;
        for (const p of select(output, c.field)) {
          if (typeof p.value !== 'string' || !raws.includes(normText(p.value))) continue;
          if (v.failures.some((f) => f.check === 'not_equal_input' && f.field === p.path)) continue;
          extra.push({ check: 'not_equal_input', field: p.path, detail: 'output repeats the input unchanged' });
        }
      }
      return extra.length ? { pass: false, failures: [...v.failures, ...extra] } : v;
    },
  };
}

/**
 * The real @once/ai router for this page: L1 Nano first (with one retry), L2 only when `allowCloud`.
 * `allowCloud` is the person's standing choice for this automation, so no dialog is shown during runs;
 * the ledger records exactly what was sent (through `onSend`).
 */
export function createDemoRouter(deps: HybridDeps, recipeId: string, allowCloud: boolean, opts: DemoRouterOpts = {}): Router {
  return createRouter({
    device: deps.device,
    cloud: opts.onSend ? recordingClient(deps.cloud, (p) => opts.onSend!(p.userText)) : deps.cloud,
    verifier: opts.rawInputs?.length ? echoAwareVerifier(opts.rawInputs) : verifier,
    policy: () => deps.policy,
    consent: {
      store: memoryConsentStore({ [recipeId]: { run: allowCloud ? (opts.confirm ? 'ask' : 'always') : 'never' } }),
      ask: opts.confirm ? async (r) => ({ ok: await opts.confirm!({ preview: r.preview, reason: r.reason }) }) : async () => ({ ok: allowCloud }),
    },
    online: deps.online ?? (() => true),
    quota: deps.quota ?? createQuotaStore({ limits: () => deps.policy.quotas }),
    queue: async () => {},
    rules: {
      apply: () => ({ ok: false, error: { code: 'STEP_FAILED', message: 'no binding in the demo' } }),
      parseDoc: (html) => new DOMParser().parseFromString(html, 'text/html'),
    },
  });
}

/** Step 2 (device, every time): run the recipe on one input through the real router. */
export async function runAutomation(
  deps: HybridDeps,
  recipe: Recipe,
  text: string,
  opts: { allowCloud: boolean; runId: string; inputs?: Record<string, Json>; confirm?: DemoRouterOpts['confirm'] },
): Promise<RunReport> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const sentLog: string[] = [];
  const router = createDemoRouter(deps, recipe.id, opts.allowCloud, { onSend: (t) => sentLog.push(t), rawInputs: [text], ...(opts.confirm && { confirm: opts.confirm }) });

  const key = textInputKey(recipe);
  const inputs: Record<string, Json> = {};
  for (const i of recipe.inputs) if (i.default !== undefined) inputs[i.key] = i.default;
  Object.assign(inputs, opts.inputs);
  if (key) inputs[key] = text;
  const scope: TemplateScope = { inputs, steps: {}, run: { now: now(), id: opts.runId } };
  const resolveText = (t: string) => toText(resolve(t, scope).value);

  const steps: StepRecord[] = [];
  const calls = { L1: 0, L2: 0 };
  let ok = true;
  for (const step of recipe.steps) {
    const s0 = now();
    if (step.if && !truthy(resolve(step.if, scope, 'param').value)) {
      steps.push({ stepId: step.id, kind: step.kind, level: 'none', ms: 0, ok: true, reason: 'skipped (condition false)', leftDevice: false });
      continue;
    }
    if (!isAI(step)) {
      const output: Json = TEXT_SOURCES.has(step.kind) ? { text, html: text, title: '', url: '', status: 200 } : { demo: 'not executed' };
      scope.steps![step.id] = output;
      steps.push({
        stepId: step.id, kind: step.kind, level: 'code', ms: now() - s0, ok: true, leftDevice: false, output,
        reason: TEXT_SOURCES.has(step.kind) ? 'code (L0): used the pasted text' : 'code (L0): shown, not executed in this demo',
      });
      continue;
    }
    const sentBefore = sentLog.length;
    const out: StepOutcome = await router.runStep(step, resolveText(step.input), {
      runId: opts.runId,
      mode: 'foreground',
      recipe: { id: recipe.id, permissions: recipe.permissions, cloud: recipe.cloud },
      bindings: {},
      resolve: resolveText,
    });
    calls.L1 += out.calls.L1;
    calls.L2 += out.calls.L2;
    const rec: StepRecord = {
      stepId: step.id, kind: step.kind, ms: now() - s0, attempt: out.attempt,
      // A failure after Nano tries has no final level; it still ran on device.
      level: out.level ?? (out.calls.L2 ? 'L2' : out.calls.L1 ? 'L1' : 'none'),
      ok: out.ok, reason: out.ok ? out.reason : `${out.reason} — ${out.error.message}`, verdict: out.verdict,
      failedChecks: out.failedChecks, leftDevice: out.leftDevice, output: out.ok ? out.value : undefined,
      ...(sentLog.length > sentBefore && { sent: sentLog.slice(sentBefore).join('\n---\n') }),
    };
    steps.push(rec);
    if (!out.ok) { ok = false; break; }
    scope.steps![step.id] = out.value;
  }
  return { runId: opts.runId, ok, ms: now() - t0, steps, calls };
}

function truthy(v: Json): boolean {
  return !(v === null || v === '' || v === false || v === 0 || (Array.isArray(v) && v.length === 0));
}

export interface RunSummary { runs: number; ok: number; onDevice: number; cloudCalls: number; deviceCalls: number; medianMs: number }

export function summarize(reports: RunReport[]): RunSummary {
  const ms = reports.map((r) => r.ms).sort((a, b) => a - b);
  return {
    runs: reports.length,
    ok: reports.filter((r) => r.ok).length,
    onDevice: reports.filter((r) => r.ok && r.calls.L2 === 0 && r.calls.L1 > 0).length,
    cloudCalls: reports.reduce((n, r) => n + r.calls.L2, 0),
    deviceCalls: reports.reduce((n, r) => n + r.calls.L1, 0),
    medianMs: ms.length ? ms[Math.floor(ms.length / 2)]! : 0,
  };
}
