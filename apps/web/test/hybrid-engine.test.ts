// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import { validateRecipe, type Recipe } from '@once/spec';
import { buildAutomation, runAutomation, summarize, textInputKey, type HybridDeps } from '../src/hybrid/engine';
import { SAMPLE_BILLS } from '../src/hybrid/samples';

const recipe = {
  specVersion: 1, id: 'bill-due-date', version: '1.0.0', kind: 'transform', category: 'money',
  title: 'Bill to reminder', description: 'Pull the biller, amount and due date out of a pasted bill.',
  trigger: { type: 'manual' }, permissions: ['cloud.ai'],
  inputs: [{ key: 'billText', label: 'Bill text', kind: 'longtext', required: true, scope: 'run' }],
  steps: [{
    id: 'facts', kind: 'ai.extract',
    instruction: 'Extract who the bill is from, the amount due and the due date.',
    input: '{{inputs.billText}}',
    output: { type: 'object', properties: { biller: { type: 'string' }, amount: { type: 'number' }, dueDate: { type: 'string', format: 'date' } }, required: ['biller', 'amount', 'dueDate'] },
    route: 'local_first',
    checks: [{ type: 'grounded', fields: ['amount', 'dueDate'] }],
  }],
} as unknown as Recipe;

const deps = (device: FakeAIClient, cloud: FakeAIClient): HybridDeps => ({ device, cloud, builderCloud: cloud, policy: DEFAULT_POLICY });

