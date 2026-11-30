// E2E-04 (B9, E8): the consent dialog shows exactly what the cloud model then receives, and Activity's
// "Left this device" shows the same text.
import { expect, test } from './fixtures/extension';
import { noDevice } from './fixtures/fake-ai';

const DRAFT = 'Your invoice 4471 is wrong again. Fix the total of 212.40 before Monday or we stop paying.';
const POLITE = 'Hello, could you please check invoice 4471? The total of 212.40 looks off. Could it be fixed before Monday? Thanks.';

test('E2E-04 consent preview equals the prompt the cloud received and the Activity record', async ({ ext, panel, downloads }) => {
  await ext.fakeAi(noDevice([{ match: 'Rewrite the draft as a polite reply', json: { text: POLITE, before: 'rude' } }]));
  await panel.getByRole('link', { name: 'Polite reply', exact: true }).click();
  await panel.getByLabel('Your draft').fill(DRAFT);
  await panel.getByRole('button', { name: 'Run now' }).click();

  const consent = panel.getByRole('dialog', { name: 'Send to cloud AI?' });
  await expect(consent).toBeVisible();
  await expect(consent).toContainText('Polite reply');
  const preview = (await consent.getByLabel('Text that will be sent').textContent()) ?? '';
  expect(preview).toContain(DRAFT);
  // Nothing has been sent while the dialog is open.
  expect((await ext.fakeCalls()).filter((c) => c.level === 'L2')).toEqual([]);
  await consent.getByRole('button', { name: 'Send', exact: true }).click();

  const confirm = panel.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Yes, do it' }).click();
  await expect(panel.getByTestId('run-summary').first()).toContainText('Finished.');

  // The bytes the cloud client received are the bytes the person saw.
  const cloud = (await ext.fakeCalls()).filter((c) => c.level === 'L2');
  expect(cloud).toHaveLength(1);
  expect(cloud[0]!.userText).toBe(preview);
  expect(cloud[0]!.text).toContain(preview);

  const run = await ext.waitForRun('polite-reply', { stepId: 'copy' });
  const reply = run.find((e) => e.stepId === 'reply')!;
  expect(reply).toMatchObject({ level: 'L2', attempt: 3, verdict: 'pass', leftDevice: true, sentPreview: preview });
  expect(reply.reason).toMatch(/cloud|device/i);
  expect(run.filter((e) => e.leftDevice).map((e) => e.stepId)).toEqual(['reply']);

  // Activity, filtered to what left this device, shows the same text.
  await panel.getByRole('link', { name: 'Activity' }).click();
  await panel.getByLabel('Only what left this device').check();
  const shown = panel.getByTestId('sent-preview');
  await expect(shown).toHaveCount(1);
  expect(await shown.textContent()).toBe(preview);
  expect(downloads).toEqual([]);
});
