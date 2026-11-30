import type { AIStepEnv, Router } from '@once/runtime';
import { ok } from '@once/spec';
import { expect, it } from 'vitest';
import { recipeSuite, runCase, type RecipePackage } from '../_harness';

const extra = (pkg: RecipePackage) => {
  it('the CSV row has the extracted fields, and the file is named after the receipt date', async () => {
    const run = await runCase(pkg, pkg.cases.find((c) => c.id === 't03')!, { mode: 'L1' });
    expect(run.host.downloads).toEqual([{
      name: 'expense-2026-11-22.csv', mime: 'text/csv',
      data: 'date,merchant,category,total,currency\r\n2026-11-22,Valley Line Rail,travel,18.4,EUR\r\n',
    }]);
  });

  it('the captured receipt image is handed to the AI step', async () => {
    const tc = pkg.cases.find((c) => c.id === 't01')!;
    const seen: (AIStepEnv | undefined)[] = [];
    const ai: Router = {
      runStep: async (_step, _input, _ctx, env) => {
        seen.push(env);
        return { ...ok({ merchant: 'Juniper Street Cafe', date: '2026-11-20', total: 7.24, currency: 'USD', category: 'meals' }), level: 'L1' };
      },
    };
    const run = await runCase(pkg, tc, { mode: 'L1', ctx: { ai } });
    expect(run.result.status).toBe('ok');
    expect(seen).toEqual([{ image: pkg.image(tc.source!.imageFile!) }]);
  });

  it('no visible tab to capture: the run fails before any model call', async () => {
    const run = await runCase(pkg, { ...pkg.cases[0]!, source: {} }, { mode: 'L1' });
    expect(run.result).toMatchObject({ status: 'failed', error: { code: 'STEP_FAILED', stepId: 'shot' } });
    expect(run.device.calls).toHaveLength(0);
  });
};

recipeSuite(import.meta.url, { extra });
