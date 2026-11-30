// E2E-18 (D14): the creator dashboard shows a listing's numbers from the store in the emulator, and they equal the
// `listings/{id}/daily/*` docs seeded there (global-setup: pnpm seed + fixtures/activity.ts): runs, success and new
// installs summed over the last 30 days (an older doc is left out), the level share, and the listing's installs and
// active users. The dashboard reads only; nothing runs.
import { expect, storeReady, test } from './fixtures/extension';
import { expectNoRuns } from './fixtures/effects';
import { dayKey, getDoc, listIds, listing, runTag, setDoc, signIn } from './fixtures/store';
import { OLD_DAY } from './fixtures/activity';

const ID = 'shop-reorder';

interface Daily { runs: number; success: number; L0: number; L1: number; L2: number; installs: number }

const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;

test('E2E-18 dashboard numbers equal seeded daily docs', async ({ ext, panel, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  const before = (await listing(ID))!;
  expect(before.status).toBe('published');

  // The seeded daily docs, read straight from the emulator.
  const days = await listIds(`listings/${ID}/daily`);
  const from = dayKey(29);
  const recent = days.filter((d) => d >= from);
  expect(recent.length, 'seeded daily docs in the last 30 days').toBeGreaterThan(0);
  expect(days, 'a seeded doc older than 30 days, which the dashboard leaves out').toContain(dayKey(OLD_DAY));
  const docs = await Promise.all(recent.map((d) => getDoc<Daily>(`listings/${ID}/daily/${d}`)));
  const sum = (k: keyof Daily) => docs.reduce((n, d) => n + (d?.[k] ?? 0), 0);
  const t = { runs: sum('runs'), success: sum('success'), L0: sum('L0'), L1: sum('L1'), L2: sum('L2'), installs: sum('installs') };
  expect(t.runs).toBeGreaterThan(0);

  // The dashboard lists the signed-in creator's listings: make this person the seeded listing's owner for the test.
  const uid = await signIn(ext, panel, `e2e-dashboard-${runTag()}@example.com`);
  await setDoc(`listings/${ID}`, { ownerUid: uid });
  try {
    await panel.goto(ext.url('/dashboard'));
    await expect(panel.getByRole('heading', { level: 1, name: 'Creator dashboard' })).toBeVisible();
    const card = panel.locator('.once-dash-listing').filter({ hasText: `${ID} · v${before.latestVersion}` });
    await expect(card).toHaveCount(1);
    await expect(card.getByRole('heading', { name: before.title })).toBeVisible();

    // Listing stats and the 30-day sums of the daily docs.
    await expect(card.getByTestId('installs')).toHaveText(String(before.stats.installs));
    await expect(card.getByTestId('active')).toHaveText(String(before.stats.activeUsers7d));
    await expect(card.getByTestId('runs')).toHaveText(String(t.runs));
    await expect(card.getByTestId('success')).toHaveText(pct(t.success, t.runs));
    await expect(card.getByTestId('daily-installs')).toHaveText(String(t.installs));
    for (const l of ['L0', 'L1', 'L2'] as const) await expect(card.getByTestId(`level-${l}`)).toHaveText(String(t[l]));
    const total = t.L0 + t.L1 + t.L2;
    await expect(card.getByLabel('Level share of step answers')).toContainText(`No model ${pct(t.L0, total)}`);
    await expect(card.getByLabel('Level share of step answers')).toContainText(`On device ${pct(t.L1, total)}`);
    await expect(card.getByLabel('Level share of step answers')).toContainText(`Cloud ${pct(t.L2, total)}`);
    await expect(card).toContainText('No reviews yet.');
  } finally {
    await setDoc(`listings/${ID}`, { ownerUid: before.ownerUid });
  }
  expect((await listing(ID))!.ownerUid).toBe(before.ownerUid);

  await expectNoRuns(ext);
  expect(downloads).toEqual([]);
});
