// E2E-30 (B7): offline. polite-reply still works at L1 with the network off. When the step needs the cloud (no
// on-device model) it is queued to the Inbox instead, and it runs again, with the same draft, once back online.
import { expect, test } from './fixtures/extension';
import { deviceOnly, noDevice } from './fixtures/fake-ai';

const DRAFT = 'Where is the parcel? It was due on Tuesday and nobody answers the phone.';
const POLITE = 'Hello, could you tell me where the parcel is? It was due on Tuesday and I could not reach anyone by phone. Thanks.';
const REWRITE = 'Rewrite the draft as a polite reply';

test('E2E-30 offline: polite-reply works at L1', async ({ ext, panel, context }) => {
  await ext.fakeAi(deviceOnly([{ match: REWRITE, json: { text: POLITE, before: 'curt' } }]));
  await panel.goto(ext.url('/library/polite-reply'));
  await context.setOffline(true);
  expect(await panel.evaluate(() => navigator.onLine)).toBe(false);
  await panel.getByLabel('Your draft').fill(DRAFT);
  await panel.getByRole('button', { name: 'Run now' }).click();
  await panel.getByRole('alertdialog').getByRole('button', { name: 'Yes, do it' }).click();
  await expect(panel.getByTestId('run-summary').first()).toContainText('Finished.');
  const run = await ext.waitForRun('polite-reply', { stepId: 'copy' });
  expect(run.find((e) => e.stepId === 'reply')).toMatchObject({ level: 'L1', verdict: 'pass', leftDevice: false });
  expect((await ext.fakeCalls()).map((c) => c.level)).toEqual(['L1']);
  expect((await ext.inbox()).filter((i) => i.kind !== 'info')).toEqual([]);     // code.show's result is an info item
  await context.setOffline(false);
});

test('E2E-30 offline: a cloud step is queued, then runs again online with the same draft', async ({ ext, panel, context }) => {
  await ext.fakeAi(noDevice([{ match: REWRITE, json: { text: POLITE, before: 'curt' } }]));
  await panel.goto(ext.url('/library/polite-reply'));
  await context.setOffline(true);
  await panel.getByLabel('Your draft').fill(DRAFT);
  const started = Date.now();
  await panel.getByRole('button', { name: 'Run now' }).click();
  await expect(panel.getByTestId('run-summary').first()).toContainText('Waiting: a step is queued');
  const queued = await ext.waitForRun('polite-reply', { stepId: 'reply', after: started });
  expect(queued.find((e) => e.stepId === 'reply')!.reason).toBe('device unavailable → queued');
  expect(queued.some((e) => e.stepId === 'copy')).toBe(false);
  expect(await ext.fakeCalls()).toEqual([]);                          // nothing was sent while offline
  const item = (await ext.inbox()).find((i) => i.kind === 'queued_step')!;
  expect(item).toMatchObject({ recipeId: 'polite-reply', status: 'open', runId: queued[0]!.runId, body: 'offline: device unavailable' });

  // Back online with the Inbox open: the waiting run starts again, with consent for the cloud step.
  await panel.goto(ext.url('/inbox'));
  await expect(panel.locator(`li[data-inbox="${item.id}"]`)).toContainText('Waiting step');
  const resumedAt = Date.now();
  await context.setOffline(false);
  await expect(panel.getByText('Back online: running 1 waiting automation again')).toBeVisible();
  const consent = panel.getByRole('dialog', { name: 'Send to cloud AI?' });
  await expect(consent).toBeVisible();
  await expect(consent.getByLabel('Text that will be sent')).toContainText(DRAFT);
  await consent.getByRole('button', { name: 'Send', exact: true }).click();
  await panel.getByRole('alertdialog').getByRole('button', { name: 'Yes, do it' }).click();

  const run = await ext.waitForRun('polite-reply', { stepId: 'copy', after: resumedAt });
  expect(run.find((e) => e.stepId === 'reply')).toMatchObject({ level: 'L2', verdict: 'pass', leftDevice: true });
  const cloud = (await ext.fakeCalls()).filter((c) => c.level === 'L2');
  expect(cloud).toHaveLength(1);
  expect(cloud[0]!.userText).toContain(DRAFT);
  await expect.poll(async () => (await ext.inbox()).find((i) => i.id === item.id)?.status).toBe('done');
  expect(await ext.get('queue')).toEqual([]);
});
