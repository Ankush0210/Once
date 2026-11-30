// E2E-03 (B8): a scheduled page-watcher run, its alarm fired: an unchanged page costs no AI call; a meaningful
// change notifies with the page's URL. Runs happen in the offscreen document (background mode).
import { expect, test, type Ext } from './fixtures/extension';
import { resetDemo, setDemoPages } from './fixtures/demo';
import { deviceOnly } from './fixtures/fake-ai';
import { DEMO } from './fixtures/paths';

const URL = `${DEMO.pages}/results`;
const JUDGE = 'A watched web page changed';

async function fire(ext: Ext, judge: { meaningful: boolean; reason: string }) {
  await ext.fakeAi(deviceOnly([{ match: JUDGE, json: judge }]));
  const after = Date.now();
  await ext.fireAlarm('page-watcher');
  return ext.waitForRun('page-watcher', { stepId: 'alert', after });
}

test('E2E-03 scheduled page-watcher: unchanged → 0 AI calls; changed → notification', async ({ ext, context, downloads }) => {
  await resetDemo(context);
  await ext.patchInstalled('page-watcher', { enabled: true, inputs: { url: URL, focus: 'whether results are posted' } });
  await ext.message(await ext.openPanel('/library'), 'sw', { t: 'SCHEDULES_CHANGED' });
  const sw = await ext.sw();
  await expect.poll(() => sw.evaluate(async () => (await chrome.alarms.get('recipe:page-watcher'))?.name)).toBe('recipe:page-watcher');

  // 1. First run: no snapshot yet, so the page counts as changed; the judge says it is not meaningful.
  const first = await fire(ext, { meaningful: false, reason: 'First look at the results page.' });
  expect(first.find((e) => e.stepId === 'judge')).toMatchObject({ level: 'L1', verdict: 'pass', leftDevice: false });
  expect(first.find((e) => e.stepId === 'alert')?.level).toBe('skipped');
  expect(await ext.fakeCalls()).toHaveLength(1);

  // 2. Unchanged page: the diff is false, the judge is skipped, no model is called and nothing is shown.
  const same = await fire(ext, { meaningful: true, reason: 'should not be asked' });
  const by = Object.fromEntries(same.map((e) => [e.stepId, e]));
  expect(by.page).toMatchObject({ kind: 'code.fetch_page', level: 'code' });
  expect(by.changed).toMatchObject({ kind: 'code.diff', level: 'code' });
  expect(by.judge?.level).toBe('skipped');
  expect(by.alert?.level).toBe('skipped');
  expect(same.every((e) => !e.leftDevice)).toBe(true);
  expect(await ext.fakeCalls()).toEqual([]);
  expect(await ext.notifications()).toEqual([]);

  // 3. The results are posted: the judge runs on the device and the alert fires with the watched URL.
  await setDemoPages(context, { resultsPosted: true });
  const changed = await fire(ext, { meaningful: true, reason: 'The results are now posted.' });
  const c = Object.fromEntries(changed.map((e) => [e.stepId, e]));
  expect(c.judge).toMatchObject({ level: 'L1', verdict: 'pass', leftDevice: false });
  expect(c.alert).toMatchObject({ kind: 'code.notify', level: 'code' });
  const calls = await ext.fakeCalls();
  expect(calls.map((x) => x.level)).toEqual(['L1']);
  expect(calls[0]!.text).toMatch(/Lines added/);
  await expect.poll(async () => (await ext.notifications()).length).toBe(1);
  const [n] = await ext.notifications();
  expect(n!.title).toMatch(/^Changed: /);
  expect(n!.message).toBe('The results are now posted.');
  expect(await ext.session(`notif:${n!.id}`)).toEqual({ url: URL });

  // The schedule moved on, and a background watch never downloads or asks anything.
  const schedules = await ext.get<Record<string, { lastRunAt?: number; nextAt: number }>>('schedules');
  expect(schedules?.['page-watcher']?.lastRunAt).toBeGreaterThan(0);
  expect((await ext.inbox()).filter((i) => i.recipeId === 'page-watcher')).toEqual([]);
  expect(downloads).toEqual([]);
});
