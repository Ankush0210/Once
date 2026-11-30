import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLICY } from '@once/ai';
import { err, ok, onceError, type Binding, type Json, type Step } from '@once/spec';
import type { Router, RunReceipt, StepEnv, StepResult } from '../src/context';
import { registerStep } from '../src/registry';
import { CODE_STEP_TIMEOUT_MS, FETCH_TIMEOUT_MS, RUN_TIMEOUT_MS, runRecipe } from '../src/runner';
import { FakeHost } from '../src/testing/fake-host';
import { fixedRouter, makeCtx, recipe } from './helpers';

const undo: (() => void)[] = [];
afterEach(() => { undo.splice(0).forEach((u) => u()); vi.useRealTimers(); });

const listInput = { key: 'items', label: 'Items', kind: 'list', required: true, scope: 'run' } as const;
const textStep = (id: string, text: string, extra: Partial<Step> = {}) => ({ id, kind: 'code.template', with: { text }, ...extra });

describe('runRecipe: flow', () => {
  it('runs steps in order and passes outputs on', async () => {
    const ctx = makeCtx({ recipe: recipe({ steps: [textStep('a', 'one'), textStep('b', '{{steps.a.text}} two')] }) });
    const r = await runRecipe(ctx);
    expect(r).toMatchObject({ runId: 'run1', status: 'ok', outputs: { a: { text: 'one' }, b: { text: 'one two' } }, levels: { a: 'code', b: 'code' }, calls: { L1: 0, L2: 0 }, staleBindings: [] });
    expect(ctx.ledger.entries.map((e) => [e.stepId, e.level, e.reason])).toEqual([['a', 'code', 'ok'], ['b', 'code', 'ok']]);
  });

  it('skips a step whose if is falsy and records it', async () => {
    const ctx = makeCtx({ recipe: recipe({ steps: [textStep('a', ''), textStep('b', 'never', { if: '{{steps.a.text}}' }), textStep('c', 'after')] }) });
    const r = await runRecipe(ctx);
    expect(r.status).toBe('ok');
    expect(r.outputs).toEqual({ a: { text: '' }, c: { text: 'after' } });
    expect(ctx.ledger.entries[1]).toMatchObject({ stepId: 'b', level: 'skipped', attempt: 0, reason: 'skipped: {{steps.a.text}} is false', leftDevice: false });
  });

  it('forEach runs once per item, binds item and index, and collects outputs', async () => {
    const ctx = makeCtx({ recipe: recipe({ inputs: [listInput], steps: [textStep('each', '{{index}}:{{item}}', { forEach: '{{inputs.items}}' })] }), inputs: { items: ['a', 'b', 'c'] } });
    const r = await runRecipe(ctx);
    expect(r.outputs.each).toEqual([{ text: '0:a' }, { text: '1:b' }, { text: '2:c' }]);
    expect(ctx.ledger.entries.map((e) => e.item)).toEqual([0, 1, 2]);
  });

  it('forEach over an empty list gives [] and runs nothing', async () => {
    const ctx = makeCtx({ recipe: recipe({ inputs: [listInput], steps: [textStep('each', '{{item}}', { forEach: '{{inputs.items}}' })] }), inputs: { items: [] } });
    expect((await runRecipe(ctx)).outputs).toEqual({ each: [] });
    expect(ctx.ledger.entries).toEqual([]);
  });

  it('fails when forEach is not a list at run time', async () => {
    const ctx = makeCtx({ recipe: recipe({ inputs: [listInput], steps: [textStep('each', '{{item}}', { forEach: '{{inputs.items}}' })] }), inputs: { items: 'oops' } });
    expect(await runRecipe(ctx)).toMatchObject({ status: 'failed', error: { code: 'STEP_FAILED', stepId: 'each' } });
  });

  it('uses input defaults and adds missing-value warnings to the ledger reason', async () => {
    const ctx = makeCtx({ recipe: recipe({
      inputs: [{ key: 'name', label: 'Name', kind: 'text', required: false, scope: 'run', default: 'Ada' }],
      steps: [textStep('a', 'Hi {{inputs.name}} {{trigger.url}}')],
    }) });
    const r = await runRecipe(ctx);
    expect(r.outputs.a).toEqual({ text: 'Hi Ada ' });
    expect(ctx.ledger.entries[0]!.reason).toBe('ok (warning: missing value: {{trigger.url}})');
  });

  it('rejects an invalid recipe before running anything', async () => {
    const bad = { ...recipe(), steps: [{ id: 'n', kind: 'code.notify', with: { title: 't', body: 'b' } }] };   // notify not declared
    const ctx = makeCtx({ recipe: bad as never });
    const r = await runRecipe(ctx);
    expect(r).toMatchObject({ status: 'failed', error: { code: 'INVALID_RECIPE' } });
    expect(ctx.host.notifications).toEqual([]);
    expect(ctx.ledger.entries).toEqual([]);
  });

  it('stops with DISABLED when the kill switch lists the recipe', async () => {
    const receipt = vi.fn(async () => {});
    const ctx = makeCtx({ policy: () => ({ ...DEFAULT_POLICY, killSwitch: ['test-recipe'] }), receipt });
    expect(await runRecipe(ctx)).toMatchObject({ status: 'stopped', error: { code: 'DISABLED' }, outputs: {} });
    expect(ctx.ledger.entries).toEqual([]);
    expect(receipt).not.toHaveBeenCalled();
  });

  it('turns a throwing handler into STEP_FAILED', async () => {
    undo.push(registerStep('code.template', async () => { throw new Error('boom'); }));
    expect(await runRecipe(makeCtx())).toMatchObject({ status: 'failed', error: { code: 'STEP_FAILED', message: 'step failed: boom', stepId: 'say' } });
  });
});

