// Heal-from-pending for field bindings (LLD §8.2 step 1): when a compiled AI step's L0 rules failed and
// L1/L2 then answered, the answer is kept by binding id so heal can rebuild the rules without a model.
import type { Router } from '@once/ai';
import { isPlainObject, type Json, type Level } from '@once/spec';

/** Values seen in a real L1/L2 run of a compiled step, by binding id: heal rebuilds field rules from them. */
export interface PendingFields { values: Record<string, Json>; level: Level; at: number }

/** Wraps a router so every answer that stood in for a failed binding lands in `pending[bindingId]`. */
export function recordPendingFields(router: Router, pending: Record<string, PendingFields>, now: () => number): Router {
  return {
    async runStep(step, input, ctx, env) {
      const r = await router.runStep(step, input, ctx, env);
      if (r.ok && r.staleBinding && (r.level === 'L1' || r.level === 'L2') && isPlainObject(r.value)) {
        pending[r.staleBinding] = { values: r.value as Record<string, Json>, level: r.level, at: now() };
      }
      return r;
    },
  };
}
