// E2E-04b: a draft over 500 characters. The consent dialog shows all of it (never a cut copy), the cloud gets
// exactly that, and only the ledger copy is shortened, with a label saying so.
import { expect, test } from './fixtures/extension';
import { noDevice } from './fixtures/fake-ai';

const DRAFT = `Your invoice 4471 is wrong again. ${'The totals on pages two and three do not match the order we agreed on. '.repeat(12)}Fix it before Monday.`;
const POLITE = 'Hello, could you please check invoice 4471? The totals look off. Could it be fixed before Monday? Thanks.';

test('E2E-04b a long draft: the dialog shows every character the cloud then receives', async ({ ext, panel }) => {
  expect(DRAFT.length).toBeGreaterThan(800);
  await ext.fakeAi(noDevice([{ match: 'Rewrite the draft as a polite reply', json: { text: POLITE, before: 'rude' } }]));
  await panel.getByRole('link', { name: 'Polite reply', exact: true }).click();
  await panel.getByLabel('Your draft').fill(DRAFT);
  await panel.getByRole('button', { name: 'Run now' }).click();

  const consent = panel.getByRole('dialog', { name: 'Send to cloud AI?' });
  await expect(consent).toBeVisible();
  const preview = (await consent.getByLabel('Text that will be sent').textContent()) ?? '';
  expect(preview).toContain(DRAFT);
  await consent.getByRole('button', { name: 'Send', exact: true }).click();
  await panel.getByRole('alertdialog').getByRole('button', { name: 'Yes, do it' }).click();
  await expect(panel.getByTestId('run-summary').first()).toContainText('Finished.');

  const cloud = (await ext.fakeCalls()).filter((c) => c.level === 'L2');
  expect(cloud).toHaveLength(1);
  expect(cloud[0]!.userText).toBe(preview);
  const run = await ext.waitForRun('polite-reply', { stepId: 'copy' });
  const reply = run.find((e) => e.stepId === 'reply')!;
  expect(reply.sentPreview).toBe(`${preview.slice(0, 500)}… [truncated: first 500 of ${preview.length} chars]`);
});