describe('runRecipe: side effects', () => {
  const ics = () => recipe({
    permissions: ['download'],
    steps: [{ id: 'cal', kind: 'code.make_ics', confirm: true, with: { title: 'Bill due', date: '2026-12-05' } }, textStep('after', 'done')],
  });

  it('asks before a side effect and runs it on yes', async () => {
    const ctx = makeCtx({ recipe: ics() });
    const r = await runRecipe(ctx);
    expect(r.status).toBe('ok');
    expect(ctx.host.confirms).toEqual([{ runId: 'run1', recipeId: 'test-recipe', stepId: 'cal', kind: 'code.make_ics', summary: 'save a calendar file "Bill due" on 2026-12-05' }]);
    expect(ctx.host.downloads).toHaveLength(1);
    expect(ctx.ledger.entries[0]!.reason).toBe('confirmed: save a calendar file "Bill due" on 2026-12-05');
  });

  it('a declined confirm stops the run with CONFIRM_DECLINED and does nothing', async () => {
    const ctx = makeCtx({ recipe: ics(), host: new FakeHost({ confirm: [false] }) });
    const r = await runRecipe(ctx);
    expect(r).toMatchObject({ status: 'stopped', error: { code: 'CONFIRM_DECLINED', stepId: 'cal' } });
    expect(ctx.host.downloads).toEqual([]);
    expect(r.outputs).toEqual({});
  });

  it('a confirm dialog that throws counts as no', async () => {
    const host = new FakeHost();
    host.confirm = async () => { throw new Error('panel closed'); };
    const ctx = makeCtx({ recipe: ics(), host });
    expect((await runRecipe(ctx)).error?.code).toBe('CONFIRM_DECLINED');
    expect(host.downloads).toEqual([]);
  });

  it('dry run records "would …" and skips the side effect without asking', async () => {
    const ctx = makeCtx({ recipe: ics(), dryRun: true });
    const r = await runRecipe(ctx);
    expect(r).toMatchObject({ status: 'ok', outputs: { cal: { dryRun: true }, after: { text: 'done' } } });
    expect(ctx.host.confirms).toEqual([]);
    expect(ctx.host.downloads).toEqual([]);
    expect(ctx.ledger.entries[0]).toMatchObject({ stepId: 'cal', dryRun: true, reason: 'would save a calendar file "Bill due" on 2026-12-05' });
  });

  it('a side effect in a background run is PERMISSION_DENIED and never asks', async () => {
    const ctx = makeCtx({ recipe: ics(), mode: 'background' });
    const r = await runRecipe(ctx);
    expect(r).toMatchObject({ status: 'failed', error: { code: 'PERMISSION_DENIED', stepId: 'cal' } });
    expect(ctx.host.confirms).toEqual([]);
    expect(ctx.host.downloads).toEqual([]);
  });

  it('confirm: true on a non-side-effect step also asks, and is denied in background', async () => {
    const r = recipe({ permissions: ['notify'], steps: [{ id: 'n', kind: 'code.notify', confirm: true, with: { title: 'T', body: 'B' } }] });
    const fg = makeCtx({ recipe: r });
    await runRecipe(fg);
    expect(fg.host.confirms).toHaveLength(1);
    expect(fg.host.notifications).toHaveLength(1);
    const bg = makeCtx({ recipe: r, mode: 'background' });
    expect((await runRecipe(bg)).error?.code).toBe('PERMISSION_DENIED');
    expect(bg.host.notifications).toEqual([]);
  });

  it('the copy confirm shows a preview of the text', async () => {
    const ctx = makeCtx({ recipe: recipe({ permissions: ['clipboard.write'], steps: [{ id: 'c', kind: 'code.copy', confirm: true, with: { text: 'Dear team' } }] }) });
    await runRecipe(ctx);
    expect(ctx.host.confirms[0]).toMatchObject({ summary: 'copy 9 characters to the clipboard', preview: 'Dear team' });
    expect(ctx.host.clipboard).toEqual(['Dear team']);
  });
});

