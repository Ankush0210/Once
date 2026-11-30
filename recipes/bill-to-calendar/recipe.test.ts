import { expect, it } from 'vitest';
import { recipeSuite, runCase, type RecipePackage } from '../_harness';

const extra = (pkg: RecipePackage) => {
  it('the calendar file is an all-day event on the due date, with the payee and amount', async () => {
    const run = await runCase(pkg, pkg.cases.find((c) => c.id === 't01')!, { mode: 'L0' });
    expect(run.host.confirms).toHaveLength(1);
    expect(run.host.confirms[0]!.summary).toContain('2026-12-15');
    const ics = run.host.downloads[0]!;
    expect(ics).toMatchObject({ name: 'pay-riverbend-utilities-86-4.ics', mime: 'text/calendar' });
    expect(ics.data).toContain('DTSTART;VALUE=DATE:20261215');
    expect(ics.data).toContain('SUMMARY:Pay Riverbend Utilities: 86.4');
  });

  it('a reminder time makes a timed event', async () => {
    const tc = { ...pkg.cases.find((c) => c.id === 't03')!, inputs: { time: '09:30' } };
    const run = await runCase(pkg, tc, { mode: 'L1' });
    expect(run.host.downloads[0]!.data).toContain('DTSTART:20270108T093000');
  });

  it('a model answer not found on the page fails the check and is not saved', async () => {
    const tc = pkg.cases.find((c) => c.id === 't03')!;
    const run = await runCase(pkg, { ...tc, expected: { 'bill.amount': 99.99 } }, { mode: 'L1', consent: 'never' });
    expect(run.result.status).not.toBe('ok');
    expect(run.host.downloads).toHaveLength(0);
    expect(run.device.calls).toHaveLength(2);   // first try and the retry with the failures
  });
};

recipeSuite(import.meta.url, { extra });
