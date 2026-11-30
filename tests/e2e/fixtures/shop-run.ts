// The shop-reorder dry run from the Library and its assertions (E2E-06 dom, E2E-07 cdp).
import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { Entry, Ext } from './extension';

export async function shopDryRun(ext: Ext, panel: Page, _context: BrowserContext): Promise<Entry[]> {
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });      // L0 only: any model call fails
  await panel.goto(ext.url('/library/shop-reorder'));
  const started = Date.now();
  await panel.getByRole('button', { name: 'Dry run' }).click();
  await expect(panel.getByTestId('run-summary')).toContainText('Finished.', { timeout: 60_000 });
  await expect(panel.getByTestId('run-summary')).toContainText('skipped because this was a dry run');
  await panel.bringToFront();
  const run = await ext.waitForRun('shop-reorder', { stepId: 'order', after: started });

  // Every element came from the saved setup: no model call at all.
  // (A sequence has one entry per item; its reason lists each sub-step's target.)
  const located = run.filter((e) => e.located);
  expect(located.map((e) => e.stepId).sort()).toEqual(['find', 'order', 'toCart']);
  for (const e of located) expect(e.located!.level, `${e.stepId} ${e.target}`).toBe('L0');
  const find = run.find((e) => e.stepId === 'find')!;
  expect(find.reason.match(/stored locator matched/g)).toHaveLength(3);         // search, firstResult, addToCart
  for (const e of run) expect(['L0', 'code'], `${e.stepId} level`).toContain(e.level);
  expect(await ext.fakeCalls()).toEqual([]);
  expect(run.some((e) => e.leftDevice)).toBe(false);

  const order = run.find((e) => e.stepId === 'order')!;
  expect(order).toMatchObject({ kind: 'act.click', risk: 'commit', dryRun: true, target: 'placeOrder' });
  expect(order.reason).toMatch(/would click.*Place order/i);
  // Only the commit is skipped; the item was added and checkout reached.
  expect(run.filter((e) => e.dryRun).map((e) => e.stepId)).toEqual(['order']);
  expect(run.find((e) => e.stepId === 'checkout')).toMatchObject({ kind: 'act.navigate', reason: 'ok' });
  return run;
}
