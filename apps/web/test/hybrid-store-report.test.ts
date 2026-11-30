// The Create tab's Nano runs as the listing's test report, and the publish request built from it.
import { describe, expect, it } from 'vitest';
import { contentHash, TestReportSchema, type Recipe } from '@once/spec';
import { PublishRecipeRequestSchema } from '@once/store-client';
import type { RunReport, StepRecord } from '../src/hybrid/engine';
import { publishRequestFrom, testReportFromRuns } from '../src/hybrid/store/report';

const recipe = {
  specVersion: 1, id: 'bill-due-date', version: '1.0.0', kind: 'transform', category: 'money',
  title: 'Bill to reminder', description: 'Pull the biller, amount and due date out of a pasted bill.',
  tags: ['bills', 'money'],
  trigger: { type: 'manual' }, permissions: ['cloud.ai'],
  inputs: [{ key: 'billText', label: 'Bill text', kind: 'longtext', required: true, scope: 'run' }],
  steps: [
    { id: 'read', kind: 'code.read_selection', with: {} },
    {
      id: 'facts', kind: 'ai.extract', instruction: 'Extract the biller.', input: '{{inputs.billText}}',
      output: { type: 'object', properties: { biller: { type: 'string' } }, required: ['biller'] }, route: 'local_first', checks: [],
    },
  ],
} as unknown as Recipe;

const step = (over: Partial<StepRecord>): StepRecord => ({ stepId: 'facts', kind: 'ai.extract', level: 'L1', ms: 5, ok: true, reason: '', leftDevice: false, ...over });
const run = (i: number, ok: boolean, steps: StepRecord[], ms: number): RunReport => ({
  runId: `r${i}`, ok, ms, steps,
  calls: { L1: steps.filter((s) => s.level === 'L1').length, L2: steps.filter((s) => s.level === 'L2').length },
});

const RUNS = [
  run(1, true, [step({ stepId: 'read', kind: 'code.read_selection', level: 'code' }), step({ output: { biller: 'Secret Water Co' } })], 100),
  // Nano failed the checks, the cloud answered: the case counts as L2.
  run(2, true, [step({ stepId: 'read', kind: 'code.read_selection', level: 'none' }), step({ ok: false, failedChecks: ['grounded'] }), step({ level: 'L2', attempt: 2 })], 300),
  run(3, false, [step({ level: 'L1', ok: false, failedChecks: ['grounded', 'schema'] })], 200),
  run(4, true, [step({ level: 'L1' })], 120),
];

describe('testReportFromRuns', () => {
  it('one case per run, with totals, level counts, medians and the recipe hash', async () => {
    const r = await testReportFromRuns(recipe, RUNS, 1234);
    expect(TestReportSchema.safeParse(r).success).toBe(true);
    expect(r).toMatchObject({ id: 'bill-due-date', version: '1.0.0', n: 4, pass: 3, levels: { L0: 0, L1: 3, L2: 1 }, at: 1234 });
    expect(r.contentHash).toBe(await contentHash(recipe));
    expect(r.medianMs).toEqual({ L1: 120, L2: 300 });
    expect(r.cases.map((c) => c.id)).toEqual(['run-1', 'run-2', 'run-3', 'run-4']);
    expect(r.cases[0]!.levels).toEqual({ read: 'code', facts: 'L1' });
    expect(r.cases[1]!.levels).toEqual({ read: 'skipped', facts: 'L2' });
    expect(r.cases[2]).toMatchObject({ pass: false, failedChecks: ['grounded', 'schema'], ms: 200 });
  });

  it('a code-only run counts as L0 and keeps no outputs or text', async () => {
    const r = await testReportFromRuns(recipe, [run(1, true, [step({ stepId: 'read', kind: 'code.read_selection', level: 'code', output: 'pasted text' })], 7)], 1);
    expect(r.levels).toEqual({ L0: 1, L1: 0, L2: 0 });
    expect(JSON.stringify(r)).not.toContain('pasted text');
    expect(JSON.stringify(await testReportFromRuns(recipe, RUNS, 1))).not.toContain('Secret Water');
  });
});

describe('publishRequestFrom', () => {
  const form = { title: ' Bill reminder ', description: ' Finds the due date. ', category: 'money' as const, price: '2.50' };

  it('builds a valid request with the listing, report and studio provenance; never test cases', async () => {
    const report = await testReportFromRuns(recipe, RUNS.filter((r) => r.calls.L2 === 0), 1);
    const req = publishRequestFrom(recipe, form, report, false);
    expect(PublishRecipeRequestSchema.safeParse(req).error?.issues).toBeUndefined();
    expect(req.listing).toEqual({
      title: 'Bill reminder', description: 'Finds the due date.', category: 'money',
      tags: ['bills', 'money'], price: { amount: 250, currency: 'USD' }, changelog: 'First version',
    });
    expect(req.provenance).toEqual({ source: 'studio', model: 'Gemini Nano' });
    expect(req).not.toHaveProperty('testCases');
    expect(req.testReport).toBe(report);
  });

  it('names the cloud when a run used it, and labels simulated runs as fake AI', async () => {
    const report = await testReportFromRuns(recipe, RUNS, 1);
    expect(publishRequestFrom(recipe, { ...form, price: '' }, report, false)).toMatchObject({
      provenance: { source: 'studio', model: 'Gemini Nano + cloud' }, listing: { price: { amount: 0 } },
    });
    expect(publishRequestFrom(recipe, form, report, true).provenance).toEqual({ source: 'fake-ai-local' });
  });
});
