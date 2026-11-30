// The runner (LLD §4.2): validates, then executes steps in order with `if`, `forEach`, side-effect
// confirmation, dry run, the background side-effect block, timeouts, abort, the kill switch and the ledger.
import {
  ImageRefSchema, isActStep, isAIStep, isCodeStep, isSideEffect, onceError, resolve, toText, validateRecipe,
  type CodeStep, type ErrorCode, type Json, type Level, type OnceError, type Step,
} from '@once/spec';
import type { AIRunContext, AIStepEnv, RunContext, RunResult, RunStart, StepEnv, StepResult } from './context';
import type { LedgerEntry } from './ledger';
import { stepHandler } from './registry';
import { itemScope, resolveForEach, resolveIf, resolveText, resolveWith, runScope } from './resolve';
import { fail } from './steps/util';

export const CODE_STEP_TIMEOUT_MS = 15_000;
export const FETCH_TIMEOUT_MS = 20_000;
export const RUN_TIMEOUT_MS = { foreground: 120_000, background: 180_000 } as const;
/** Each forEach item of an act step adds this to the run's time limit. */
export const ACT_ITEM_EXTRA_MS = 30_000;

const STOP_CODES = new Set<ErrorCode>(['TIMEOUT', 'DISABLED', 'CONFIRM_DECLINED', 'CONSENT_DECLINED', 'APPROVAL_EXPIRED']);

function statusOf(code: ErrorCode): RunResult['status'] {
  if (code === 'PAUSED') return 'paused';
  if (code === 'OFFLINE_QUEUED') return 'queued';
  return STOP_CODES.has(code) ? 'stopped' : 'failed';
}

const RANK: Record<Level | 'code', number> = { code: 0, L0: 1, L1: 2, L2: 3 };

/** Plain words for the confirm dialog and the dry-run ledger line. */
function describe(kind: string, p: Record<string, Json>): string {
  const t = (k: string) => toText(p[k] ?? null).slice(0, 80);
  switch (kind) {
    case 'code.make_ics': return `save a calendar file "${t('title')}" on ${t('date')}`;
    case 'code.download_csv': return `save the file "${t('filename')}"`;
    case 'code.copy': return `copy ${toText(p.text ?? null).length} characters to the clipboard`;
    case 'code.close_tabs': return `close ${Array.isArray(p.ids) ? p.ids.length : 'some'} tabs`;
    default: return `run ${kind}`;
  }
}

/**
 * Side effects (and steps marked confirm) never run in the background, are recorded but skipped in a dry
 * run, and otherwise need a yes from the confirm dialog. Returns the result to use instead, or null to go on.
 */
async function gate(step: CodeStep, p: Record<string, Json>, ctx: RunContext): Promise<StepResult | null> {
  if (ctx.mode === 'background') return fail(`${step.kind} has a side effect and never runs in the background`, 'PERMISSION_DENIED');
  const summary = describe(step.kind, p);
  if (ctx.dryRun) return { ok: true, value: { dryRun: true }, dryRun: true, reason: `would ${summary}` };
  let yes = false;
  try {
    yes = await ctx.host.confirm({
      runId: ctx.runId, recipeId: ctx.recipe.id, stepId: step.id, kind: step.kind, summary,
      ...(step.kind === 'code.copy' ? { preview: toText(p.text ?? null).slice(0, 500) } : {}),
    });
  } catch {
    yes = false;   // a broken dialog is a no
  }
  return yes ? null : fail(`you declined: ${summary}`, 'CONFIRM_DECLINED');
}

/** Runs `work` until it settles, the time limit passes or the run is aborted. Throws become STEP_FAILED. */
async function guarded(work: () => Promise<StepResult>, ms: number, ac: AbortController, outer: AbortSignal): Promise<StepResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort = () => {};
  const stop = new Promise<StepResult>((done) => {
    timer = setTimeout(() => { ac.abort(); done(fail(`timed out after ${Math.round(ms / 1000)} s`, 'TIMEOUT')); }, Math.max(0, ms));
    onAbort = () => { ac.abort(); done(fail('run stopped', 'TIMEOUT')); };
    outer.addEventListener('abort', onAbort, { once: true });
  });
  const run = Promise.resolve().then(work).catch((e: unknown) => fail(`step failed: ${e instanceof Error ? e.message : String(e)}`));
  try {
    return await Promise.race([run, stop]);
  } finally {
    clearTimeout(timer);
    outer.removeEventListener('abort', onAbort);
  }
}

interface Exec { r: StepResult; warnings: string[]; inputChars?: number }

