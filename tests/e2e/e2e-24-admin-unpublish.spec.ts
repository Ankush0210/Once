// E2E-24 (E11): a store admin unpublishes a listing from the Admin view (confirm first): it is gone from search;
// restoring it brings it back. The admin role is users/{uid}.roles, set here as an operator would in the console.
import { expect, storeReady, test } from './fixtures/extension';
import { expectNoRuns, expectNoSideEffects } from './fixtures/effects';
import { listing, makeAdmin, runTag, setDoc, signIn } from './fixtures/store';

const ID = 'weekly-tab-tidy';
const TITLE = 'Weekly tab tidy';

test('E2E-24 admin unpublish → gone from search; restore → back', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  expect((await listing(ID))?.status).toBe('published');
  const searchShows = async (present: boolean) => {
    await panel.goto(ext.url('/store/search?q=tab+tidy'));
    await expect(panel.locator('#result-count')).toBeVisible();
    await expect(panel.locator('#results').getByRole('link', { name: TITLE })).toHaveCount(present ? 1 : 0);
  };
  await searchShows(true);

  // Not an admin yet: the view says so and offers no actions.
  const uid = await signIn(ext, panel, `admin-${runTag()}@example.com`, 'E2E admin');
  await panel.goto(ext.url('/admin'));
  await expect(panel.getByText('This view is for store admins only.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Unpublish' })).toHaveCount(0);

  await makeAdmin(uid);
  try {
    await panel.reload();
    await expect(panel.getByRole('heading', { level: 2, name: 'Open reports' })).toBeVisible();
    await panel.getByLabel('Listing id').fill(ID);
    await panel.getByRole('button', { name: 'Unpublish', exact: true }).click();
    const confirm = panel.getByRole('alertdialog', { name: 'Unpublish listing?' });
    await expect(confirm).toContainText(`${ID} disappears from the store and search until restored.`);
    await confirm.getByRole('button', { name: 'Unpublish listing' }).click();
    await expect(panel.getByText(`Unpublished: ${ID}`)).toBeVisible();
    await expect.poll(async () => (await listing(ID))?.status).toBe('removed');
    await searchShows(false);
    await panel.goto(ext.url('/store/search?category=productivity'));
    await expect(panel.locator('#result-count')).toBeVisible();
    await expect(panel.getByRole('link', { name: TITLE })).toHaveCount(0);

    // Restore: no confirm needed; it is back in search.
    await panel.goto(ext.url('/admin'));
    await panel.getByLabel('Listing id').fill(ID);
    await panel.getByRole('button', { name: 'Restore' }).click();
    await expect(panel.getByText(`Restored: ${ID}`)).toBeVisible();
    await expect.poll(async () => (await listing(ID))?.status).toBe('published');
    await searchShows(true);
  } finally {
    // Never leave the shared store changed for later specs.
    if ((await listing(ID))?.status !== 'published') await setDoc(`listings/${ID}`, { status: 'published' });
    await setDoc(`users/${uid}`, { roles: [] });
  }

  await expectNoRuns(ext);
  await expectNoSideEffects(ext, context, downloads);
});
