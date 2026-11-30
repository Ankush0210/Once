import { expect, it } from 'vitest';
import { recipeSuite, runCase, sentenceOf, type Fill, type RecipePackage } from '../_harness';

/** Key points in the required "- " list form, taken from the page. */
const fill: Fill = (step, _tc, page) => (step.id === 'notes' ? { keyPoints: `- ${sentenceOf(page.text, 150)}` } : undefined);

const extra = (pkg: RecipePackage) => {
  const byId = (id: string) => pkg.cases.find((c) => c.id === id)!;

  it('the notes shown and copied are the title, summary, key points and source link', async () => {
    const run = await runCase(pkg, byId('t03'), { mode: 'L1', fill, dryRun: false });
    const text = run.host.clipboard[0]!;
    expect(run.host.shown).toEqual([text]);
    expect(text.split('\n')[0]).toBe('How to fix a flat bike tyre');
    expect(text).toMatch(/\n\n- \S.*\n\nSource: https:\/\/notes\.example\.org\/howto-bike$/);
    expect(run.host.confirms[0]).toMatchObject({ stepId: 'copy' });
  });

  it('only the first 6,000 characters of a long page reach the model', async () => {
    const run = await runCase(pkg, byId('t10'), { mode: 'L1', fill });
    const sent = run.device.calls[0]!.prompt.userText;
    expect(sent).toContain('Section 1.');
    expect(sent).not.toContain('far past the reading limit');
  });

  it('key points that are not a "- " list fail the pattern check on device twice and in the cloud; nothing is copied', async () => {
    const prose: Fill = (step) => (step.id === 'notes' ? { keyPoints: 'Just one long sentence.' } : undefined);
    const run = await runCase(pkg, byId('t04'), { mode: 'L1', fill: prose, consent: 'always' });
    expect(run.device.calls).toHaveLength(2);
    expect(run.cloud.calls).toHaveLength(1);
    expect(run.result).toMatchObject({ status: 'failed', error: { code: 'VERIFY_FAILED' } });
    expect(run.ctx.ledger.entries.find((e) => e.stepId === 'notes')).toMatchObject({ level: 'L2', failedChecks: ['pattern'] });
    expect(run.host.clipboard).toHaveLength(0);
  });

  it('the consent preview is exactly the page text sent to the cloud', async () => {
    const run = await runCase(pkg, byId('t11'), { mode: 'L2', fill });
    const e = run.ctx.ledger.entries.find((x) => x.stepId === 'notes')!;
    expect(e).toMatchObject({ level: 'L2', leftDevice: true });
    expect(e.sentPreview).toBe(run.cloud.calls[0]!.prompt.userText.slice(0, 500));
    expect(e.sentPreview).toContain('Parking permits');
  });
};

recipeSuite(import.meta.url, { fill, extra });
