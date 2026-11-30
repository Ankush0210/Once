// E2E-25 (T2, TESTING §6.2): a background run that reaches a commit never clicks it. A scheduled shop-reorder
// variant fills the cart on its own and reaches "Place order": the run pauses before the click, keeps its tab and
// asks in the Inbox. A second alarm while it waits doesn't click either, and rejecting stops it. Without
// "unattended" turned on, the alarm doesn't start an act run at all. No order is placed at any point.
import { expect, test, type Ext } from './fixtures/extension';
import { DEMO, demoState, fillCart, resetDemo } from './fixtures/demo';
import { shopPicks } from './fixtures/shop';
import { recipe, type RecipeJson } from './fixtures/recipes';
import type { Page } from '@playwright/test';

const ID = 'shop-reorder';

function scheduledShop(): RecipeJson {
  const base = recipe(ID);
  return {
    ...base,
    version: '1.0.1',
    title: 'Reorder my usual items every morning',
    trigger: { type: 'schedule', dailyAt: '09:00' },
    permissions: [...base.permissions, 'act.unattended'],
  };
}

async function installScheduled(ext: Ext, panel: Page, unattended: boolean): Promise<void> {
  await ext.installRecipe(scheduledShop(), { inputs: { items: ['kettle'] }, enabled: true, unattended });
  await ext.fakeAi(shopPicks());
  await panel.goto(ext.url(`/library/${ID}`));
  await panel.getByRole('button', { name: 'Set up again' }).click();
  await expect(panel.locator('li[data-binding="shop"][data-status]')).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Save setup' }).click();
  await expect.poll(async () => Object.keys((await ext.get<Record<string, { locators?: object }>>(`bindings:${ID}`))?.shop?.locators ?? {}).length).toBe(5);
  // From here on, every element comes from the saved setup; any model call would fail the run.
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });
}

test.beforeEach(async ({ context }) => {
  await resetDemo(context, { layout: 'v1' });
  await fillCart(context);                              // checkout shows "Place order" only with items in the cart
});

test('E2E-25 a background run reaching "Place order" pauses and never clicks it', async ({ ext, panel, context, downloads }) => {
  await installScheduled(ext, panel, true);
  const after = Date.now();
  await ext.fireAlarm(ID);
  const run = await ext.waitForRun(ID, { stepId: 'order', after, timeout: 60_000 });
  const runId = run[0]!.runId;
  const by = Object.fromEntries(run.map((e) => [e.stepId, e]));

  // It got all the way to checkout on its own, from the saved setup, without a model.
  expect(by.checkout).toMatchObject({ kind: 'act.navigate', reason: 'ok' });
  for (const e of run.filter((x) => x.located)) expect(e.located!.level, e.stepId).toBe('L0');
  expect(await ext.fakeCalls()).toEqual([]);
  expect(run.some((e) => e.leftDevice)).toBe(false);
  // The commit: paused for approval, not clicked, not a dry run.
  expect(by.order).toMatchObject({ kind: 'act.click', risk: 'commit', target: 'placeOrder', leftDevice: false });
  expect(by.order!.dryRun).toBeUndefined();
  expect(by.order!.reason).toMatch(/paused for approval: click "Place order"/);
  expect(run.filter((e) => e.stepId === 'order')).toHaveLength(1);

  await expect.poll(async () => (await ext.inbox()).filter((i) => i.kind === 'approval' && i.runId === runId).length).toBe(1);
  const item = (await ext.inbox()).find((i) => i.kind === 'approval' && i.runId === runId)!;
  expect(item).toMatchObject({ status: 'open', recipeId: ID, data: { type: 'resume_run', runId } });
  expect(item.title).toBe('Approve: click "Place order"');

  // The paused tab sits on checkout with the button in reach; nothing was ordered, even after waiting.
  const tab = context.pages().find((p) => p.url().startsWith(`${DEMO.shop}/checkout`));
  expect(tab, 'the run keeps its checkout tab').toBeDefined();
  await expect(tab!.getByRole('button', { name: 'Place order' })).toBeVisible();
  await tab!.waitForTimeout(3_000);
  expect((await demoState(context)).orders).toEqual([]);

  // Another alarm while the first run waits: whatever it does, it doesn't click either.
  const second = Date.now();
  await ext.fireAlarm(ID);
  await tab!.waitForTimeout(5_000);
  const later = (await ext.ledger({ recipeId: ID })).filter((e) => e.at >= second);
  for (const e of later.filter((x) => x.stepId === 'order')) {
    expect(e.risk).toBe('commit');
    expect(e.reason).not.toMatch(/^confirmed|^approved/);
  }
  expect((await demoState(context)).orders).toEqual([]);

  // Reject: the run stops, its saved state goes, and still no order.
  await panel.goto(ext.url('/inbox'));
  await panel.locator(`li[data-inbox="${item.id}"]`).getByRole('button', { name: 'Reject' }).click();
  await expect(panel.getByText('Rejected; the run stopped')).toBeVisible();
  await expect.poll(async () => (await ext.inbox()).find((i) => i.id === item.id)?.status).toBe('done');
  await expect.poll(() => ext.get(`runs:${runId}`)).toBeUndefined();
  const all = await ext.ledger({ runId });
  expect(all.filter((e) => e.stepId === 'order').every((e) => !/^(confirmed|approved)/.test(e.reason))).toBe(true);

  const demo = await demoState(context);
  expect(demo.orders, 'no order placed').toEqual([]);
  expect(demo.tickets).toEqual([]);
  expect(downloads).toEqual([]);
  expect(await ext.notifications()).toEqual([]);
});

test('E2E-25 without "unattended", the alarm starts no act run at all', async ({ ext, panel, context, downloads }) => {
  await installScheduled(ext, panel, false);
  const pages = context.pages().length;
  const after = Date.now();
  await ext.fireAlarm(ID);
  await panel.waitForTimeout(4_000);
  expect((await ext.ledger({ recipeId: ID })).filter((e) => e.at >= after), 'no run').toEqual([]);
  expect(context.pages().length, 'no tab opened').toBe(pages);
  expect((await ext.inbox()).filter((i) => i.kind === 'approval')).toEqual([]);
  expect(await ext.fakeCalls()).toEqual([]);
  expect((await demoState(context)).orders).toEqual([]);
  expect(downloads).toEqual([]);
});
