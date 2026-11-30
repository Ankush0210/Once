import { expect, it } from 'vitest';
import { recipeSuite, runCase, type RecipePackage } from '../_harness';

const extra = (pkg: RecipePackage) => {
  const byId = (id: string) => pkg.cases.find((c) => c.id === id)!;

  it('proposes closing in the inbox and closes nothing itself (no background side effects)', async () => {
    const run = await runCase(pkg, byId('t01'), { mode: 'L1' });
    expect(run.host.inboxItems).toEqual([expect.objectContaining({
      kind: 'info', recipeId: 'weekly-tab-tidy', title: 'Tab tidy: some tabs can be closed', action: { type: 'close_tabs', ids: [12, 13] },
    })]);
    expect(run.host.closed).toEqual([]);
    expect(run.host.confirms).toEqual([]);
    expect(run.ctx.mode).toBe('background');
  });

  it('the model sees the tab list, the keep list and the time', async () => {
    const run = await runCase(pkg, byId('t05'), { mode: 'L1' });
    const sent = run.device.calls[0]!.prompt.userText;
    expect(sent).toContain('Keep: ["wiki.example.org"]');
    expect(sent).toContain('"url":"https://forum.example.org/t/88"');
    expect(sent).toMatch(/^Now: \d{13}$/m);
  });

  it('an id that is not one of the open tabs fails the grounding check; nothing is proposed', async () => {
    const tc = byId('t03');
    const run = await runCase(pkg, { ...tc, expected: { 'sort.closeIds': [31, 999] } }, { mode: 'L1' });
    expect(run.result).toMatchObject({ status: 'failed', error: { code: 'VERIFY_FAILED' } });
    expect(run.device.calls).toHaveLength(2);
    expect(run.host.inboxItems).toHaveLength(0);
  });

  it('on-device only: with the device unavailable the run fails, and the tab list never goes to the cloud', async () => {
    const run = await runCase(pkg, byId('t01'), { mode: 'L1', deviceAvailable: false });
    expect(run.result).toMatchObject({ status: 'failed', error: { code: 'DEVICE_UNAVAILABLE' } });
    expect(run.cloud.calls).toHaveLength(0);
    expect(run.ctx.ledger.entries.every((e) => !e.leftDevice)).toBe(true);
  });
};

recipeSuite(import.meta.url, { extra });