async function exec(step: Step, env: StepEnv, ac: AbortController, untilDeadline: number): Promise<Exec> {
  const { ctx } = env;
  if (isAIStep(step)) {
    const input = resolveText(step.input, env.scope);
    const warnings = [...input.warnings];
    const aiCtx: AIRunContext = {
      ...ctx,
      resolve: (t) => { const r = resolveText(t, env.scope); warnings.push(...r.warnings); return r.value; },
    };
    const aiEnv: AIStepEnv = {};
    if (step.image !== undefined) {
      const img = ImageRefSchema.safeParse(resolve(step.image, env.scope, 'param').value);
      if (!img.success) return { r: fail('image is not a JPEG or PNG image'), warnings };
      aiEnv.image = img.data;
    }
    const r = await guarded(() => ctx.ai.runStep(step, input.value, aiCtx, aiEnv), untilDeadline, ac, ctx.signal);
    return { r, warnings, inputChars: input.value.length };
  }
  const handler = ctx.executors?.[step.kind] ?? stepHandler(step.kind);
  if (!handler) return { r: fail(`no executor registered for ${step.kind}`, 'INTERNAL'), warnings: [] };
  const params = resolveWith(step.with, env.scope);
  let confirmed = false;
  if (isCodeStep(step) && (isSideEffect(step) || step.confirm === true)) {
    const stop = await gate(step, params.value, ctx);
    if (stop) return { r: stop, warnings: params.warnings };
    confirmed = true;
  }
  // Act steps bound their own waits (timeoutMs) and may wait on a confirm dialog, so only the run limit applies.
  const limit = isActStep(step) ? untilDeadline
    : Math.min(step.kind === 'code.fetch_page' ? FETCH_TIMEOUT_MS : CODE_STEP_TIMEOUT_MS, untilDeadline);
  const r = await guarded(() => handler(params.value, env), limit, ac, ctx.signal);
  if (confirmed && r.ok && !r.reason) r.reason = `confirmed: ${describe(step.kind, params.value)}`;
  return { r, warnings: params.warnings };
}

/**
 * The level and attempt a step ran at (LLD §4.3: attempt 1 device, 2 device retry, 3 cloud). An AI step that
 * reports no level is read from its model calls; with none it never reached a model ('skipped', attempt 0).
 */
function levelOf(step: Step, r: StepResult): { level: LedgerEntry['level']; attempt: number } {
  if (r.level) return { level: r.level, attempt: r.attempt ?? (r.level === 'L2' ? 3 : 1) };
  if (!isAIStep(step)) return { level: 'code', attempt: r.attempt ?? 1 };
  if (r.calls?.L2) return { level: 'L2', attempt: r.attempt ?? 3 };
  if (r.calls?.L1) return { level: 'L1', attempt: r.attempt ?? Math.min(r.calls.L1, 2) };
  return { level: 'skipped', attempt: 0 };
}

function entry(ctx: RunContext, step: Step, item: number | undefined, at: number, x: Exec): LedgerEntry {
  const { r } = x;
  const ai = isAIStep(step);
  const { level, attempt } = levelOf(step, r);
  const reason = r.reason ?? (r.ok ? 'ok' : r.error.message);
  const e: LedgerEntry = {
    runId: ctx.runId, recipeId: ctx.recipe.id, recipeVersion: ctx.recipe.version, stepId: step.id, item, at,
    kind: step.kind, level, attempt,
    reason: x.warnings.length ? `${reason} (warning: ${x.warnings.join('; ')})` : reason,
    ms: ctx.now() - at,
    verdict: r.verdict ?? (ai ? (r.ok ? 'pass' : 'fail') : undefined), failedChecks: r.failedChecks,
    risk: r.risk, detectedCommit: r.detectedCommit, dryRun: r.dryRun, target: r.target, located: r.located,
    leftDevice: r.leftDevice ?? level === 'L2', sentPreview: r.sentPreview, screenshotId: r.screenshotId,
    inputChars: r.inputChars ?? x.inputChars,
  };
  for (const k of Object.keys(e) as (keyof LedgerEntry)[]) if (e[k] === undefined) delete e[k];
  return e;
}

/** Model calls a step made: exact when the executor reports them, else estimated from level and attempt. */
function callsOf(r: StepResult): { L1: number; L2: number } {
  if (r.calls) return r.calls;
  if (r.level === 'L1') return { L1: r.attempt ?? 1, L2: 0 };
  if (r.level === 'L2') return { L1: 0, L2: 1 };
  return { L1: 0, L2: 0 };
}

/**
 * Runs a recipe. `start` continues a paused run (resumeRun) at its step, forEach item and act.sequence
 * sub-step, with the outputs saved so far; `start.approved` tells the paused op its commit was approved.
 */
