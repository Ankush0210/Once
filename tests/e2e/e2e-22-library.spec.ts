// E2E-22 (E7): the Library turns price-stock-alert on and off (its alarm follows), runs it now (the AI step answers
// from the saved rules at L0, a page snapshot is kept), and uninstall removes its record, bindings, snapshots,
// schedule, alarm and consent choices while the run history stays.
import { expect, test, type Ext } from './fixtures/extension';
import { resetDemo } from './fixtures/demo';
import { expectNoSideEffects } from './fixtures/effects';
import { named, PICK } from './fixtures/fake-ai';
import { DEMO } from './fixtures/paths';

const ID = 'price-stock-alert';
const TITLE = 'Price and stock alert';

const alarm = async (ext: Ext) => (await ext.sw()).evaluate(async (n) => (await chrome.alarms.get(n))?.name ?? null, `recipe:${ID}`);
const keysFor = async (ext: Ext) => (await ext.sw()).evaluate(async (id) => Object.keys(await chrome.storage.local.get(null)).filter((k) => k.includes(id)), ID);

test('E2E-22 Library: disable/enable, run now, uninstall cleans alarms/bindings/snapshots', async ({ ext, panel, context, downloads }) => {
  await resetDemo(context);
  await ext.patchInstalled(ID, { inputs: { url: `${DEMO.pages}/product`, target: 20 } });

  // Set it up once from the Library (on-device picks), so it has a binding to clean up later.
  await ext.fakeAi({ L1: { rules: [{ match: PICK, pick: { price: named('\\$24\\.99'), inStock: named('In stock') } }] }, L2: { available: false, rules: [] } });
  await panel.goto(ext.url(`/library/${ID}`));
  await panel.getByRole('button', { name: 'Set up again' }).click();
  await expect(panel.locator('li[data-binding="product"][data-status]')).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Save setup' }).click();
  await expect.poll(async () => (await ext.get<Record<string, { createdBy: string }>>(`bindings:${ID}`))?.product?.createdBy).toBe('L1');
  await panel.getByLabel('Finding a moved button or field').selectOption('never');
  await expect.poll(async () => Object.keys((await ext.get<Record<string, unknown>>('consent'))?.[ID] ?? {})).toContain('relocate');

  // Off → on → off → on: the alarm follows.
  await panel.goto(ext.url('/library'));
  const item = panel.locator(`li[data-recipe="${ID}"]`);
  await expect(item).toContainText('Off: it will not run on its schedule');
  expect(await alarm(ext)).toBeNull();
  await item.getByRole('switch', { name: `${TITLE} is off` }).click();
  await expect(item.getByRole('switch', { name: `${TITLE} is on` })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => alarm(ext)).toBe(`recipe:${ID}`);
  await expect(item).toContainText('Next run');
  expect((await ext.installed())[ID]?.enabled).toBe(true);
  await item.getByRole('switch', { name: `${TITLE} is on` }).click();
  await expect.poll(() => alarm(ext)).toBeNull();
  await expect(item).toContainText('Off: it will not run on its schedule');
  await item.getByRole('switch', { name: `${TITLE} is off` }).click();
  await expect.poll(() => alarm(ext)).toBe(`recipe:${ID}`);

  // Run now: no model call, the facts come from the saved rules, and a snapshot is kept for the next diff.
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });
  const started = Date.now();
  await item.getByRole('button', { name: 'Run now' }).click();
  const run = await ext.waitForRun(ID, { stepId: 'alert', after: started });
  const by = Object.fromEntries(run.map((e) => [e.stepId, e]));
  expect(by.page).toMatchObject({ kind: 'code.fetch_page', level: 'code' });
  expect(by.facts).toMatchObject({ kind: 'ai.extract', level: 'L0', verdict: 'pass', leftDevice: false });
  expect(by.alert?.level).toBe('skipped');                                   // 24.99 is not below 20
  expect(run.some((e) => e.leftDevice)).toBe(false);
  expect(await ext.fakeCalls()).toEqual([]);
  await expect(item).toContainText('Last run');
  await expect(item).toContainText('No model');
  await expect.poll(async () => (await keysFor(ext)).some((k) => k.startsWith(`snap:${ID}:`))).toBe(true);
  expect((await ext.get<Record<string, unknown>>('schedules'))?.[ID]).toBeDefined();

  // Uninstall (confirm first): everything it left is gone except the history.
  await panel.goto(ext.url(`/library/${ID}`));
  await panel.getByRole('button', { name: 'Uninstall' }).click();
  const confirm = panel.getByRole('alertdialog', { name: `Uninstall ${TITLE}?` });
  await confirm.getByRole('button', { name: 'Uninstall' }).click();
  await expect(panel).toHaveURL(/#\/library$/);
  await expect(panel.getByText(`${TITLE} uninstalled`)).toBeVisible();
  await expect(panel.locator(`li[data-recipe="${ID}"]`)).toHaveCount(0);
  expect((await ext.installed())[ID]).toBeUndefined();
  await expect.poll(() => keysFor(ext)).toEqual([]);
  expect((await ext.get<Record<string, unknown>>('schedules'))?.[ID]).toBeUndefined();
  expect((await ext.get<Record<string, unknown>>('consent'))?.[ID]).toBeUndefined();
  await expect.poll(() => alarm(ext)).toBeNull();
  expect((await ext.ledger({ recipeId: ID })).length).toBeGreaterThanOrEqual(run.length);   // history stays
  // The other starter recipes are untouched.
  expect(Object.keys(await ext.installed())).toContain('page-watcher');

  await expectNoSideEffects(ext, context, downloads);
});
