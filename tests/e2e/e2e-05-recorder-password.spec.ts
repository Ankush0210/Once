// E2E-05 (B4): the Studio recorder on the Demo Portal sign-in page. The email is recorded; the password field is
// recorded only as "typed, hidden" and its value is never stored, shown or sent anywhere.
import { expect, test } from './fixtures/extension';
import { resetDemo } from './fixtures/demo';
import { DEMO } from './fixtures/paths';

const EMAIL = 'demo.user@example.org';
const PASSWORD = 'Tr0ub4dor&3-Secret';

test('E2E-05 recorder on Demo Portal sign-in never records the password', async ({ ext, panel, context, downloads }) => {
  await resetDemo(context, { requireSignIn: true });
  await panel.getByRole('link', { name: 'Studio' }).click();
  await panel.getByRole('button', { name: 'Record it' }).click();
  await expect(panel.getByRole('heading', { name: 'Build', exact: true })).toBeVisible();
  await panel.getByLabel('Start page').fill(`${DEMO.portal}/signin`);

  const opened = context.waitForEvent('page');
  await panel.getByRole('button', { name: 'Record in a new tab' }).click();
  const tab = await opened;
  await expect(panel.getByTestId('rec-status')).toContainText('Recording');
  await expect(tab.getByText(/Recording/)).toBeVisible();          // the in-page banner

  await tab.getByLabel('Email').pressSequentially(EMAIL, { delay: 10 });
  await tab.getByLabel('Password').pressSequentially(PASSWORD, { delay: 10 });
  await tab.waitForTimeout(700);                                     // typing is debounced (500 ms)
  await tab.getByRole('button', { name: 'Sign in' }).click();
  // One event per field: the email with its value, the password as "typed, hidden" (no duplicate from blur).
  await expect(panel.locator('ol[aria-label="Recorded actions"] li[data-kind="submit"]')).toHaveCount(1);
  await expect(panel.locator('ol[aria-label="Recorded actions"] li[data-kind="type"]')).toHaveCount(2);

  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await expect(panel.getByTestId('rec-status')).toContainText(/Recorded \d+ actions \(1 in sensitive fields, values not kept\)/);
  const list = panel.getByRole('list', { name: 'Recorded actions' });
  await expect(list).toContainText(`typed "${EMAIL}"`);
  await expect(list).toContainText('(hidden: sensitive field)');

  // The value is nowhere: not on the panel, not in the saved draft or any other storage, not sent to a model.
  expect(await panel.content()).not.toContain(PASSWORD);
  const sw = await ext.sw();
  const everything = await sw.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]));
  expect(everything).not.toContain(PASSWORD);
  expect(everything).toContain(EMAIL);                               // the draft kept the recording
  const drafts = await ext.get<Record<string, { brief?: { recording?: { events: { kind: string; masked?: boolean; value?: string }[] } } }>>('drafts');
  const events = Object.values(drafts ?? {}).flatMap((d) => d.brief?.recording?.events ?? []);
  const secret = events.filter((e) => e.masked);
  expect(secret).toHaveLength(1);
  expect(secret[0]!.value).toBeUndefined();

  expect(await ext.fakeCalls()).toEqual([]);
  expect(await ext.ledger()).toEqual([]);
  expect(downloads).toEqual([]);
});
