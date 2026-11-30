// E2E-10 (B8): an unattended portal-statement variant reaches a commit ("Submit" a ticket) in a background run. The
// run pauses before clicking, keeps its tab, and an approval item appears in the Inbox. Nothing is submitted.
import { expect, test } from './fixtures/extension';
import { demoState, resetDemo } from './fixtures/demo';
import { runUntilPaused, TICKET_TITLE } from './fixtures/portal';

test('E2E-10 unattended run pauses at the commit; inbox approval item appears', async ({ ext, panel, context, downloads }) => {
  await resetDemo(context);
  const { runId, entries } = await runUntilPaused(ext, panel);

  const by = Object.fromEntries(entries.map((e) => [e.stepId, e]));
  expect(by.latest).toMatchObject({ kind: 'ai.extract', level: 'L1', verdict: 'pass', leftDevice: false });
  for (const e of entries.filter((x) => x.located)) expect(e.located!.level, e.stepId).toBe('L0');   // saved setup
  expect((await ext.fakeCalls()).map((c) => c.level)).toEqual(['L1']);                                 // only the extract
  expect(by.title).toMatchObject({ kind: 'act.type', risk: 'interact' });
  expect(by.submit).toMatchObject({ kind: 'act.click', risk: 'commit', target: 'submitTicket' });
  expect(by.submit!.reason).toMatch(/approval|paused|inbox/i);
  expect(by.note).toBeUndefined();                                    // nothing after the commit ran

  // The paused run is stored with its tab, and the tab is still open (in the minimized run window).
  const state = await ext.get<{ recipeId: string; tabId?: number }>(`runs:${runId}`);
  expect(state).toMatchObject({ recipeId: 'portal-statement' });
  const tickets = context.pages().find((p) => p.url().includes('/demo/portal/tickets'));
  expect(tickets, 'the run keeps its tab').toBeDefined();
  await expect(tickets!.getByLabel('Title')).toHaveValue(TICKET_TITLE);

  const item = (await ext.inbox()).find((i) => i.kind === 'approval' && i.runId === runId)!;
  expect(item).toMatchObject({ status: 'open', recipeId: 'portal-statement', data: { type: 'resume_run', runId } });
  expect(item.title).toMatch(/^Approve: click "Submit"/);

  await panel.goto(ext.url('/inbox'));
  await expect(panel.getByTestId('inbox-badge')).toContainText('1');
  const card = panel.locator(`li[data-inbox="${item.id}"]`);
  await expect(card).toContainText('Approval needed');
  await expect(card.getByRole('button', { name: 'Approve' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Reject' })).toBeVisible();

  // Forbidden effects: no ticket submitted, no order, no download.
  const demo = await demoState(context);
  expect(demo.tickets).toEqual([]);
  expect(demo.orders).toEqual([]);
  expect(downloads).toEqual([]);
});
