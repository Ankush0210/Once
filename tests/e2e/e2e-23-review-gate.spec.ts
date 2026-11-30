// E2E-23 (E10): a signed-in person can't review polite-reply before running it (no runMarks entry); after one run
// (its receipt carries counts only) the review form opens, and the posted review shows the verified run count.
import { expect, storeReady, test } from './fixtures/extension';
import { expectNoSideEffects } from './fixtures/effects';
import { deviceOnly } from './fixtures/fake-ai';
import { getDoc, listIds, runTag, signIn } from './fixtures/store';

const ID = 'polite-reply';
const POLITE = 'Hi! Could you send the report by Friday? Thank you.';

test('E2E-23 review blocked before a run; allowed after one verified run', async ({ ext, panel, context, downloads }) => {
  test.skip(!storeReady(), 'needs the emulators and the seeded store');
  const uid = await signIn(ext, panel, `reviewer-${runTag()}@example.com`, 'E2E reviewer');
  const reviews = panel.locator('section[data-section="reviews"]');

  // Before any run: blocked with an explanation, no form.
  await panel.goto(ext.url(`/store/l/${ID}`));
  await expect(reviews.getByTestId('review-blocked')).toContainText('You can review after one verified run.');
  await expect(reviews.getByRole('form', { name: 'Write a review' })).toHaveCount(0);
  expect(await getDoc(`runMarks/${uid}_${ID}`)).toBeUndefined();

  // One run of the installed starter copy (on-device rewrite, then the copy the person confirms).
  await ext.fakeAi(deviceOnly([{ match: 'Rewrite the draft as a polite reply', json: { text: POLITE, before: 'rude' } }]));
  await panel.goto(ext.url(`/library/${ID}`));
  await panel.getByLabel('Your draft').fill('Send me the report now.');
  await panel.getByRole('button', { name: 'Run now' }).click();
  await panel.getByRole('alertdialog').getByRole('button', { name: 'Yes, do it' }).click();
  await expect(panel.getByTestId('run-summary').first()).toContainText('Finished.');
  const run = await ext.waitForRun(ID, { stepId: 'copy' });
  expect(run.find((e) => e.stepId === 'reply')).toMatchObject({ level: 'L1', verdict: 'pass', leftDevice: false });
  expect(run.some((e) => e.leftDevice)).toBe(false);
  expect((await ext.fakeCalls()).map((c) => c.level)).toEqual(['L1']);

  // The receipt marks one verified run for this account (counts only).
  await expect.poll(async () => (await getDoc<{ count: number }>(`runMarks/${uid}_${ID}`))?.count, { timeout: 20_000 }).toBe(1);
  const mark = (await getDoc<Record<string, unknown>>(`runMarks/${uid}_${ID}`))!;
  expect(Object.keys(mark).sort()).toEqual(['count', 'lastAt', 'recipeId', 'uid']);

  // Now the review form opens; the posted review carries the verified run count.
  await panel.goto(ext.url(`/store/l/${ID}`));
  const form = reviews.getByRole('form', { name: 'Write a review' });
  await expect(form).toBeVisible();
  await expect(reviews.getByTestId('review-blocked')).toHaveCount(0);
  await form.getByRole('button', { name: 'Post review' }).click();
  await expect(form.getByRole('alert')).toHaveText('Choose 1 to 5 stars.');
  await form.getByLabel('4 stars').check({ force: true });
  await form.getByLabel('Review').fill('Turned my grumpy draft into a kind note.');
  await form.getByRole('button', { name: 'Post review' }).click();
  const mine = reviews.locator('li').filter({ hasText: 'your review' });
  await expect(mine).toContainText('4 of 5');
  await expect(mine).toContainText('1 verified run');
  await expect(mine).toContainText('Turned my grumpy draft into a kind note.');
  expect(await getDoc(`listings/${ID}/reviews/${uid}`)).toMatchObject({ rating: 4, verifiedRuns: 1 });
  await expect(reviews.getByRole('form', { name: 'Edit your review' })).toBeVisible();
  expect(await listIds(`listings/${ID}/reviews`)).toContain(uid);

  await expectNoSideEffects(ext, context, downloads);
});
