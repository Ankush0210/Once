import { expect, it } from 'vitest';
import { recipeSuite, runCase, type RecipePackage } from '../_harness';

const extra = (pkg: RecipePackage) => {
  it('the model sees only the changed lines, never the unchanged rest of the page', async () => {
    const run = await runCase(pkg, pkg.cases.find((c) => c.id === 't01')!, { mode: 'L1' });
    expect(run.device.calls).toHaveLength(1);
    const sent = run.device.calls[0]!.prompt.userText;
    expect(sent).toContain('Results for the autumn term are now posted');
    expect(sent).toContain('have not been posted yet');            // the removed line
    expect(sent).not.toContain('Questions about your results');    // unchanged
    expect(sent).toContain('User cares about: my exam results');
  });

  it('the first run (no snapshot yet) judges the whole page once', async () => {
    const tc = { ...pkg.cases.find((c) => c.id === 't01')!, inputs: { url: 'http://localhost:5174/demo-pages/results' } };
    const run = await runCase(pkg, tc, { mode: 'L1' });
    expect(run.result.outputs.changed).toMatchObject({ changed: true, first: true });
    expect(run.device.calls).toHaveLength(1);
  });
};

recipeSuite(import.meta.url, { extra });
