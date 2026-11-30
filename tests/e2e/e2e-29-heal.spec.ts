// E2E-29 (D5): heal. price-stock-alert set up on the v1 product page runs at L0; the page switches to v2, the saved
// rules fail, on-device AI answers (L1) and the binding is healed after that run from that answer, with no further
// model call; the next run is L0 again.
import { expect, test, type Ext } from './fixtures/extension';
import { resetDemo, setDemoPages } from './fixtures/demo';
import { named, PICK, type FakeScriptFile } from './fixtures/fake-ai';
import { DEMO } from './fixtures/paths';
import type { Page } from '@playwright/test';

const URL = `${DEMO.pages}/product`;
const PICKS = { price: named('\\$\\d+\\.\\d\\d'), inStock: named('In stock|Available now') };
const pickAndExtract = (price: number): FakeScriptFile => ({
  L1: { rules: [{ match: PICK, pick: PICKS }, { match: 'Extract the current price', json: { price, inStock: true } }] },
  L2: { available: false, rules: [] },
});
const noModel: FakeScriptFile = { L1: { rules: [] }, L2: { available: false, rules: [] } };

interface B { createdBy: string; status: string; staleCount: number; rules?: { field: string; from: { css?: string } }[]; previous?: unknown }
const binding = async (ext: Ext) => (await ext.get<Record<string, B>>('bindings:price-stock-alert'))?.product;

async function runNow(ext: Ext, panel: Page) {
  await panel.goto(ext.url('/library/price-stock-alert'));
  const started = Date.now();
  await panel.getByRole('button', { name: 'Run now' }).click();
  await expect(panel.getByTestId('run-summary')).toContainText('Finished.', { timeout: 30_000 });
  const run = await ext.waitForRun('price-stock-alert', { stepId: 'alert', after: started });
  return Object.fromEntries(run.map((e) => [e.stepId, e]));
}

test('E2E-29 heal: v1 → v2 → L1 → heal → next run L0', async ({ ext, panel, context, downloads }) => {
  await resetDemo(context);
  await ext.patchInstalled('price-stock-alert', { inputs: { url: URL, target: 20 } });

  // Set up on v1 with on-device picks.
  await ext.fakeAi(pickAndExtract(24.99));
  await panel.goto(ext.url('/library/price-stock-alert'));
  await panel.getByRole('button', { name: 'Set up again' }).click();
  await expect(panel.locator('li[data-binding="product"][data-status]')).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Save setup' }).click();
  await expect.poll(async () => (await binding(ext))?.createdBy).toBe('L1');
  const v1 = (await binding(ext))!;

  // Run 1 on v1: the saved rules read the facts (L0).
  await ext.fakeAi(noModel);
  expect((await runNow(ext, panel)).facts).toMatchObject({ level: 'L0', verdict: 'pass' });

  // The page switches to v2: the rules fail, the device answers (L1), and the binding is healed after the run.
  await setDemoPages(context, { layout: 'v2' });
  await ext.fakeAi(pickAndExtract(24.99));
  const second = await runNow(ext, panel);
  expect(second.facts).toMatchObject({ level: 'L1', verdict: 'pass', leftDevice: false });
  expect(second.facts!.reason).toMatch(/binding rule failed.*Nano passed/);
  await expect.poll(async () => (await binding(ext))?.status).toBe('ok');
  const healed = (await binding(ext))!;
  expect(healed).toMatchObject({ createdBy: 'L1', staleCount: 0 });
  expect(healed.previous).toBeDefined();                               // kept for rollback
  expect(healed.rules).not.toEqual(v1.rules);
  const calls = await ext.fakeCalls();
  expect(calls.every((c) => c.level === 'L1')).toBe(true);
  // Heal rebuilt the rules from the run's own on-device answer (LLD §8.2 step 1): no pick call, only the extract.
  expect(calls.some((c) => c.text.startsWith('You choose page elements'))).toBe(false);
  expect(await ext.get<{ fields?: Record<string, unknown> }>('pending:price-stock-alert')).toMatchObject({ fields: {} });   // used up

  // Run 3 on v2 (the price dropped): L0 again with the healed rules, no model call, and the alert fires.
  await setDemoPages(context, { price: 19.99 });
  await ext.fakeAi(noModel);
  const third = await runNow(ext, panel);
  expect(third.facts).toMatchObject({ level: 'L0', verdict: 'pass' });
  expect(third.alert).toMatchObject({ kind: 'code.notify', level: 'code' });
  expect(await ext.fakeCalls()).toEqual([]);
  await expect.poll(async () => (await ext.notifications()).map((n) => `${n.title}: ${n.message}`)).toEqual(['Price dropped: Now 19.99']);
  expect(downloads).toEqual([]);
});
