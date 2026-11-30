import { err, ok, onceError, type Json } from '@once/spec';
import { describe, expect, it } from 'vitest';
import type { StepHandler } from '../src/context';
import { approvalExpired, memoryRunStateStore, resumeRun } from '../src/run-state';
import { runRecipe } from '../src/runner';
import { memoryRunStateStore as fromBarrel } from '../src/testing';
import { shopRecipe } from './act-helpers';
import { makeCtx } from './helpers';

const recipe = shopRecipe({
  trigger: { type: 'schedule', dailyAt: '09:00' }, permissions: ['act.sites', 'act.unattended', 'cloud.ai'],
  steps: [
    { id: 'first', kind: 'code.template', with: { text: 'hello {{inputs.items.0}}' } },
    { id: 'open', kind: 'act.open', with: { url: '{{inputs.shopUrl}}' } },
    { id: 'order', kind: 'act.click', target: 'placeOrder' },
    { id: 'last', kind: 'code.template', with: { text: '{{steps.first.text}} / {{steps.open.tabId}}' } },
  ],
});

/** Fake act handlers: open sets the tab; order pauses unless approved (the real exec does the same). */
function fakeAct(log: string[]): Record<string, StepHandler> {
  return {
    'act.open': async (_p, env) => { log.push('open'); env.tab.id = 7; return ok({ tabId: 7, url: 'x' }); },
    'act.click': async (_p, env) => {
      log.push(`order approved=${env.approved}`);
      if (env.approved) return ok({});
      await env.ctx.state.set({
        runId: env.ctx.runId, recipeId: env.ctx.recipe.id, stepIndex: env.stepIndex, outputs: { ...env.outputs } as Record<string, Json>,
        inputs: env.ctx.inputs, tabId: env.tab.id, pausedAt: env.ctx.now(),
      });
      return err(onceError('PAUSED', 'waiting for approval'));
    },
  };
}

describe('run state (A16)', () => {
  it('memory store keeps copies', async () => {
    const s = memoryRunStateStore();
    const st = { runId: 'r', recipeId: 'x', stepIndex: 2, outputs: { a: { n: 1 } }, inputs: {}, pausedAt: 5 };
    await s.set(st);
    st.outputs.a = { n: 2 };
    expect((await s.get('r'))?.outputs).toEqual({ a: { n: 1 } });
    const got = (await s.get('r'))!;
    got.stepIndex = 9;
    expect((await s.get('r'))?.stepIndex).toBe(2);
    await s.delete('r');
    expect(await s.get('r')).toBeUndefined();
    expect(fromBarrel).toBe(memoryRunStateStore);
  });

  it('pause → resume restores outputs and the step index, in the same tab', async () => {
    const log: string[] = [];
    const state = memoryRunStateStore();
    const ctx = makeCtx({ runId: 'p1', mode: 'background', recipe, inputs: { shopUrl: 'http://localhost:5174/demo/shop', items: ['a', 'b'] }, state, executors: fakeAct(log), allowLocalhost: true });
    const paused = await runRecipe(ctx);
    expect(paused).toMatchObject({ status: 'paused', error: { code: 'PAUSED', stepId: 'order' } });
    expect(state.map.get('p1')).toMatchObject({ stepIndex: 2, tabId: 7, outputs: { first: { text: 'hello a' }, open: { tabId: 7 } } });

    // A fresh context (e.g. after the service worker restarted) with the installed recipe; no inputs.
    const { inputs: _drop, ...rest } = makeCtx({ mode: 'background', recipe, state, executors: fakeAct(log), allowLocalhost: true });
    const resumed = await resumeRun('p1', rest, 'approve');
    expect(resumed).toMatchObject({ runId: 'p1', status: 'ok' });
    expect(resumed.outputs).toMatchObject({ first: { text: 'hello a' }, order: {}, last: { text: 'hello a / 7' } });
    expect(log).toEqual(['open', 'order approved=false', 'order approved=true']);
    expect(state.map.size).toBe(0);
  });

  it('refuses unknown runs and runs of another recipe; expiry follows approval_ttl_hours', async () => {
    const state = memoryRunStateStore([{ runId: 'q', recipeId: 'other', stepIndex: 0, outputs: {}, inputs: {}, pausedAt: 0 }]);
    const ctx = makeCtx({ recipe, state });
    expect(await resumeRun('nope', ctx, 'approve')).toMatchObject({ status: 'stopped', error: { code: 'APPROVAL_EXPIRED' } });
    expect(await resumeRun('q', ctx, 'approve')).toMatchObject({ status: 'failed', error: { code: 'INTERNAL' } });
    expect(state.map.has('q')).toBe(true);
    expect(approvalExpired({ pausedAt: 0 }, 12 * 3_600_000, 12)).toBe(false);
    expect(approvalExpired({ pausedAt: 0 }, 12 * 3_600_000 + 1, 12)).toBe(true);
  });
});
