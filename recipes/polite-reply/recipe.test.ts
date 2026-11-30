import { expect, it } from 'vitest';
import { recipeSuite, runCase, type RecipePackage } from '../_harness';

const extra = (pkg: RecipePackage) => {
  const tc = () => pkg.cases.find((c) => c.id === 't01')!;

  it('TESTING §9.5: offline, the on-device rewrite still works', async () => {
    const run = await runCase(pkg, tc(), { mode: 'L1', online: false, fill: politeFill });
    expect(run.result).toMatchObject({ status: 'ok', levels: { reply: 'L1' }, calls: { L1: 1, L2: 0 } });
    expect(run.host.clipboard).toEqual([politeFill().text]);
  });

  it('TESTING §9.5: offline with the device unavailable, the step is queued, not failed', async () => {
    const run = await runCase(pkg, tc(), { mode: 'L2', online: false, fill: politeFill });
    expect(run.result).toMatchObject({ status: 'queued', error: { code: 'OFFLINE_QUEUED' } });
    expect(run.queued).toHaveLength(1);
    expect(run.cloud.calls).toHaveLength(0);
    expect(run.host.clipboard).toHaveLength(0);
  });

  it('a reply that only echoes the draft fails on device twice, then in the cloud; nothing is copied', async () => {
    const same = (_s: unknown, c: typeof pkg.cases[number]) => ({ text: `Tone: ${String(c.inputs?.tone ?? 'friendly')}\nDraft:\n${String(c.inputs?.draft)}` });
    const run = await runCase(pkg, tc(), { mode: 'L1', fill: same, consent: 'ask', ask: true });
    expect(run.device.calls).toHaveLength(2);
    expect(run.consentAsked).toBe(1);
    expect(run.cloud.calls).toHaveLength(1);
    expect(run.result).toMatchObject({ status: 'failed', error: { code: 'VERIFY_FAILED' } });
    expect(run.ctx.ledger.entries.find((e) => e.stepId === 'reply')).toMatchObject({ level: 'L2', leftDevice: true, failedChecks: ['not_equal_input'] });
    expect(run.host.clipboard).toHaveLength(0);
  });

  it('the consent preview is exactly the text sent to the cloud', async () => {
    const run = await runCase(pkg, pkg.cases.find((c) => c.id === 't11')!, { mode: 'L2', fill: politeFill });
    const e = run.ctx.ledger.entries.find((x) => x.stepId === 'reply')!;
    expect(e.sentPreview).toBe(run.cloud.calls[0]!.prompt.userText.slice(0, 500));
    expect(e.sentPreview).toContain('You forgot to book the room.');
  });
};

/** A rewrite that differs from the draft (the not_equal_input check). */
const politeFill = () => ({ text: 'Hi, thanks for your patience. Could we sort this out together today? Thank you.' });

recipeSuite(import.meta.url, { fill: politeFill, extra });