describe('runRecipe: timeouts and abort', () => {
  const hang = () => new Promise<never>(() => {});

  it('a code step times out after 15 s', async () => {
    vi.useFakeTimers();
    undo.push(registerStep('code.template', hang));
    const p = runRecipe(makeCtx({ now: () => Date.now() }));
    await vi.advanceTimersByTimeAsync(CODE_STEP_TIMEOUT_MS - 1);
    let done = false;
    void p.then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toMatchObject({ status: 'stopped', error: { code: 'TIMEOUT', stepId: 'say', message: 'timed out after 15 s' } });
  });

  it('a fetch gets 20 s and the handler sees its signal abort', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    undo.push(registerStep('code.fetch_page', async (_p, env: StepEnv) => { signal = env.signal; return hang(); }));
    const r = recipe({ permissions: ['net.fetch'], steps: [{ id: 'page', kind: 'code.fetch_page', with: { url: 'https://shop.example.org/' } }] });
    const p = runRecipe(makeCtx({ recipe: r, now: () => Date.now() }));
    await vi.advanceTimersByTimeAsync(CODE_STEP_TIMEOUT_MS + 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS - CODE_STEP_TIMEOUT_MS);
    expect((await p).error).toMatchObject({ code: 'TIMEOUT', stepId: 'page' });
    expect(signal?.aborted).toBe(true);
  });

  it('the whole run stops after 120 s in the foreground', async () => {
    let t = 0;
    undo.push(registerStep('code.template', async () => { t += 70_000; return ok({}); }));
    const ctx = makeCtx({ now: () => t, recipe: recipe({ steps: [textStep('a', '1'), textStep('b', '2'), textStep('c', '3')] }) });
    expect(await runRecipe(ctx)).toMatchObject({ status: 'stopped', error: { code: 'TIMEOUT', stepId: 'c', message: 'run took too long' } });
    expect(RUN_TIMEOUT_MS).toEqual({ foreground: 120_000, background: 180_000 });
  });

  it('background runs get 180 s', async () => {
    let t = 0;
    undo.push(registerStep('code.template', async () => { t += 70_000; return ok({}); }));
    const ctx = makeCtx({ mode: 'background', now: () => t, recipe: recipe({ steps: [textStep('a', '1'), textStep('b', '2'), textStep('c', '3')] }) });
    expect((await runRecipe(ctx)).status).toBe('ok');
  });

  it('act steps with forEach add 30 s per item', async () => {
    let t = 0;
    undo.push(registerStep('act.read', async () => { t += 50_000; return ok({ value: 'x' }); }));
    const r = recipe({
      kind: 'act', permissions: ['act.sites'], sites: ['https://shop.example.org/*'], inputs: [listInput],
      steps: [{ id: 'read', kind: 'act.read', forEach: '{{inputs.items}}', with: { css: 'main', as: 'text' } }],
    });
    const ctx = makeCtx({ recipe: r, inputs: { items: ['a', 'b', 'c', 'd'] }, now: () => t });
    expect((await runRecipe(ctx)).status).toBe('ok');   // 200 s < 120 + 4 × 30 s
  });

  it('an abort stops the run between and during steps', async () => {
    const ac = new AbortController();
    const hooks = { beforeStep: async () => {}, afterStep: async (s: Step) => { if (s.id === 'a') ac.abort(); } };
    const ctx = makeCtx({ signal: ac.signal, hooks, recipe: recipe({ steps: [textStep('a', 'one'), textStep('b', 'never')] }) });
    expect(await runRecipe(ctx)).toMatchObject({ status: 'stopped', error: { code: 'TIMEOUT', message: 'run stopped', stepId: 'b' }, outputs: { a: { text: 'one' } } });
    expect(ctx.ledger.entries.map((e) => e.stepId)).toEqual(['a']);

    const ac2 = new AbortController();
    undo.push(registerStep('code.notify', () => { ac2.abort(); return new Promise(() => {}); }));
    const r2 = recipe({ permissions: ['notify'], steps: [{ id: 'n', kind: 'code.notify', with: { title: 'T', body: 'B' } }] });
    expect(await runRecipe(makeCtx({ signal: ac2.signal, recipe: r2 }))).toMatchObject({ status: 'stopped', error: { code: 'TIMEOUT', stepId: 'n' } });
  });
});

