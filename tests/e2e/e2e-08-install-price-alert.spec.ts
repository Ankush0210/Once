// E2E-08 (E6): install price-stock-alert from the store (seeded emulator): permissions → settings → configure
// at L1 (fake on-device picks) → dry run, whose AI step already runs from the saved rules at L0 → turn on.
import { expect, storeReady, test } from './fixtures/extension';
import { resetDemo } from './fixtures/demo';
import { named, PICK } from './fixtures/fake-ai';
import { DEMO } from './fixtures/paths';

test('E2E-08 install price-stock-alert → configure at L1 → first run L0', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  await resetDemo(context);
  await ext.removeInstalled('price-stock-alert');                      // the starter-pack copy
  await ext.fakeAi({
    L1: { rules: [{ match: PICK, pick: { price: named('\\$24\\.99'), inStock: named('In stock') } }] },
    L2: { available: false, rules: [] },
  });

  await panel.goto(ext.url('/store/l/price-stock-alert'));
  await expect(panel.getByRole('heading', { level: 1, name: 'Price and stock alert' })).toBeVisible();
  await panel.getByRole('link', { name: 'Install', exact: true }).click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Install Price and stock alert' })).toBeVisible();
  await panel.getByRole('button', { name: 'Allow and continue' }).click();

  await panel.getByLabel('Product page').fill(`${DEMO.pages}/product`);
  await panel.getByLabel('Alert below price').fill('20');
  await panel.getByRole('button', { name: 'Continue' }).click();

  // Configure: the on-device model picks the price and the stock text; the binding is live-tested and kept.
  const row = panel.locator('li[data-binding="product"][data-status]');
  await expect(row).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await expect(row).toContainText('On device');
  const setupCalls = await ext.fakeCalls();
  expect(setupCalls.map((c) => c.level)).toEqual(['L1']);
  await panel.getByRole('button', { name: 'Continue' }).click();
  // The setup is saved when the step is left, asynchronously.
  type Saved = { createdBy: string; rules?: { field: string }[]; status: string };
  await expect.poll(async () => (await ext.get<Record<string, Saved>>('bindings:price-stock-alert'))?.product?.status).toBe('ok');
  const binding = (await ext.get<Record<string, Saved>>('bindings:price-stock-alert'))?.product;
  expect(binding).toMatchObject({ createdBy: 'L1', status: 'ok' });
  expect(binding!.rules!.map((r) => r.field).sort()).toEqual(['inStock', 'price']);

  // The first run (a dry run) reads the facts from the saved rules: L0, no model call.
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });
  const started = Date.now();
  await panel.getByRole('button', { name: 'Start dry run' }).click();
  await expect(panel.getByTestId('run-summary')).toContainText('Finished.');
  const run = await ext.waitForRun('price-stock-alert', { stepId: 'alert', after: started });
  const by = Object.fromEntries(run.map((e) => [e.stepId, e]));
  expect(by.facts).toMatchObject({ kind: 'ai.extract', level: 'L0', attempt: 0, verdict: 'pass', leftDevice: false });
  expect(by.facts!.reason).toContain('binding rules passed');
  expect(by.alert?.level).toBe('skipped');                             // 24.99 is not below 20
  expect(await ext.fakeCalls()).toEqual([]);

  await panel.getByRole('button', { name: 'Continue' }).click();
  await expect(panel.getByLabel('Turn it on now')).toBeChecked();
  await panel.getByRole('button', { name: 'Finish' }).click();
  await expect(panel.getByText('Price and stock alert is ready')).toBeVisible();
  const inst = (await ext.installed())['price-stock-alert']!;
  expect(inst).toMatchObject({ enabled: true, inputs: { url: `${DEMO.pages}/product`, target: 20 } });
  await expect.poll(async () => (await ext.get<Record<string, unknown>>('schedules'))?.['price-stock-alert']).toBeDefined();

  expect(await ext.notifications()).toEqual([]);
  expect(downloads).toEqual([]);
});
