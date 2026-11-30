// Offscreen run queue (B7, LLD §4.4): one run at a time per recipe, at most two at once (one act, one data).
// A RUN is accepted right away with its run id; the result follows as RUN_RESULT.
import { canStart, type RunResult, type RunSlot } from '@once/runtime';
import type { Recipe } from '@once/spec';

export interface QueuedRun { runId: string; recipeId: string; start: () => Promise<RunResult> }

export interface RunQueue {
  /** Starts now or when a slot frees up. `result` settles when the run ends. */
  submit(run: QueuedRun): { runId: string; result: Promise<RunResult> };
  running(): RunSlot[];
  waiting(): number;
}

export function createRunQueue(kindOf: (recipeId: string) => Promise<Recipe['kind'] | undefined>): RunQueue {
  const active: (RunSlot & { runId: string })[] = [];
  const queue: { run: QueuedRun; kind: Recipe['kind']; done: (r: RunResult) => void }[] = [];

  function pump(): void {
    for (let i = 0; i < queue.length; i++) {
      const q = queue[i]!;
      const slot = { recipeId: q.run.recipeId, kind: q.kind };
      if (!canStart(active, slot)) continue;
      queue.splice(i--, 1);
      active.push({ ...slot, runId: q.run.runId });
      void q.run.start().then(q.done, (e: unknown) => {
        console.error('[once] run failed to settle', e);
      }).finally(() => {
        active.splice(active.findIndex((a) => a.runId === q.run.runId), 1);
        pump();
      });
    }
  }

  return {
    submit(run) {
      let done!: (r: RunResult) => void;
      const result = new Promise<RunResult>((res) => { done = res; });
      // Unknown recipes still run (and fail with a clear error) in the data slot.
      void kindOf(run.recipeId).then((k) => k ?? 'watch', () => 'watch' as const).then((k) => { queue.push({ run, kind: k, done }); pump(); });
      return { runId: run.runId, result };
    },
    running: () => active.map(({ recipeId, kind }) => ({ recipeId, kind })),
    waiting: () => queue.length,
  };
}
