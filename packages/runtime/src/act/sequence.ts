// act.sequence (LLD §2.6): act sub-steps run in order in the run's tab, usually once per forEach item.
// The runner has already resolved the sub-steps' templates; an `if` arrives as a value. The ledger gets
// one entry for the whole sequence, with the highest risk and level of its sub-steps.
import { isPlainObject, maxRisk, truthy, type Json, type Level, type Risk } from '@once/spec';
import type { StepEnv, StepResult } from '../context';
import { runAct, type ActDeps, type ActOp, type ActState } from './exec';

const RANK: Record<Level | 'code', number> = { code: 0, L0: 1, L1: 2, L2: 3 };

type Meta = Omit<StepResult, 'ok' | 'value' | 'error'>;

/** Folds a sub-step's ledger facts into the sequence's. */
function fold(into: Meta, r: StepResult): void {
  if (r.risk) into.risk = maxRisk(into.risk as Risk | undefined, r.risk);
  if (r.detectedCommit) into.detectedCommit = true;
  if (r.dryRun) into.dryRun = true;
  if (r.leftDevice) into.leftDevice = true;
  if (r.sentPreview && !into.sentPreview) into.sentPreview = r.sentPreview;   // the first thing that left the device
  if (r.screenshotId) into.screenshotId = r.screenshotId;
  if (r.calls) into.calls = { L1: (into.calls?.L1 ?? 0) + r.calls.L1, L2: (into.calls?.L2 ?? 0) + r.calls.L2 };
  if (r.level && RANK[r.level] >= RANK[into.level ?? 'code']) {
    into.level = r.level;
    if (r.attempt !== undefined) into.attempt = r.attempt;
    if (r.located) into.located = r.located;
    if (r.target) into.target = r.target;
  }
}

/**
 * Runs the sub-steps of one act.sequence item. Output: { items: [sub-step outputs, null when skipped] }.
 * A resumed run starts at the paused sub-step with the earlier outputs; the approval covers only that sub-step.
 */
export async function runSequence(params: Record<string, Json>, env: StepEnv, deps: ActDeps = {}): Promise<StepResult> {
  const subs = Array.isArray(params.steps) ? params.steps : [];
  const meta: Meta = {};
  const reasons: string[] = [];
  const from = env.resume?.subStep ?? 0;
  const items: Json[] = [...(env.resume?.subOutputs ?? [])].slice(0, from);
  while (items.length < from) items.push(null);
  const state: ActState = { approved: env.approved, ...(env.resume?.approval ? { approval: env.resume.approval } : {}) };
  const prefix = `${env.step.id}[${env.item ?? 0}]`;
  if (from > 0) reasons.push(`resumed at ${from}`);
  for (let n = from; n < subs.length; n++) {
    if (n > from) state.approved = false;   // the approval was for the paused sub-step only
    state.at = { subStep: n, subOutputs: items };
    const sub = subs[n];
    if (!isPlainObject(sub) || typeof sub.kind !== 'string') return { ok: false, error: { code: 'INVALID_RECIPE', message: `${prefix}.${n} is not a sub-step` }, ...meta };
    if (!sub.kind.startsWith('act.') || sub.kind === 'act.sequence') {
      return { ok: false, error: { code: 'INVALID_RECIPE', message: `${prefix}.${n}: only act steps can be in a sequence` }, ...meta };
    }
    if (sub.if !== undefined && !truthy(sub.if)) {
      reasons.push(`${n}: skipped`);
      items.push(null);
      continue;
    }
    const op: ActOp = {
      kind: sub.kind,
      label: `${prefix}.${n}`,
      params: isPlainObject(sub.with) ? (sub.with as Record<string, Json>) : {},
      ...(typeof sub.target === 'string' ? { target: sub.target } : {}),
      ...(typeof sub.risk === 'string' ? { risk: sub.risk as Risk } : {}),
      ...(typeof sub.timeoutMs === 'number' ? { timeoutMs: sub.timeoutMs } : {}),
    };
    const r = await runAct(op, env, state, deps);
    fold(meta, r);
    if (r.reason) reasons.push(`${n}: ${r.reason}`);
    if (!r.ok) {
      return { ...r, ...meta, reason: reasons.join('; ') || r.error.message, error: { ...r.error, message: `${op.label} (${sub.kind}): ${r.error.message}` } };
    }
    items.push(r.value);
  }
  return { ok: true, value: { items }, ...meta, ...(reasons.length ? { reason: reasons.join('; ') } : {}) };
}