const extract = (over: Record<string, unknown> = {}) => ({
  id: 'facts', kind: 'ai.extract', instruction: 'Extract the price.', input: 'Page: {{steps.page.text}}',
  output: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] }, route: 'local_only', checks: [], ...over,
});

describe('runRecipe: AI steps and the ledger', () => {
  it('sends the resolved input to the router and writes every ledger field', async () => {
    const router: Router = {
      runStep: async (step, input, ctx) => {
        expect(ctx.resolve('{{steps.page.text}}!')).toBe('Now 24.99!');
        return {
          ...ok({ price: 24.99 }), level: 'L2', attempt: 3, reason: 'device failed: grounded → cloud passed',
          calls: { L1: 2, L2: 1 }, leftDevice: true, sentPreview: input.slice(0, 500), verdict: 'pass',
        };
      },
    };
    const r = recipe({ permissions: ['cloud.ai'], cloud: { allow: true }, steps: [textStep('page', 'Now 24.99'), extract({ route: 'local_first' })] });
    const ctx = makeCtx({ recipe: r, ai: router });
    const res = await runRecipe(ctx);
    expect(res).toMatchObject({ status: 'ok', outputs: { facts: { price: 24.99 } }, calls: { L1: 2, L2: 1 }, levels: { page: 'code', facts: 'L2' } });
    const e = ctx.ledger.entries[1]!;
    expect(e).toEqual({
      runId: 'run1', recipeId: 'test-recipe', recipeVersion: '1.0.0', stepId: 'facts', at: expect.any(Number), kind: 'ai.extract',
      level: 'L2', attempt: 3, reason: 'device failed: grounded → cloud passed', ms: expect.any(Number), verdict: 'pass',
      leftDevice: true, sentPreview: 'Page: Now 24.99', inputChars: 'Page: Now 24.99'.length,
    });
  });

  it('records a failed AI step and stops with its status', async () => {
    const cases: [string, string][] = [['VERIFY_FAILED', 'failed'], ['OFFLINE_QUEUED', 'queued'], ['CONSENT_DECLINED', 'stopped'], ['PAUSED', 'paused']];
    for (const [code, status] of cases) {
      const router: Router = { runStep: async () => ({ ...err(onceError(code as never, 'nope')), level: 'L1', attempt: 2, failedChecks: ['grounded'] }) };
      const receipt = vi.fn(async (_r: RunReceipt) => {});
      const ctx = makeCtx({ recipe: recipe({ steps: [extract({ input: 'x' })] }), ai: router, receipt });
      const res = await runRecipe(ctx);
      expect(res).toMatchObject({ status, error: { code, stepId: 'facts' } });
      expect(ctx.ledger.entries[0]).toMatchObject({ level: 'L1', attempt: 2, verdict: 'fail', failedChecks: ['grounded'], reason: 'nope' });
      expect(receipt).toHaveBeenCalledTimes(status === 'queued' || status === 'paused' ? 0 : 1);
    }
  });

  it('an AI step that reached no model is not logged as L1 attempt 1; device-only failures keep their attempts', async () => {
    const none = { L1: 0, L2: 0 };
    const cases: [StepResult, { level: string; attempt: number }, string | undefined][] = [
      [{ ...err(onceError('CONSENT_DECLINED', 'no')), calls: none }, { level: 'skipped', attempt: 0 }, undefined],
      [{ ...err(onceError('QUOTA_REACHED', 'limit')), calls: none }, { level: 'skipped', attempt: 0 }, undefined],
      [{ ...err(onceError('DEVICE_UNAVAILABLE', 'no device')) }, { level: 'skipped', attempt: 0 }, undefined],
      [{ ...err(onceError('CLOUD_UNAVAILABLE', 'no cloud')), calls: { L1: 2, L2: 0 } }, { level: 'L1', attempt: 2 }, 'L1'],
    ];
    for (const [out, want, level] of cases) {
      const router: Router = { runStep: async () => out };
      const ctx = makeCtx({ recipe: recipe({ steps: [extract({ input: 'x' })] }), ai: router });
      const res = await runRecipe(ctx);
      expect(ctx.ledger.entries[0], out.ok ? '' : out.error.code).toMatchObject({ ...want, leftDevice: false });
      expect(res.levels.facts).toBe(level);
    }
  });

  it('estimates calls from level and attempt when the router does not report them', async () => {
    const router: Router = { runStep: async () => ({ ...ok({ price: 1 }), level: 'L1', attempt: 2 }) };
    const r = recipe({ inputs: [listInput], steps: [extract({ input: '{{item}}', forEach: '{{inputs.items}}' })] });
    const res = await runRecipe(makeCtx({ recipe: r, ai: router, inputs: { items: ['a', 'b'] } }));
    expect(res.calls).toEqual({ L1: 4, L2: 0 });
    expect(res.outputs.facts).toEqual([{ price: 1 }, { price: 1 }]);
  });

  it('passes a resolved image and rejects one that is not an image', async () => {
    const seen: unknown[] = [];
    const router: Router = { runStep: async (_s, _i, _c, env) => { seen.push(env?.image); return { ...ok({ price: 1 }), level: 'L1' }; } };
    const image = { mime: 'image/png', data: 'AAAA' };
    const r = recipe({ permissions: ['page.read'], steps: [{ id: 'shot', kind: 'code.capture_tab', with: {} }, extract({ input: 'bill', image: '{{steps.shot.image}}' })] });
    const host = new FakeHost({ capture: image as never });
    expect((await runRecipe(makeCtx({ recipe: r, ai: router, host }))).status).toBe('ok');
    expect(seen).toEqual([image]);
    const bad = recipe({ steps: [textStep('shot', 'x'), extract({ input: 'bill', image: '{{steps.shot.text}}' })] });
    expect((await runRecipe(makeCtx({ recipe: bad, ai: router }))).error?.message).toBe('image is not a JPEG or PNG image');
  });

  it('reports bindings whose staleCount went up', async () => {
    const binding = { recipeId: 'test-recipe', recipeVersion: '1.0.0', bindingId: 'product', url: 'https://x.example.org/', rules: [], createdAt: 0, createdBy: 'L1', tested: { at: 0, pageHash: 'h' }, status: 'ok', staleCount: 0 } satisfies Binding;
    const router: Router = { runStep: async (_s, _i, ctx) => { ctx.bindings.product!.staleCount++; return { ...ok({ price: 1 }), level: 'L1' }; } };
    const ctx = makeCtx({ recipe: recipe({ steps: [extract({ input: 'x' })] }), ai: router, bindings: { product: { ...binding }, other: { ...binding, bindingId: 'other' } } });
    expect((await runRecipe(ctx)).staleBindings).toEqual(['product']);
  });
});

