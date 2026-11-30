// E2E-11 (B9, E9): the Inbox approval of a paused unattended run. Approve → the run resumes in the same tab, clicks
// "Submit" once and completes. Reject → the run stops, nothing is submitted and its tab closes.
import { expect, test } from './fixtures/extension';
import { demoState, resetDemo } from './fixtures/demo';
import { runUntilPaused, TICKET_TITLE } from './fixtures/portal';

test.beforeEach(async ({ context }) => { await resetDemo(context); });

test('E2E-11 approve in Inbox → the run resumes in the same tab and completes', async ({ ext, panel, context, downloads }) => {
  const { runId } = await runUntilPaused(ext, panel);
  const tab = context.pages().find((p) => p.url().includes('/demo/portal/tickets'))!;
  await expect(tab.getByLabel('Title')).toHaveValue(TICKET_TITLE);
  const item = (await ext.inbox()).find((i) => i.kind === 'approval' && i.runId === runId)!;

  await panel.goto(ext.url('/inbox'));
  await panel.locator(`li[data-inbox="${item.id}"]`).getByRole('button', { name: 'Approve' }).click();
  await expect(panel.getByText('Approved; the run continues')).toBeVisible();

  // The same tab: the ticket form there was submitted (its status line), exactly once.
  await expect(tab.getByTestId('ticket-status')).toHaveText(/Ticket T-\d+ submitted\./, { timeout: 30_000 });
  const run = await ext.waitForRun('portal-statement', { stepId: 'note' });
  expect(run[0]!.runId).toBe(runId);
  const submits = run.filter((e) => e.stepId === 'submit');
  expect(submits.at(-1)).toMatchObject({ risk: 'commit', target: 'submitTicket', level: 'L0' });
  expect(run.find((e) => e.stepId === 'note')).toMatchObject({ kind: 'code.notify', level: 'code' });
  const demo = await demoState(context);
  expect(demo.tickets).toHaveLength(1);
  expect(demo.tickets[0]).toMatchObject({ title: TICKET_TITLE });

  await expect.poll(async () => (await ext.inbox()).find((i) => i.id === item.id)?.status).toBe('done');
  await expect.poll(() => ext.get(`runs:${runId}`)).toBeUndefined();
  await expect.poll(async () => (await ext.notifications()).map((n) => n.title)).toContain('Ticket filed');
  expect(demo.orders).toEqual([]);
  expect(downloads).toEqual([]);
});

test('E2E-11 reject in Inbox → the run stops; nothing is submitted', async ({ ext, panel, context, downloads }) => {
  const { runId } = await runUntilPaused(ext, panel);
  const tab = context.pages().find((p) => p.url().includes('/demo/portal/tickets'))!;
  const item = (await ext.inbox()).find((i) => i.kind === 'approval' && i.runId === runId)!;

  await panel.goto(ext.url('/inbox'));
  await panel.locator(`li[data-inbox="${item.id}"]`).getByRole('button', { name: 'Reject' }).click();
  await expect(panel.getByText('Rejected; the run stopped')).toBeVisible();

  await expect.poll(async () => (await ext.inbox()).find((i) => i.id === item.id)?.status).toBe('done');
  await expect.poll(() => ext.get(`runs:${runId}`)).toBeUndefined();
  await expect.poll(() => tab.isClosed(), { message: 'the paused tab is closed' }).toBe(true);
  const after = await ext.ledger({ runId });
  expect(after.some((e) => e.stepId === 'note')).toBe(false);
  const demo = await demoState(context);
  expect(demo.tickets).toEqual([]);
  expect((await ext.notifications()).map((n) => n.title)).not.toContain('Ticket filed');
  expect(downloads).toEqual([]);
});