describe('hybrid demo engine', () => {
  it('the test recipe is valid', () => {
    expect(validateRecipe(recipe, { allowLocalhost: true }).ok).toBe(true);
    expect(textInputKey(recipe)).toBe('billText');
  });

  it('runs on Nano with zero cloud calls when the answer verifies', async () => {
    const device = new FakeAIClient('L1', [{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    const cloud = new FakeAIClient('L2', []);
    const r = await runAutomation(deps(device, cloud), recipe, SAMPLE_BILLS[0]!, { allowCloud: false, runId: 'r1' });
    expect(r.ok).toBe(true);
    expect(r.steps[0]).toMatchObject({ level: 'L1', verdict: 'pass', leftDevice: false, output: { amount: 48.2 } });
    expect(r.calls).toEqual({ L1: 1, L2: 0 });
    expect(cloud.calls).toHaveLength(0);
    expect(device.calls[0]!.text).toContain('Northfield Water Services'); // the pasted bill reached the prompt
  });

  it('an ungrounded answer is retried on Nano, and never sent to the cloud when cloud is not allowed', async () => {
    const device = new FakeAIClient('L1', [{ json: { biller: 'X', amount: 999, dueDate: '2030-01-01' } }]);
    const cloud = new FakeAIClient('L2', [{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    const r = await runAutomation(deps(device, cloud), recipe, SAMPLE_BILLS[0]!, { allowCloud: false, runId: 'r2' });
    expect(r.ok).toBe(false);
    expect(r.calls.L1).toBe(2);
    expect(cloud.calls).toHaveLength(0);
    expect(r.steps[0]).toMatchObject({ level: 'L1', ok: false, leftDevice: false });
    expect(r.steps[0]!.reason).toMatch(/grounded \(amount\).*not in the source text.*consent declined/);
  });

  it('with cloud allowed, a twice-failed Nano answer escalates once and verifies', async () => {
    const device = new FakeAIClient('L1', [{ json: { biller: 'X', amount: 999, dueDate: '2030-01-01' } }]);
    const cloud = new FakeAIClient('L2', [{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    const r = await runAutomation(deps(device, cloud), recipe, SAMPLE_BILLS[0]!, { allowCloud: true, runId: 'r3' });
    expect(r.ok).toBe(true);
    expect(r.steps[0]).toMatchObject({ level: 'L2', leftDevice: true });
    expect(r.calls).toEqual({ L1: 2, L2: 1 });
  });

  it('summarize counts on-device runs and cloud calls', () => {
    const ok = { runId: 'a', ok: true, ms: 1000, steps: [], calls: { L1: 1, L2: 0 } };
    const esc = { runId: 'b', ok: true, ms: 3000, steps: [], calls: { L1: 2, L2: 1 } };
    expect(summarize([ok, ok, esc])).toEqual({ runs: 3, ok: 3, onDevice: 2, cloudCalls: 1, deviceCalls: 4, medianMs: 1000 });
  });

  it('with cloud allowed and Nano unavailable, "sent" is the whole input, not the router\'s 500-character preview', async () => {
    const device = new FakeAIClient('L1', { available: false, rules: [] });
    const cloud = new FakeAIClient('L2', [{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    const long = `${SAMPLE_BILLS[0]!}\n${'Account notes. '.repeat(80)}`;
    const r = await runAutomation(deps(device, cloud), recipe, long, { allowCloud: true, runId: 'r4' });
    expect(r.calls).toEqual({ L1: 0, L2: 1 });
    expect(long.length).toBeGreaterThan(1000);
    expect(r.steps[0]!.sent).toBe(cloud.calls[0]!.prompt.userText);
    expect(r.steps[0]!.sent).toContain(long.trim().slice(-200).trim());
  });

  it('with confirm (the extension), each cloud send asks first with exactly what is sent; a no sends nothing', async () => {
    for (const yes of [false, true]) {
      const device = new FakeAIClient('L1', { available: false, rules: [] });
      const cloud = new FakeAIClient('L2', [{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
      const asked: string[] = [];
      const confirm = async (q: { preview: string }) => { asked.push(q.preview); return yes; };
      const r = await runAutomation(deps(device, cloud), recipe, SAMPLE_BILLS[0]!, { allowCloud: true, runId: 'r5', confirm });
      expect(asked).toHaveLength(1);
      expect(r.calls.L2).toBe(yes ? 1 : 0);
      expect(cloud.calls).toHaveLength(yes ? 1 : 0);
      if (yes) expect(cloud.calls[0]!.prompt.userText).toBe(asked[0]);
    }
  });
});

const plan = {
  title: 'Bill to reminder', summary: 'Reads a pasted bill and pulls out the biller, amount and due date.',
  kind: 'transform', trigger: 'manual',
  inputs: [{ key: 'billText', label: 'Bill text', kind: 'longtext' }], targets: [],
  steps: [{ kind: 'ai.extract', does: 'Pull out who the bill is from, the amount and the due date.' }],
  permissions: ['cloud.ai'], questions: [],
};

describe('buildAutomation (cloud, once)', () => {
  const builderDeps = (builderCloud: FakeAIClient): HybridDeps => ({ ...deps(new FakeAIClient('L1', []), new FakeAIClient('L2', [])), builderCloud });

  it('plans, drafts and validates a recipe; every cloud prompt is reported', async () => {
    const cloud = new FakeAIClient('L2', [{ json: plan, times: 1 }, { json: { recipe: JSON.stringify(recipe) } }]);
    const sent: string[] = [];
    const r = await buildAutomation(builderDeps(cloud), 'Pull the biller, amount and due date out of a pasted bill.', { onSend: (t) => sent.push(t) });
    expect(r.ok ? r.value.recipe.id : r.error).toBe('bill-due-date');
    expect(r.ok && r.value.planTitle).toBe('Bill to reminder');
    expect(cloud.calls).toHaveLength(2); // plan + draft
    expect(sent).toEqual(cloud.calls.map((c) => c.prompt.userText));
    expect(sent[0]).toContain('Pull the biller, amount and due date');
  });

  it('rejects a recipe with no AI step to run on device', async () => {
    const noAI = { ...recipe, steps: [{ id: 'copy', kind: 'code.copy', confirm: true, with: { text: '{{inputs.billText}}' } }], permissions: ['clipboard.write'] };
    expect(validateRecipe(noAI, { allowLocalhost: true }).ok).toBe(true);
    const cloud = new FakeAIClient('L2', [{ json: plan, times: 1 }, { json: { recipe: JSON.stringify(noAI) } }]);
    const r = await buildAutomation(builderDeps(cloud), 'Copy a bill.');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatchObject({ code: 'INVALID_RECIPE', message: expect.stringMatching(/no AI step/) });
  });

  it('reports nothing sent when the cloud is unavailable', async () => {
    const cloud = new FakeAIClient('L2', { available: false, rules: [] });
    const sent: string[] = [];
    const r = await buildAutomation(builderDeps(cloud), 'Anything.', { onSend: (t) => sent.push(t) });
    expect(!r.ok && r.error.code).toBe('CLOUD_UNAVAILABLE');
    expect(sent).toEqual([]);
    expect(cloud.calls).toHaveLength(0);
  });
});
