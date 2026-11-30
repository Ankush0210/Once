// E2E-21 (E5): a paid listing (receipt-to-expense, test mode). Before buying, its version can't be read (no steps,
// install blocked); a Google-signed-in test checkout records a test order and an entitlement, the listing reads
// "Owned" and the install goes through. No real payment, no run, no download.
import { expect, storeReady, test } from './fixtures/extension';
import { expectNoRuns, expectNoSideEffects } from './fixtures/effects';
import { getDoc, listing, runTag, signIn } from './fixtures/store';

const ID = 'receipt-to-expense';

test('E2E-21 paid listing: install blocked before purchase; test checkout → install works', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  const doc = (await listing(ID))!;
  expect(doc.price.amount).toBeGreaterThan(0);

  // Before buying: the version read is denied, so no steps, and Install is replaced by Buy.
  await panel.goto(ext.url(`/store/l/${ID}`));
  await expect(panel.getByRole('heading', { level: 1, name: 'Receipt to expense' })).toBeVisible();
  await expect(panel.getByText('Buy this automation to see its steps.')).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Install', exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Remix in Studio' })).toHaveCount(0);
  await expect(panel.getByText('Owned', { exact: true })).toHaveCount(0);
  await panel.goto(ext.url(`/install/${ID}`));
  await expect(panel.getByText('Buy it first')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Allow and continue' })).toHaveCount(0);

  // Checkout needs a Google account; the test-mode label is shown.
  const uid = await signIn(ext, panel, `buyer-${runTag()}@example.com`, 'E2E buyer');
  await panel.goto(ext.url(`/store/l/${ID}`));
  await expect(panel.getByText('Buy this automation to see its steps.')).toBeVisible();      // signed in, still not owned
  await panel.getByRole('link', { name: 'Buy (test mode)' }).click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Checkout' })).toBeVisible();
  await expect(panel.getByText('Test mode, no charge')).toBeVisible();
  expect(await getDoc(`entitlements/${uid}_${ID}`)).toBeUndefined();
  await panel.getByRole('button', { name: 'Buy in test mode' }).click();
  const dialog = panel.getByRole('alertdialog', { name: 'Buy Receipt to expense?' });
  await expect(dialog).toContainText('No money moves.');
  await dialog.getByRole('button', { name: 'Buy, no charge' }).click();

  // Back on the listing: owned, steps readable, Install offered.
  await expect(panel).toHaveURL(new RegExp(`#/store/l/${ID}$`));
  await expect(panel.getByText('Owned', { exact: true })).toBeVisible();
  await expect(panel.locator('section[data-section="what"]').getByRole('img')).toHaveAttribute('aria-label', /steps\./);
  const ent = await getDoc<{ uid: string; recipeId: string; orderId: string }>(`entitlements/${uid}_${ID}`);
  expect(ent).toMatchObject({ uid, recipeId: ID });
  const order = await getDoc<{ buyerUid: string; mode: string; status: string; amount: number }>(`orders/${ent!.orderId}`);
  expect(order).toMatchObject({ buyerUid: uid, mode: 'test', status: 'paid', amount: doc.price.amount });

  // The install now goes through (permissions → settings → set up → finish, without a dry run).
  await panel.getByRole('link', { name: 'Install', exact: true }).click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Install Receipt to expense' })).toBeVisible();
  await panel.getByRole('button', { name: 'Allow and continue' }).click();
  const step = (name: string) => expect(panel.getByRole('heading', { level: 2, name })).toBeVisible({ timeout: 30_000 });
  await step('Settings');
  await panel.getByRole('button', { name: 'Continue' }).click();
  await step('Set up');
  await expect(panel.getByText('Nothing to set up.')).toBeVisible();
  await panel.getByRole('button', { name: 'Continue' }).click();
  await step('Dry run');
  await panel.getByRole('button', { name: 'Continue' }).click();
  await panel.getByRole('button', { name: 'Finish' }).click();
  await expect(panel.getByText('Receipt to expense is ready')).toBeVisible();
  expect((await ext.installed())[ID]).toMatchObject({ enabled: true, recipe: { id: ID } });
  await expect.poll(async () => (await listing(ID))?.stats.installs).toBe(doc.stats.installs + 1);

  await expectNoRuns(ext);
  await expectNoSideEffects(ext, context, downloads);
});
