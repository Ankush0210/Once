// The offscreen document's message handlers (B7): RUN and RESUME go through the run queue and reply with the
// run id at once; the result follows as RUN_RESULT.
import { err, ok, onceError } from '@once/spec';
import type { Handlers } from '../shared/messages';
import { newRunId, type RunEnv } from '../run/deps';
import { installedKind, pausedRecipe, resume, startRun } from '../run/start-run';
import { createRunQueue, type RunQueue } from './run-queue';

/** `env` resolves once Firebase is up (tests pass one directly). */
export function offscreenHandlers(env: () => Promise<RunEnv>, queue: RunQueue = createRunQueue(installedKind)): Handlers {
  return {
    PING: () => ok({ from: 'offscreen' as const, at: Date.now() }),
    RUN(m) {
      const runId = newRunId();
      const req = {
        recipeId: m.recipeId, mode: m.mode, runId,
        ...(m.dryRun !== undefined ? { dryRun: m.dryRun } : {}), ...(m.inputs ? { inputs: m.inputs } : {}),
        ...(m.triggerUrl ? { triggerUrl: m.triggerUrl } : {}), ...(m.tabId !== undefined ? { tabId: m.tabId } : {}),
      };
      queue.submit({ runId, recipeId: m.recipeId, start: async () => startRun(req, await env()) });
      return ok({ runId });
    },
    async RESUME(m) {
      const recipeId = await pausedRecipe(m.runId);
      if (!recipeId) return err(onceError('APPROVAL_EXPIRED', 'this run is no longer waiting for approval'));
      queue.submit({ runId: m.runId, recipeId, start: async () => resume(m.runId, m.decision, await env()) });
      return ok({ runId: m.runId });
    },
  };
}
