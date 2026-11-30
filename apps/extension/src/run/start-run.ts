// Starting and resuming runs (B7). Used by the offscreen run queue (background runs, RUN/RESUME messages) and
// by the side panel for foreground and debug runs. Every run ends with RUN_RESULT to all contexts; the service
// worker then closes the run's background tabs (a paused run keeps its tab for the approval).
import { resumeRun, runRecipe, type RunResult } from '@once/runtime';
import { onceError, type OnceError } from '@once/spec';
import { addInboxItem } from '../shared/inbox';
import { emit, type RunResultMsg } from '../shared/messages';
import { local } from '../shared/storage';
import { chromeRunStateStore, newRunId, prepareRun, type PreparedRun, type RunEnv, type RunRequest } from './deps';

export const failedResult = (runId: string, error: OnceError, status: RunResult['status'] = 'failed'): RunResult => ({
  runId, status, error, outputs: {}, calls: { L1: 0, L2: 0 }, levels: {}, staleBindings: [], ms: 0,
});

/** Never throws: an unexpected error becomes a failed RunResult. */
async function settle(runId: string, work: () => Promise<RunResult>, after?: (r: RunResult) => Promise<void>): Promise<RunResult> {
  let result: RunResult;
  try {
    result = await work();
  } catch (e) {
    result = failedResult(runId, onceError('INTERNAL', `run crashed: ${e instanceof Error ? e.message : String(e)}`));
  }
  try { await after?.(result); } catch (e) { console.error('[once] after run', e); }
  emit('all', { t: 'RUN_RESULT', result: result as RunResultMsg });
  return result;
}

/** B8: an unattended run that needed Nano where there is none (offscreen) waits in the inbox for the side panel. */
async function afterBackground(p: PreparedRun, r: RunResult): Promise<void> {
  if (p.ctx.mode !== 'background' || r.error?.code !== 'DEVICE_UNAVAILABLE') return;
  await addInboxItem({
    kind: 'pending_ai', recipeId: p.ctx.recipe.id, runId: r.runId, title: `${p.ctx.recipe.title} needs on-device AI`,
    body: 'On-device AI was not available for the scheduled run. Run it now with the side panel open.',
    // A page_visit run keeps the page it was for, so Retry reads that page and not whatever tab is active.
    data: { type: 'run', recipeId: p.ctx.recipe.id, ...(p.ctx.triggerUrl ? { triggerUrl: p.ctx.triggerUrl } : {}) },
  });
}

export async function startRun(req: RunRequest, env: RunEnv): Promise<RunResult> {
  const runId = req.runId ?? newRunId();
  let prepared: PreparedRun | undefined;
  return settle(runId, async () => {
    const p = await prepareRun({ ...req, runId }, env);
    if (!p.ok) return failedResult(runId, p.error, p.error.code === 'DISABLED' ? 'stopped' : 'failed');
    prepared = p.value;
    return runRecipe(p.value.ctx);
  }, async (r) => {
    if (!prepared) return;
    await prepared.finish(r);
    await afterBackground(prepared, r);
  });
}

/**
 * Continues a paused run after the inbox decision (LLD §4.2). The person is present, so the rest of the run is
 * a foreground run: a later commit asks with a dialog instead of pausing again.
 */
export async function resume(runId: string, decision: 'approve' | 'reject', env: RunEnv): Promise<RunResult> {
  let prepared: PreparedRun | undefined;
  return settle(runId, async () => {
    const state = await chromeRunStateStore().get(runId);
    if (!state) return failedResult(runId, onceError('APPROVAL_EXPIRED', 'this run is no longer waiting for approval'), 'stopped');
    const p = await prepareRun({ recipeId: state.recipeId, mode: 'foreground', runId }, env);
    if (!p.ok) return failedResult(runId, p.error);
    prepared = p.value;
    return resumeRun(runId, p.value.ctx, decision);
  }, async (r) => {
    if (prepared) await prepared.finish(r);
  });
}

/** The recipe a paused run belongs to (for the run queue's concurrency slot). */
export const pausedRecipe = async (runId: string): Promise<string | undefined> => (await chromeRunStateStore().get(runId))?.recipeId;

export const installedKind = async (recipeId: string) => (await local.get('installed'))?.[recipeId]?.recipe.kind;