describe('runRecipe: act steps through the registry', () => {
  const act = (steps: Record<string, unknown>[]) => recipe({ kind: 'act', permissions: ['act.sites'], sites: ['https://shop.example.org/*'], inputs: [listInput], steps: steps as unknown as Step[] });

  it('fails with INTERNAL when no act executor is registered', async () => {
    const ctx = makeCtx({ recipe: act([{ id: 'open', kind: 'act.open', with: { url: 'https://shop.example.org/' } }]) });
    expect(await runRecipe(ctx)).toMatchObject({ status: 'failed', error: { code: 'INTERNAL', stepId: 'open' } });
  });

  it('gives the executor resolved params, the item scope and a shared tab', async () => {
    const seen: { kind: string; params: Record<string, Json>; tab?: number; item?: number }[] = [];
    const handler = async (params: Record<string, Json>, env: StepEnv) => {
      seen.push({ kind: env.step.kind, params, tab: env.tab.id, ...(env.item === undefined ? {} : { item: env.item }) });
      if (env.step.kind === 'act.open') env.tab.id = 7;
      return { ...ok({}), level: 'L0' as const, risk: 'read' as const, target: 'search', located: { level: 'L0' as const, score: 0.95, name: 'Search' } };
    };
    undo.push(registerStep('act.open', handler), registerStep('act.sequence', handler));
    const ctx = makeCtx({
      inputs: { items: ['tea', 'mug'] },
      recipe: act([
        { id: 'open', kind: 'act.open', with: { url: 'https://shop.example.org/' } },
        { id: 'find', kind: 'act.sequence', forEach: '{{inputs.items}}', with: { steps: [{ kind: 'act.assert', with: { textContains: '{{item}}' } }] } },
      ]),
    });
    const r = await runRecipe(ctx);
    expect(r).toMatchObject({ status: 'ok', levels: { open: 'L0', find: 'L0' } });
    expect(seen).toEqual([
      { kind: 'act.open', params: { url: 'https://shop.example.org/' } },
      { kind: 'act.sequence', params: { steps: [{ kind: 'act.assert', with: { textContains: 'tea' } }] }, tab: 7, item: 0 },
      { kind: 'act.sequence', params: { steps: [{ kind: 'act.assert', with: { textContains: 'mug' } }] }, tab: 7, item: 1 },
    ]);
    expect(ctx.ledger.entries[0]).toMatchObject({ level: 'L0', risk: 'read', target: 'search', located: { level: 'L0', score: 0.95, name: 'Search' } });
  });

  it('per-run executors take precedence over the registry and never replace the AI router', async () => {
    undo.push(registerStep('act.read', async () => ok({ value: 'global' })));
    const ai = fixedRouter({ price: 1 });
    const r = act([
      { id: 'read', kind: 'act.read', with: { css: 'main', as: 'text' } },
      { id: 'facts', kind: 'ai.extract', instruction: 'Extract.', input: '{{steps.read.value}}', output: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] }, route: 'local_only', checks: [] },
    ]);
    const executors = { 'act.read': async () => ok({ value: 'per run' }), 'ai.extract': async () => ok({ price: 99 }) };
    const res = await runRecipe(makeCtx({ recipe: r, executors, ai }));
    expect(res.outputs).toEqual({ read: { value: 'per run' }, facts: { price: 1 } });
    expect(ai.calls).toEqual([{ stepId: 'facts', input: 'per run' }]);
    expect((await runRecipe(makeCtx({ recipe: r, ai: fixedRouter() }))).outputs.read).toEqual({ value: 'global' });
  });

  it('PAUSED from an act step pauses the run; resume starts at the step with approval', async () => {
    const approvals: boolean[] = [];
    undo.push(registerStep('act.click', async (_p, env) => {
      approvals.push(env.approved);
      return env.approved ? ok({}) : err(onceError('PAUSED', 'waiting for approval in the inbox'));
    }));
    const r = act([
      { id: 'open', kind: 'act.read', with: { css: 'main', as: 'text' } },
      { id: 'order', kind: 'act.click', target: 'placeOrder' },
      { id: 'again', kind: 'act.click', target: 'placeOrder' },
    ]);
    const withTarget = { ...r, targets: { placeOrder: { description: 'Place order button', role: 'button', commit: true, binding: 'shop' } }, setup: { bindings: [{ id: 'shop', purpose: 'Shop buttons', page: 'https://shop.example.org/', kind: 'targets', targets: ['placeOrder'] }] } } as never;
    undo.push(registerStep('act.read', async () => ok({ value: 'cart' })));
    const ctx = makeCtx({ recipe: withTarget });
    const paused = await runRecipe(ctx);
    expect(paused).toMatchObject({ status: 'paused', error: { code: 'PAUSED', stepId: 'order' }, outputs: { open: { value: 'cart' } } });
    const resumed = await runRecipe(makeCtx({ recipe: withTarget }), { stepIndex: 1, outputs: paused.outputs, tabId: 3, approved: true });
    expect(resumed.status).toBe('paused');   // only the approved step skips the pause
    expect(approvals).toEqual([false, true, false]);
    expect(resumed.outputs).toEqual({ open: { value: 'cart' }, order: {} });
  });
});

