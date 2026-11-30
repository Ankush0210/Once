// E2E-32 (E6): an installed older price-stock-alert without the notify permission meets the store version that
// adds it. The update screen shows the permission diff and nothing changes until the person approves it; after
// approval the update re-tests the setup and keeps the saved settings and on/off choice.
import { expect, storeReady, test } from './fixtures/extension';
import { resetDemo } from './fixtures/demo';
import { expectNoRuns, expectNoSideEffects } from './fixtures/effects';
import { named, PICK } from './fixtures/fake-ai';
import { DEMO } from './fixtures/paths';
import { recipe } from './fixtures/recipes';
import { listing } from './fixtures/store';

const ID = 'price-stock-alert';

test('E2E-32 update with an added permission shows the diff and requires re-approval', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  await resetDemo(context);
  const latest = (await listing(ID))!.latestVersion;
  const current = recipe(ID);
  expect(current.permissions).toContain('notify');
  const old = {
    ...current, version: '0.9.0',
    permissions: current.permissions.filter((p) => p !== 'notify'),
    steps: current.steps.filter((s) => s.kind !== 'code.notify'),
  };
  const inputs = { url: `${DEMO.pages}/product`, target: 20 };
  await ext.installRecipe(old, { inputs, enabled: true });

  // The update screen: what changed, with the new permission in plain words.
  await panel.goto(ext.url(`/library/${ID}`));
  await panel.getByRole('link', { name: 'Check for updates' }).click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Update Price and stock alert' })).toBeVisible();
  await expect(panel.getByRole('heading', { level: 2, name: `What's new in ${latest}` })).toBeVisible();
  await expect(panel.getByText(`Installed: 0.9.0. New: ${latest}.`)).toBeVisible();
  const diff = panel.getByTestId('permission-diff');
  await expect(diff).toContainText('This version needs more access:');
  await expect(diff.locator('li')).toHaveText(['New: Show notifications']);
  await expect(panel.getByRole('button', { name: 'Approve and continue' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Continue', exact: true })).toHaveCount(0);

  // Not now: nothing changes.
  await panel.getByRole('link', { name: 'Not now' }).click();
  await expect(panel).toHaveURL(new RegExp(`#/library/${ID}$`));
  expect((await ext.installed())[ID]).toMatchObject({ version: '0.9.0', enabled: true });
  expect((await ext.installed())[ID]!.recipe as unknown as { permissions: string[] }).toMatchObject({ permissions: old.permissions });

  // Approve: settings are kept, setup is re-tested on the device, and the new version replaces the old one.
  await ext.fakeAi({ L1: { rules: [{ match: PICK, pick: { price: named('\\$24\\.99'), inStock: named('In stock') } }] }, L2: { available: false, rules: [] } });
  await panel.goto(ext.url(`/install/${ID}`));
  await panel.getByRole('button', { name: 'Approve and continue' }).click();
  await expect(panel.getByLabel('Product page')).toHaveValue(inputs.url);
  await expect(panel.getByLabel('Alert below price')).toHaveValue('20');
  await panel.getByRole('button', { name: 'Continue' }).click();
  await expect(panel.locator('li[data-binding="product"][data-status]')).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  expect((await ext.fakeCalls()).map((c) => c.level)).toEqual(['L1']);
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });
  await panel.getByRole('button', { name: 'Continue' }).click();
  await expect(panel.getByRole('heading', { level: 2, name: 'Dry run' })).toBeVisible();
  await panel.getByRole('button', { name: 'Continue' }).click();
  await expect(panel.getByLabel('Turn it on now')).toBeChecked();                      // the old choice is kept
  await panel.getByRole('button', { name: 'Finish update' }).click();
  await expect(panel.getByText('Price and stock alert is ready')).toBeVisible();
  const inst = (await ext.installed())[ID]! as unknown as { version: string; enabled: boolean; inputs: unknown; recipe: { permissions: string[] } };
  expect(inst).toMatchObject({ version: latest, enabled: true, inputs });
  expect(inst.recipe.permissions).toContain('notify');
  await expect.poll(async () => (await ext.get<Record<string, { status: string }>>(`bindings:${ID}`))?.product?.status).toBe('ok');

  // The same version again is "already installed": no second approval screen.
  await panel.goto(ext.url(`/library/${ID}`));
  await panel.getByRole('link', { name: 'Check for updates' }).click();
  await expect(panel.getByText('Already installed')).toBeVisible();
  await expect(panel.getByTestId('permission-diff')).toHaveCount(0);

  await ext.fakeAi({});
  await expectNoRuns(ext);
  await expectNoSideEffects(ext, context, downloads);
});
