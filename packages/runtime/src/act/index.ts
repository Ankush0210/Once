// The act module: step handlers for every act kind, the locator engine and run-time risk.
// The extension and eval register the handlers once (`registerSteps(ACT_STEPS)`); tests can pass
// `createActSteps(deps)` as `ctx.executors` instead.
import { ACT_KINDS, type ActKind } from '@once/spec';
import type { StepHandler } from '../context';
import { runAct, type ActDeps } from './exec';
import { runSequence } from './sequence';

export * from './exec';
export * from './resolve-target';
export * from './risk-runtime';
export * from './sequence';

/** A handler for every act kind. `deps.saveScreenshot` stores evidence screenshots for the ledger. */
export function createActSteps(deps: ActDeps = {}): Record<ActKind, StepHandler> {
  const one = (kind: ActKind): StepHandler => async (params, env) => {
    if (kind === 'act.sequence') return runSequence(params, env, deps);
    const step = env.step as { id: string; target?: string; risk?: 'read' | 'interact' | 'commit'; timeoutMs?: number };
    return runAct({
      kind, params, label: step.id,
      ...(step.target ? { target: step.target } : {}), ...(step.risk ? { risk: step.risk } : {}),
      ...(step.timeoutMs ? { timeoutMs: step.timeoutMs } : {}),
    }, env, { approved: env.approved, ...(env.resume?.approval ? { approval: env.resume.approval } : {}) }, deps);
  };
  return Object.fromEntries(ACT_KINDS.map((k) => [k, one(k)])) as Record<ActKind, StepHandler>;
}

/** Handlers without screenshot storage. */
export const ACT_STEPS: Record<ActKind, StepHandler> = createActSteps();