describe('runRecipe: receipts and debug hooks', () => {
  it('sends a counts-only receipt for real runs, not for test runs', async () => {
    const receipt = vi.fn(async (_r: RunReceipt) => {});
    const r = recipe({ steps: [textStep('page', 'x'), extract({ input: 'x' })] });
    await runRecipe(makeCtx({ recipe: r, receipt }));
    expect(receipt).toHaveBeenCalledWith({ recipeId: 'test-recipe', version: '1.0.0', ok: true, levels: { L0: 0, L1: 1, L2: 0 }, ms: expect.any(Number) });
    await runRecipe(makeCtx({ recipe: r, receipt, mode: 'test' }));
    expect(receipt).toHaveBeenCalledTimes(1);
  });

  it('a failing receipt never changes the result', async () => {
    const res = await runRecipe(makeCtx({ receipt: async () => { throw new Error('offline'); } }));
    expect(res.status).toBe('ok');
  });

  it('calls beforeStep and afterStep around every execution', async () => {
    const log: string[] = [];
    const hooks = {
      beforeStep: async (s: Step, item: Json | undefined) => { log.push(`before ${s.id} ${JSON.stringify(item ?? null)}`); },
      afterStep: async (s: Step, r: { ok: boolean }, e: { stepId: string }) => { log.push(`after ${s.id} ${r.ok} ${e.stepId}`); },
    };
    const r = recipe({ inputs: [listInput], steps: [textStep('a', 'x'), textStep('b', '{{item}}', { forEach: '{{inputs.items}}' })] });
    await runRecipe(makeCtx({ recipe: r, hooks, mode: 'debug', inputs: { items: [1, 2] }, ai: fixedRouter() }));
    expect(log).toEqual(['before a null', 'after a true a', 'before b 1', 'after b true b', 'before b 2', 'after b true b']);
  });
});
