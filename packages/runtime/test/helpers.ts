import { DEFAULT_POLICY, type Policy } from '@once/ai';
import { ok, RecipeSchema, type Json, type Recipe } from '@once/spec';
import type { LocatorEngine, Router, RunContext, RunState, RunStateStore, StepEnv, TabDriver } from '../src/context';
import { memoryLedger } from '../src/ledger';
import { FakeHost } from '../src/testing/fake-host';

/** A valid manual data recipe; overrides are parsed by the real schema. */
export function recipe(over: Partial<Recipe> & Record<string, unknown> = {}): Recipe {
  return RecipeSchema.parse({
    specVersion: 1, id: 'test-recipe', version: '1.0.0', kind: 'transform', category: 'productivity',
    title: 'Test', description: 'A test recipe.', trigger: { type: 'manual' }, permissions: [], inputs: [],
    steps: [{ id: 'say', kind: 'code.template', with: { text: 'hi' } }],
    ...over,
  });
}

const unused = (what: string) => () => { throw new Error(`${what} is not used in this test`); };

export const noTabs: TabDriver = new Proxy({ driver: 'dom' } as TabDriver, {
  get: (t, k) => (k in t ? t[k as keyof TabDriver] : unused(`tabs.${String(k)}`)),
});

export const noLocate: LocatorEngine = { resolve: unused('locate.resolve') };

export function memoryRunState(): RunStateStore & { map: Map<string, RunState> } {
  const map = new Map<string, RunState>();
  return {
    map,
    get: async (id) => map.get(id),
    set: async (s) => { map.set(s.runId, s); },
    delete: async (id) => { map.delete(id); },
  };
}

/** A router that answers every AI step with `value` at L1. */
export const fixedRouter = (value: Json = { ok: true }): Router & { calls: { stepId: string; input: string }[] } => {
  const calls: { stepId: string; input: string }[] = [];
  return {
    calls,
    runStep: async (step, input) => { calls.push({ stepId: step.id, input }); return { ...ok(value), level: 'L1', attempt: 1, reason: 'Nano passed' }; },
  };
};

export interface TestCtx extends RunContext { host: FakeHost; ledger: ReturnType<typeof memoryLedger> }

export function makeCtx(over: Partial<RunContext> & { policy?: () => Policy } = {}): TestCtx {
  let t = 1_000_000;
  return {
    runId: 'run1', mode: 'foreground', dryRun: false, recipe: recipe(), inputs: {}, bindings: {},
    ai: fixedRouter(), locate: noLocate, host: new FakeHost(), tabs: noTabs, ledger: memoryLedger(),
    state: memoryRunState(), policy: () => DEFAULT_POLICY, now: () => (t += 10), signal: new AbortController().signal,
    ...over,
  } as TestCtx;
}

/** A StepEnv for calling a step handler directly. */
export function envFor(ctx: RunContext, stepId = 'step'): StepEnv {
  return {
    ctx, step: { id: stepId, kind: 'code.template', with: {} }, scope: {}, signal: new AbortController().signal,
    stepIndex: 0, outputs: {}, tab: {}, approved: false,
  };
}
