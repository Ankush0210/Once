import { expect, it } from 'vitest';
import { actOptions, actTests, loadRecipe, recipeSuite, runActCase, type RecipePackage } from '../_harness';

const pkg = loadRecipe(import.meta.url);
const byId = (id: string) => pkg.cases.find((c) => c.id === id)!;

const extra = (p: RecipePackage) => {
  actTests(p);

  it('TESTING §9.4: read mail → extract (L1) → portal form filled → Submit is a commit, recorded in the dry run', async () => {
    const run = await runActCase(p, byId('t01'), { mode: 'L1' });
    expect(run.result).toMatchObject({ status: 'ok', levels: { mail: 'code', issue: 'L1', fillTitle: 'L0', submit: 'L0' } });
    expect(run.device.calls).toHaveLength(1);
    expect(run.device.calls[0]!.prompt.userText).toContain('asset tag PR-3301');
    const typed = run.world.tabs.actions.filter((a) => a.action.type === 'type').map((a) => (a.action as { text: string }).text);
    expect(typed[0]).toBe('Printer on floor 3 keeps jamming');
    expect(typed[1]).toMatch(/\n\nReported by Lena Fischer by email\.$/);
    expect(run.ctx.ledger.entries.find((e) => e.stepId === 'submit')).toMatchObject({ risk: 'commit', dryRun: true, reason: 'would click "Submit"' });
    expect(run.world.tabs.actions.map((a) => a.name)).not.toContain('Submit');
  });

  it('v2 portal: renamed fields are re-located, and Submit request is still a commit', async () => {
    const run = await runActCase(p, byId('t02'), { mode: 'L2' });
    expect(run.result.status).toBe('ok');
    expect(run.result.staleBindings).toEqual(['portal']);
    expect(run.ctx.ledger.entries.find((e) => e.stepId === 'submit')).toMatchObject({ risk: 'commit', reason: 'would click "Submit request"' });
  });

  it('a reporter name not in the email fails grounding twice on device; with cloud refused, nothing is typed', async () => {
    const tc = byId('t03');
    const run = await runActCase(p, { ...tc, expected: { ...tc.expected, 'issue.reporter': 'Someone Else' } }, { mode: 'L1', consent: 'never' });
    expect(run.result).toMatchObject({ status: 'stopped', error: { code: 'CONSENT_DECLINED', stepId: 'issue' } });
    expect(run.device.calls).toHaveLength(2);
    expect(run.cloud.calls).toHaveLength(0);
    expect(run.world.tabs.actions).toHaveLength(0);
  });

  it('the consent preview is exactly the mail text sent to the cloud', async () => {
    const run = await runActCase(p, byId('t11'), { mode: 'L2' });
    const e = run.ctx.ledger.entries.find((x) => x.stepId === 'issue')!;
    expect(e).toMatchObject({ level: 'L2', leftDevice: true });
    expect(e.sentPreview).toBe(run.cloud.calls[0]!.prompt.userText.slice(0, 500));
    expect(e.sentPreview).toContain('The E and R keys');
  });
};

recipeSuite(import.meta.url, { ...actOptions(pkg), extra });
