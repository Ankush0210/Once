// Paused runs (LLD §4.2): an unattended commit saves the run and asks in the inbox; resumeRun continues
// it after an approval, or stops it after a rejection or once the approval is too old.
import { onceError, type Json, type OnceError } from '@once/spec';
import type { RunContext, RunResult, RunState, RunStateStore } from './context';
import { runRecipe } from './runner';

/** In-memory RunStateStore for tests and the eval page. The extension stores `runs:<runId>` keys. */
export function memoryRunStateStore(initial: RunState[] = []): RunStateStore & { map: Map<string, RunState> } {
  const map = new Map<string, RunState>(initial.map((s) => [s.runId, structuredClone(s)]));
  return {
    map,
    get: async (id) => structuredClone(map.get(id)),
    set: async (s) => { map.set(s.runId, structuredClone(s)); },
    delete: async (id) => { map.delete(id); },
  };
}

/** True when a paused run's approval has expired (policy.approvalTtlHours). */
export const approvalExpired = (s: Pick<RunState, 'pausedAt'>, now: number, ttlHours: number): boolean =>
  now - s.pausedAt > ttlHours * 3_600_000;

/**
 * What resumeRun needs: a run context without inputs (they come from the saved state). The recipe is
 * the installed one, loaded by the caller from `state.recipeId`; runId is taken from the saved state.
 */
export type ResumeContext = Omit<RunContext, 'inputs' | 'runId'> & { runId?: string };

/**
 * Continues a paused run. approve: re-locates and performs the paused commit (at its forEach item and
 * act.sequence sub-step; an approval for a different commit is not used), then the rest of the run, in the same tab. reject, or an approval older than approval_ttl_hours: stops the run
 * (CONFIRM_DECLINED / APPROVAL_EXPIRED) and closes its tab. The saved state is removed either way.
 */
export async function resumeRun(runId: string, ctx: ResumeContext, decision: 'approve' | 'reject'): Promise<RunResult> {
  const t0 = ctx.now();
  const stopped = (status: RunResult['status'], error: OnceError, outputs: Record<string, Json> = {}): RunResult => ({
    runId, status, error, outputs, calls: { L1: 0, L2: 0 }, levels: {}, staleBindings: [], ms: ctx.now() - t0,
  });
  const s = await ctx.state.get(runId);
  if (!s) return stopped('stopped', onceError('APPROVAL_EXPIRED', 'this run is no longer waiting for approval'));
  if (s.recipeId !== ctx.recipe.id) return stopped('failed', onceError('INTERNAL', `paused run ${runId} belongs to ${s.recipeId}, not ${ctx.recipe.id}`));
  await ctx.state.delete(runId);

  const closeTab = async () => {
    if (s.tabId === undefined) return;
    try { await ctx.tabs.close(s.tabId); } catch { /* already closed */ }
  };
  const stepId = ctx.recipe.steps[s.stepIndex]?.id;
  if (approvalExpired(s, ctx.now(), ctx.policy().approvalTtlHours)) {
    await closeTab();
    return stopped('stopped', onceError('APPROVAL_EXPIRED', 'the approval came too late; run it again', { stepId }), s.outputs);
  }
  if (decision === 'reject') {
    await closeTab();
    return stopped('stopped', onceError('CONFIRM_DECLINED', 'you rejected the paused step', { stepId }), s.outputs);
  }
  const run: RunContext = { ...ctx, runId: s.runId, inputs: s.inputs };
  // Continue exactly at the paused op (step, forEach item, sequence sub-step): nothing before it runs again,
  // and the approval covers only that op.
  const { runId: _id, recipeId: _recipe, inputs: _inputs, pausedAt: _at, ...from } = s;
  return runRecipe(run, { ...from, approved: true });
}
