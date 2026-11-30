// E2E-31 (B9): no on-device model. A step that needs AI takes the cloud-assisted path only with consent; declining
// stops the run with a clear message and nothing leaves the device.
import { expect, test, type Ext } from './fixtures/extension';
import { resetDemo, setDemoPages } from './fixtures/demo';
import { noDevice } from './fixtures/fake-ai';
import { DEMO } from './fixtures/paths';
import type { Page } from '@playwright/test';

async function start(ext: Ext, panel: Page): Promise<number> {
  await panel.goto(ext.url('/library/price-stock-alert'));
  const at = Date.now();
  await panel.getByRole('button', { name: 'Run now' }).click();
  return at;
}

test('E2E-31 device unavailable: cloud-assisted with consent; declined → clear message', async ({ ext, panel, context, downloads }) => {
  await resetDemo(context);
  await ext.patchInstalled('price-stock-alert', { inputs: { url: `${DEMO.pages}/product`, target: 30 } });
  await ext.fakeAi(noDevice([{ match: 'Extract the current price', json: { price: 24.99, inStock: true } }]));

  // Accepted: the step runs in the cloud (L2), says why, and the alert fires.
  let at = await start(ext, panel);
  const consent = panel.getByRole('dialog', { name: 'Send to cloud AI?' });
  await expect(consent).toBeVisible();
  await expect(consent).toContainText('Why:');
  await expect(consent).toContainText(/device unavailable/i);
  await expect(consent.getByLabel('Text that will be sent')).toContainText('Blue enamel kettle');
  await consent.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(panel.getByTestId('run-summary')).toContainText('Finished.');
  let run = await ext.waitForRun('price-stock-alert', { stepId: 'alert', after: at });
  const facts = run.find((e) => e.stepId === 'facts')!;
  expect(facts).toMatchObject({ level: 'L2', attempt: 3, verdict: 'pass', leftDevice: true });
  expect(facts.reason).toMatch(/device unavailable.*cloud passed/);
  expect(facts.sentPreview).toContain('Blue enamel kettle');
  await expect(panel.locator('li[data-step="facts"]')).toContainText('Cloud');
  await expect.poll(async () => (await ext.notifications()).map((n) => n.title)).toEqual(['Price dropped']);
  expect((await ext.fakeCalls()).map((c) => c.level)).toEqual(['L2']);

  // Declined: nothing is sent and the run ends with a message that says why.
  await setDemoPages(context, { price: 22.5 });
  await ext.fakeAi(noDevice([{ match: 'Extract the current price', json: { price: 22.5, inStock: true } }]));
  at = await start(ext, panel);
  await expect(consent).toBeVisible();
  await consent.getByRole('button', { name: "Don't send" }).click();
  const summary = panel.getByTestId('run-summary');
  await expect(summary).toContainText('Stopped.');
  await expect(summary).toContainText('cloud AI was not allowed');
  run = await ext.waitForRun('price-stock-alert', { stepId: 'facts', after: at });
  const declined = run.find((e) => e.stepId === 'facts')!;
  expect(declined).toMatchObject({ leftDevice: false });
  expect(declined.sentPreview).toBeUndefined();
  expect(declined.reason).toMatch(/consent|declined|not allowed/i);
  expect(run.some((e) => e.stepId === 'alert' && e.level !== 'skipped')).toBe(false);
  expect(await ext.fakeCalls()).toEqual([]);
  expect((await ext.notifications()).map((n) => n.title)).toEqual(['Price dropped']);   // no second alert
  expect(downloads).toEqual([]);
});
