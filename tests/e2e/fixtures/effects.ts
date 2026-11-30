// Forbidden effects shared by the store and Studio specs: nothing ran, no model was called, nothing was downloaded
// or notified, and the Demo Shop and Demo Portal saw no order or ticket.
import { expect, type BrowserContext } from '@playwright/test';
import { demoState } from './demo';
import type { Ext } from './extension';

export async function expectNoRuns(ext: Ext): Promise<void> {
  expect(await ext.ledger(), 'no run happened').toEqual([]);
  expect(await ext.fakeCalls(), 'no model call').toEqual([]);
}

export async function expectNoSideEffects(ext: Ext, context: BrowserContext, downloads: string[]): Promise<void> {
  expect(downloads, 'no download').toEqual([]);
  expect(await ext.notifications(), 'no notification').toEqual([]);
  const demo = await demoState(context);
  expect(demo.orders, 'no order placed').toEqual([]);
  expect(demo.tickets, 'no ticket filed').toEqual([]);
}
