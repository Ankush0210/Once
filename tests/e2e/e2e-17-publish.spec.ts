// E2E-17 (D13): publish a Studio draft to the store in the emulator through the real publishRecipe callable. The
// creator signs in with Google (Auth emulator), runs the tests to get a report for this exact version, and
// publishes; the new listing page shows the measured badge and the provenance (author, version, short content
// hash), and store search finds the listing with its badge. Publishing runs nothing.
import { expect, storeReady, test } from './fixtures/extension';
import { listing, runTag, signIn } from './fixtures/store';
import { caseRow, draft, openStudio, PLAIN, priceAnswers, priceCase, priceCheck, putDraft } from './fixtures/studio';

test('E2E-17 publish to emulator → listing appears in search with badge and provenance', async ({ ext, panel, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  const tag = runTag();
  const id = `e2e-pub-${tag}`;
  const title = `Price check ${tag}`;
  const uid = await signIn(ext, panel, `e2e-publisher-${tag}@example.com`, `E2E creator ${tag}`);
  await putDraft(ext, id, { recipe: priceCheck(id, { title, tag }), testCases: [priceCase('t01', PLAIN), priceCase('t02', PLAIN)] });
  await ext.fakeAi({ L1: { rules: priceAnswers() }, L2: { available: false, rules: [] } });

  // Publishing needs a report for this exact version: run the tests first.
  await openStudio(ext, panel, `/studio/${id}/publish`);
  await expect(panel.getByRole('list', { name: 'Problems to fix before publishing' })).toContainText(/test/i);
  await panel.getByRole('navigation', { name: 'Studio' }).getByRole('link', { name: 'Tests' }).click();
  await panel.getByRole('button', { name: 'Run all' }).click();
  await expect(panel.getByTestId('report-summary')).toContainText('Report saved: 2 of 2 pass (100%) · No model 0 · On device 2 · Cloud 0');
  for (const c of ['t01', 't02']) await expect(caseRow(panel, c)).toContainText('Pass');
  const report = (await draft(ext, id))!.lastReport!;
  const short = report.contentHash!.slice(0, 12);

  // Publish: every check passes on this computer, then the store accepts it and the listing page opens.
  await panel.getByRole('navigation', { name: 'Studio' }).getByRole('link', { name: 'Publish' }).click();
  await expect(panel.getByLabel('Title')).toHaveValue(title);
  await expect(panel.getByText('All checks pass on this computer.')).toBeVisible();
  await expect(panel.getByText(`Test report: 2 of 2 pass · hash ${short}`)).toBeVisible();
  await panel.getByLabel('Changelog').fill('First version.');
  await panel.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(panel).toHaveURL(new RegExp(`#/store/l/${id}$`), { timeout: 30_000 });
  await expect(panel.getByRole('heading', { level: 1, name: title })).toBeVisible();

  // The store record the callable wrote: this account owns it, at this version and content hash, with the badge.
  const doc = (await listing(id))!;
  expect(doc).toMatchObject({
    title, status: 'published', ownerUid: uid, latestVersion: '1.0.0', latestHash: report.contentHash,
    badge: { passRate: 1, n: 2 }, price: { amount: 0 },
  });
  const author = doc.authorName;
  expect(author).toBeTruthy();

  // The listing page: measured badge (from the report) and provenance with the short content hash.
  await expect(panel.getByText('No model 0% · On device 100% · Cloud 0%').first()).toBeVisible();
  const prov = panel.locator('dl.once-prov');
  await expect(prov).toContainText(`Author${author}`);
  await expect(prov).toContainText('Version1.0.0');
  await expect(prov.locator('code')).toHaveText(short);
  await expect(prov.locator('code')).toHaveAttribute('title', report.contentHash!);

  // Store search finds it, with its badge.
  await panel.goto(ext.url('/store'));
  await panel.getByRole('searchbox', { name: 'Search automations' }).fill(tag);
  await panel.getByRole('button', { name: 'Search', exact: true }).click();
  const card = panel.locator('#results article.once-listing').filter({ has: panel.getByRole('link', { name: title }) });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(`by ${author}`);
  await expect(card).toContainText('No model 0% · On device 100% · Cloud 0%');
  await expect(card).toContainText('Free');
  await card.getByRole('link', { name: title }).click();
  await expect(panel.locator('dl.once-prov code')).toHaveText(short);

  // Only the two on-device test answers; no run, no download, no notification.
  expect((await ext.fakeCalls()).map((c) => c.level)).toEqual(['L1', 'L1']);
  expect(await ext.ledger()).toEqual([]);
  expect(downloads).toEqual([]);
  expect(await ext.notifications()).toEqual([]);
});
