// E2E-13 (D7): record filing a ticket on the Demo Portal once, then Build: one consented cloud call (fake) turns the
// recording into a recipe, which opens in the editor with its targets, the Submit button marked as a commit, and
// creator bindings from the recorded locators. Building runs nothing: only the ticket filed by hand exists.
import { expect, test } from './fixtures/extension';
import { demoState, resetDemo } from './fixtures/demo';
import { noDevice } from './fixtures/fake-ai';
import { DEMO } from './fixtures/paths';
import { preprocessRecording, recordingSkeleton } from '../../packages/builder/src/from-recording';
import type { Recording } from '../../packages/spec/src/index';

const TITLE = 'Printer on floor 3 is jammed';

test('E2E-13 record a task on Demo Portal → Build → recipe in editor with targets and a commit', async ({ ext, panel, context, downloads }) => {
  await resetDemo(context);
  await panel.goto(ext.url('/studio'));
  await panel.getByRole('button', { name: 'Record it' }).click();
  await panel.getByLabel('Start page').fill(DEMO.portal);

  // Record: open Tickets, type a title, pick a priority, Submit.
  const opened = context.waitForEvent('page');
  await panel.getByRole('button', { name: 'Record in a new tab' }).click();
  const tab = await opened;
  await expect(panel.getByTestId('rec-status')).toContainText('Recording');
  await tab.getByRole('link', { name: 'Tickets' }).click();
  await expect(tab.getByRole('heading', { name: 'New ticket' })).toBeVisible();
  await tab.getByLabel('Title').pressSequentially(TITLE, { delay: 5 });
  await tab.waitForTimeout(700);                                   // typing is debounced (500 ms)
  await tab.getByLabel('Priority').selectOption('High');
  await tab.getByRole('button', { name: 'Submit' }).click();
  await expect(tab.getByTestId('ticket-status')).toContainText('submitted');
  const actions = panel.getByRole('list', { name: 'Recorded actions' });
  await expect(actions.locator('li[data-kind="submit"]')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await expect(panel.getByTestId('rec-status')).toContainText(/Recorded \d+ actions/);
  await expect(actions).toContainText(`typed "${TITLE}"`);
  await expect(actions).toContainText('chose "High"');
  expect((await demoState(context)).tickets).toHaveLength(1);       // filed by the person while recording

  // The fake cloud model answers like the real one: the code-made draft with better words.
  const drafts = await ext.get<Record<string, { brief?: { recording?: Recording } }>>('drafts');
  const recording = drafts!['my-recipe']!.brief!.recording!;
  const sk = recordingSkeleton(preprocessRecording(recording));
  const keys = Object.keys(sk.recipe.targets ?? {});
  const commitKey = keys.find((k) => sk.sources[k]!.commit)!;
  expect(commitKey, 'the Submit click is a commit').toBeDefined();
  const built = { ...sk.recipe, title: 'File a portal ticket', description: 'Opens the Demo Portal tickets page and files a ticket with your title and priority.' };
  await ext.fakeAi(noDevice([{ match: '^You turn a recorded browser session', json: { recipe: JSON.stringify(built) } }]));
  await panel.reload();                                              // Studio AI clients are made when the panel opens

  await panel.getByRole('button', { name: 'Build from recording' }).click();
  const consent = panel.getByRole('alertdialog', { name: 'Send to cloud AI?' });
  await expect(consent).toBeVisible();
  const preview = await consent.getByLabel('Text that will be sent').textContent();
  expect(preview).toContain(TITLE);
  await consent.getByRole('button', { name: 'Send', exact: true }).click();

  // The editor shows the built recipe: its targets, with the commit marked, and the act steps.
  await expect(panel).toHaveURL(/#\/studio\/my-recipe\/edit$/);
  await expect(panel.getByText('Built "File a portal ticket"')).toBeVisible();
  await expect(panel.getByTestId('save-status')).toHaveText('Saved. No problems found.');
  for (const k of keys) await expect(panel.locator(`[data-target="${k}"]`)).toBeVisible();
  await expect(panel.locator(`[data-target="${commitKey}"]`).getByLabel('Commit (irreversible: buy, send, submit, delete)')).toBeChecked();
  const steps = panel.getByRole('list', { name: 'Steps' }).locator(':scope > li');
  await expect(steps).toHaveCount(sk.recipe.steps.length);
  await expect(steps.first()).toContainText('act.open');

  const saved = (await ext.get<Record<string, { recipe: { title: string; kind: string; targets: Record<string, { commit?: boolean }>; sites: string[] } }>>('drafts'))!['my-recipe']!.recipe;
  expect(saved).toMatchObject({ title: 'File a portal ticket', kind: 'act', sites: ['http://localhost:5174/demo/portal*'] });
  expect(saved.targets[commitKey]!.commit).toBe(true);
  const bindings = await ext.get<Record<string, { createdBy: string; locators: Record<string, unknown> }>>('creatorBindings:my-recipe');
  expect(bindings?.site?.createdBy).toBe('L0');
  expect(Object.keys(bindings!.site!.locators).sort()).toEqual([...keys].sort());

  // One cloud call, after consent, carrying the recording summary; no run, no second ticket.
  const calls = await ext.fakeCalls();
  expect(calls.map((c) => c.level)).toEqual(['L2']);
  expect(calls[0]!.text).toContain(TITLE);
  expect(await ext.ledger()).toEqual([]);
  expect((await demoState(context)).tickets).toHaveLength(1);
  expect((await demoState(context)).orders).toEqual([]);
  expect(downloads).toEqual([]);
  expect(await ext.notifications()).toEqual([]);
});
