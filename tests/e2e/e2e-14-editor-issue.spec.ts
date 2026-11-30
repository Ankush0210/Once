// E2E-14 (D8): in the visual editor, an invalid template reference shows a validator issue at its field and path;
// fixing it clears the issue. Every edit autosaves to the draft, which survives a reload. Editing runs nothing.
import { expect, test } from './fixtures/extension';
import { expectNoRuns, expectNoSideEffects } from './fixtures/effects';
import { draft, priceCheck, putDraft } from './fixtures/studio';

const ID = 'e2e-editor';

test('E2E-14 editor: invalid reference → issue at path → fix → valid', async ({ ext, panel, context, downloads }) => {
  await putDraft(ext, ID, { recipe: priceCheck(ID) });
  await panel.goto(ext.url(`/studio/${ID}/edit`));
  const status = panel.getByTestId('save-status');
  await expect(status).toHaveText('Saved. No problems found.');

  // The AI step's input points at a step that doesn't exist.
  const facts = panel.locator('li[data-step="facts"]');
  const field = facts.locator('[data-path="steps.1.input"]');
  const input = field.getByLabel('Input');
  await expect(input).toHaveValue('{{steps.page.text}}');
  await input.fill('{{steps.nope.text}}');

  // The issue is shown at that field (aria-invalid, described by its message) and in the full list by path.
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  const error = field.getByRole('alert');
  await expect(error).toContainText('nope');
  await expect(input).toHaveAttribute('aria-describedby', (await error.getAttribute('id'))!);
  // The summary counts it; opened, the full list names it by path.
  await panel.locator('summary').filter({ hasText: '1 problem' }).click();
  await expect(panel.getByRole('list', { name: 'All problems' }).locator('li').filter({ hasText: 'steps.1.input' })).toHaveCount(1);
  await expect(status).toHaveText('Saved. Fix the problems below before testing or publishing.');
  // The shape is still a recipe, so the invalid edit autosaves (the validator, not the schema, rejects it).
  await expect.poll(async () => (await draft(ext, ID))?.recipe.steps[1]?.input).toBe('{{steps.nope.text}}');

  // Fix it: the issue disappears and the valid recipe is saved.
  await input.fill('{{steps.page.text}}');
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await expect(field.getByRole('alert')).toHaveCount(0);
  await expect(panel.locator('ul[aria-label="All problems"]')).toHaveCount(0);
  await expect(status).toHaveText('Saved. No problems found.');
  await expect.poll(async () => (await draft(ext, ID))?.recipe.steps[1]?.input).toBe('{{steps.page.text}}');

  // The saved draft is what the editor shows after a reload.
  await panel.reload();
  await expect(panel.locator('li[data-step="facts"] [data-path="steps.1.input"]').getByLabel('Input')).toHaveValue('{{steps.page.text}}');
  await expect(panel.getByTestId('save-status')).toHaveText('Saved. No problems found.');

  await expectNoRuns(ext);
  await expectNoSideEffects(ext, context, downloads);
});