export async function runRecipe(ctx: RunContext, start?: RunStart): Promise<RunResult> {
  const t0 = ctx.now();
  const policy = ctx.policy();
  const outputs: Record<string, Json> = { ...start?.outputs };
  const calls = { L1: 0, L2: 0 };
  const levels: Record<string, Level | 'code'> = {};
  const counts = { L0: 0, L1: 0, L2: 0 };
  const staleBefore = new Map(Object.entries(ctx.bindings).map(([id, b]) => [id, b.staleCount]));

  const end = async (status: RunResult['status'], error?: OnceError, report = true): Promise<RunResult> => {
    const staleBindings = Object.entries(ctx.bindings).filter(([id, b]) => b.staleCount > (staleBefore.get(id) ?? 0)).map(([id]) => id);
    const ms = ctx.now() - t0;
    const result: RunResult = { runId: ctx.runId, status, ...(error ? { error } : {}), outputs, calls, levels, staleBindings, ms };
    if (report && ctx.receipt && ctx.mode !== 'test' && status !== 'paused' && status !== 'queued') {
      try {
        await ctx.receipt({ recipeId: ctx.recipe.id, version: ctx.recipe.version, ok: status === 'ok', levels: counts, ms });
      } catch {
        // Receipts are best-effort store statistics; a failed report never changes the run's result.
      }
    }
    return result;
  };

  const valid = validateRecipe(ctx.recipe, { minScheduleMinutes: policy.minScheduleMinutes, allowLocalhost: ctx.allowLocalhost === true });
  if (!valid.ok) {
    const first = valid.error[0];
    return end('failed', onceError('INVALID_RECIPE', `recipe is invalid: ${first ? `${first.path}: ${first.message}` : 'unknown'}`, { detail: valid.error }), false);
  }
  if (policy.killSwitch.includes(ctx.recipe.id)) return end('stopped', onceError('DISABLED', 'this recipe was turned off by the store'), false);

  let deadline = t0 + (ctx.mode === 'background' ? RUN_TIMEOUT_MS.background : RUN_TIMEOUT_MS.foreground);
  const tab: StepEnv['tab'] = start?.tabId === undefined ? {} : { id: start.tabId };
  let approved = start?.approved === true;
  const steps = ctx.recipe.steps;

  for (let i = start?.stepIndex ?? 0; i < steps.length; i++) {
    const step = steps[i]!;
    const scope = runScope(ctx.recipe, ctx.inputs, outputs, { now: ctx.now(), id: ctx.runId }, ctx.triggerUrl);
    const cond = resolveIf(step.if, scope);
    if (!cond.value) {
      await ctx.ledger.write({
        runId: ctx.runId, recipeId: ctx.recipe.id, recipeVersion: ctx.recipe.version, stepId: step.id, at: ctx.now(),
        kind: step.kind, level: 'skipped', attempt: 0, reason: `skipped: ${step.if} is false`, ms: 0, leftDevice: false,
      });
      continue;
    }
    let items: (Json | undefined)[] = [undefined];
    if (step.forEach !== undefined) {
      const list = resolveForEach(step.forEach, scope);
      if (!list.value) return end('failed', onceError('STEP_FAILED', `forEach ${step.forEach} is not a list`, { stepId: step.id }));
      items = list.value;
      if (isActStep(step)) deadline += ACT_ITEM_EXTRA_MS * items.length;
    }
    // A resumed run continues at the paused item; earlier items already ran and their outputs were saved.
    const from = i === start?.stepIndex ? start : undefined;
    const k0 = from?.item ?? 0;
    if (k0 > 0 && k0 >= items.length) {
      return end('failed', onceError('STEP_FAILED', `the paused item ${k0} of ${step.id} is no longer in the list`, { stepId: step.id }));
    }
    const collected: Json[] = [...(from?.collected ?? [])].slice(0, k0);
    for (let k = k0; k < items.length; k++) {
      if (ctx.signal.aborted || ctx.now() > deadline) {
        return end('stopped', onceError('TIMEOUT', ctx.signal.aborted ? 'run stopped' : 'run took too long', { stepId: step.id }));
      }
      const item = items[k];
      const index = step.forEach === undefined ? undefined : k;
      await ctx.hooks?.beforeStep(step, item);
      const ac = new AbortController();
      const env: StepEnv = {
        ctx, step, scope: index === undefined ? scope : itemScope(scope, item ?? null, index), signal: ac.signal,
        stepIndex: i, ...(index === undefined ? {} : { item: index }), outputs, tab, approved, collected,
        ...(from && k === k0 ? { resume: { approval: from.approval, subStep: from.subStep, subOutputs: from.subOutputs } } : {}),
      };
      approved = false;
      const at = ctx.now();
      const x = await exec(step, env, ac, deadline - at);
      const e = entry(ctx, step, index, at, x);
      await ctx.ledger.write(e);
      const c = callsOf(x.r);
      calls.L1 += c.L1;
      calls.L2 += c.L2;
      const { level } = levelOf(step, x.r);
      if (level !== 'skipped') {
        const prev = levels[step.id];
        if (!prev || RANK[level] > RANK[prev]) levels[step.id] = level;
        if (level !== 'code') counts[level]++;
      }
      await ctx.hooks?.afterStep(step, x.r, e);
      if (!x.r.ok) return end(statusOf(x.r.error.code), { ...x.r.error, stepId: x.r.error.stepId ?? step.id });
      collected.push(x.r.value);
    }
    outputs[step.id] = step.forEach === undefined ? collected[0]! : collected;
  }
  return end('ok');
}
