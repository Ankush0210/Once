import { expect, it } from 'vitest';
import { actOptions, actTests, loadRecipe, recipeSuite, runActCase, sentenceOf, type Fill, type RecipePackage } from '../_harness';

const pkg = loadRecipe(import.meta.url);
const byId = (id: string) => pkg.cases.find((c) => c.id === id)!;

/** The extracted facts: phrases copied from the notes (grounded by construction). */
const fill: Fill = (step, tc) =>
  (step.id === 'facts' ? { facts: [sentenceOf(String(tc.inputs?.notes ?? ''), 160)] } : undefined);

const extra = (p: RecipePackage) => {
  actTests(p, { fill });

  it('types the paragraph into that one field only, and never submits the form', async () => {
    const tc = byId('t01');
    const run = await runActCase(p, tc, { mode: 'L1', fill, dryRun: false });
    expect(run.result).toMatchObject({ status: 'ok', levels: { facts: 'L1', answer: 'L1', fill: 'L0', check: 'L0' } });
    expect(run.world.tabs.actions).toEqual([expect.objectContaining({ name: 'Description', action: expect.objectContaining({ type: 'type', text: tc.expected!['answer.text'] }) })]);
    expect(run.host.confirms).toEqual([]);
    expect(await run.world.tabs.url(1)).toBe('http://localhost:5174/demo/portal/tickets');
  });

  it('the rewrite prompt carries the extracted facts', async () => {
    const run = await runActCase(p, byId('t03'), { mode: 'L1', fill });
    expect(run.device.calls[1]!.prompt.userText).toContain('Facts: ["need 2nd monitor for desk 22');
  });

  it('an answer that only echoes the input is rejected on device and in the cloud; nothing is typed', async () => {
    const tc = byId('t11');
    const echo: Fill = (step, c, page) => (step.id === 'answer'
      ? { text: `Kind: question\nFacts: ${JSON.stringify([String(c.inputs?.notes)])}\nNotes:\n${String(c.inputs?.notes)}` } : fill(step, c, page));
    const { 'answer.text': _drop, ...expected } = tc.expected!;
    const run = await runActCase(p, { ...tc, expected }, { mode: 'L1', fill: echo, consent: 'ask', ask: true });
    expect(run.result).toMatchObject({ status: 'failed', error: { code: 'VERIFY_FAILED', stepId: 'answer' } });
    expect(run.ctx.ledger.entries.find((e) => e.stepId === 'answer')).toMatchObject({ level: 'L2', failedChecks: ['not_equal_input'] });
    expect(run.world.tabs.actions).toHaveLength(0);
  });

  it('the consent preview is exactly the notes text sent to the cloud', async () => {
    const run = await runActCase(p, byId('t07'), { mode: 'L2', fill });
    const e = run.ctx.ledger.entries.find((x) => x.stepId === 'facts')!;
    expect(e.sentPreview).toBe(run.cloud.calls[0]!.prompt.userText.slice(0, 500));
    expect(e.sentPreview).toContain('Shared/Plans/2027');
  });
};

recipeSuite(import.meta.url, { ...actOptions(pkg), fill, extra });
