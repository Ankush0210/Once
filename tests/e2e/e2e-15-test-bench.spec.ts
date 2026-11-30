// E2E-15 (D10): the Studio test bench runs 10 shop-reorder cases in real tabs on the Demo Shop, always as a dry run:
// v1 cases need no model, v2 cases re-locate on device, and a case with on-device AI unavailable asks consent and
// uses cloud picks. The report shows the levels and is saved with the content hash. The layout and "on-device AI
// unavailable" toggles override a case. Nothing is ordered.
// E2E-15b (D12): "Fix this" on a failing case asks cloud AI (after consent) for a patch, shows the explanation and the
// diff; accepting saves the recipe and re-runs the case, which now passes.
import { expect, test } from './fixtures/extension';
import { demoState, resetDemo } from './fixtures/demo';
import { PICK } from './fixtures/fake-ai';
import { SHOP_PICKS } from './fixtures/shop';
import {
  caseRow, consentDialog, draft, FIX_EXPLANATION, FIXED_INSTRUCTION, fixAnswer, OLD_AND_NEW, openStudio, PLAIN, priceAnswers, priceCase,
  priceCheck, putDraft, recipeCases, sendConsent, shopDraft, type CaseJson,
} from './fixtures/studio';
import type { Page } from '@playwright/test';

const SHOP = 'http://localhost:5174/demo/shop';

/**
 * Ten cases in shop-reorder's own format: its t01, t03, t04 and t06 plus variants of them. 6 run on v1, 3 on v2 and
 * one on v2 without on-device AI. Every case orders the kettle: the fake picks name the kettle's controls, and a
 * stored "first result" locator only matches the product it was set up on.
 */
function tenCases(): CaseJson[] {
  const base = recipeCases('shop-reorder');
  const own = (id: string) => base.find((c) => c.id === id)!;
  const like = (from: string, id: string, name: string, o: Partial<CaseJson> & { items?: string[] } = {}): CaseJson => {
    const { items, ...rest } = o;
    return { ...own(from), id, name, ...rest, inputs: { shopUrl: SHOP, items: items ?? ['kettle'] } };
  };
  // The asserts stay as the recipe writes them: urlMatches is a regex ("/demo/shop/checkout$"), as in act.assert.
  return [
    own('t01'), own('t03'), own('t04'), own('t06'),
    like('t01', 't07', 'v1 with on-device AI unavailable: no model needed', { deviceAvailable: false }),
    like('t01', 't12', 'the kettle twice, v1', { items: ['kettle', 'kettle'] }),
    like('t01', 't13', 'capital letters, v1', { items: ['KETTLE'] }),
    like('t01', 't14', 'enamel kettle, v1', { items: ['enamel kettle'] }),
    like('t04', 't15', 'the kettle twice, v2: the second item reuses the first pick', { items: ['kettle', 'kettle'] }),
    like('t04', 't16', 'capital letters, v2', { items: ['KETTLE'] }),
  ];
}

/** Clicks Send on every cloud consent the run asks for, until the bench is idle again; returns how many it answered. */
async function runAndConsent(panel: Page, start: () => Promise<void>): Promise<number> {
  await start();
  const consent = consentDialog(panel);
  const busy = panel.getByRole('status').filter({ hasText: /^Running / });
  let answered = 0;
  const end = Date.now() + 240_000;
  while (Date.now() < end) {
    if (await consent.isVisible()) {
      await sendConsent(panel);
      answered++;
      continue;
    }
    if (!(await busy.count())) {
      await panel.waitForTimeout(300);
      if (!(await busy.count()) && !(await consent.isVisible())) return answered;
    }
    await panel.waitForTimeout(250);
  }
  const dialogs = await panel.getByRole('alertdialog').or(panel.getByRole('dialog')).allTextContents();
  const rows = await panel.locator('tr[data-case]').allTextContents();
  throw new Error(`the test bench did not finish in 240 s\ndialogs: ${JSON.stringify(dialogs)}\nrows:\n${rows.join('\n')}`);
}

test('E2E-15 test bench: 10 cases incl. v2 layout and device-unavailable toggles; report shows levels', async ({ ext, panel, context, downloads }) => {
  test.setTimeout(420_000);
  await resetDemo(context);
  const cases = tenCases();
  const v1 = cases.filter((c) => c.layout === 'v1').map((c) => c.id);
  const v2 = cases.filter((c) => c.layout === 'v2' && c.deviceAvailable !== false).map((c) => c.id);
  expect([v1.length, v2.length]).toEqual([6, 3]);
  await shopDraft(ext, panel, 'e2e-bench', cases);
  // Picks name the Demo Shop controls, on device and in the cloud.
  await ext.fakeAi({ L1: { rules: [{ match: PICK, pick: SHOP_PICKS }] }, L2: { rules: [{ match: PICK, pick: SHOP_PICKS }] } });
  await ext.set({ ledger: [] });

  await openStudio(ext, panel, '/studio/e2e-bench/tests');
  await expect(panel.getByText('Tests always run as a dry run')).toBeVisible();
  await expect(panel.getByTestId('report-summary')).toHaveText('No report for this version yet.');
  for (const c of cases) await expect(caseRow(panel, c.id)).toContainText('Not run');

  // Run all: the case without on-device AI (t06) asks consent before each cloud pick; then every case has a result.
  const consents = await runAndConsent(panel, () => panel.getByRole('button', { name: 'Run all' }).click());
  expect(consents).toBeGreaterThanOrEqual(1);
  expect((await ext.fakeCalls()).filter((c) => c.level === 'L2')).toHaveLength(consents);
  for (const c of cases) await expect(caseRow(panel, c.id), `${c.id} ${c.name}`).toContainText('Pass');
  for (const id of v1) {
    await expect(caseRow(panel, id)).toContainText('No model');
    await expect(caseRow(panel, id)).not.toContainText(/On device|Cloud/);
  }
  for (const id of v2) await expect(caseRow(panel, id), id).toContainText('On device');
  await expect(caseRow(panel, 't06')).toContainText('Cloud');

  // The saved report: 10 of 10, levels per case (highest model level any step used), the current content hash.
  const saved = (await draft(ext, 'e2e-bench'))!.lastReport!;
  expect(saved).toMatchObject({ n: 10, pass: 10, levels: { L0: 6, L1: 3, L2: 1 } });
  expect(saved.cases.map((c) => c.id).sort()).toEqual(cases.map((c) => c.id).sort());
  await expect(panel.getByTestId('report-summary')).toHaveText(
    `Report saved: 10 of 10 pass (100%) · No model 6 · On device 3 · Cloud 1 · hash ${saved.contentHash!.slice(0, 12)}`,
  );

  // Layout toggle: v2 for a v1 case → its targets are re-located on device.
  const layout = panel.getByRole('group', { name: 'Robustness' }).getByRole('combobox');
  await layout.selectOption('v2');
  await runAndConsent(panel, () => caseRow(panel, 't01').getByRole('button', { name: 'Run', exact: true }).click());
  await expect(caseRow(panel, 't01')).toContainText('Pass');
  await expect(caseRow(panel, 't01')).toContainText('On device');
  await expect(panel.getByTestId('report-summary')).toContainText('No model 5 · On device 4 · Cloud 1');

  // Device toggle: with on-device AI unavailable a v2 run needs cloud picks, after consent.
  await panel.getByRole('checkbox', { name: 'On-device AI unavailable' }).check();
  const asked = await runAndConsent(panel, () => caseRow(panel, 't04').getByRole('button', { name: 'Run', exact: true }).click());
  expect(asked).toBeGreaterThanOrEqual(1);
  await expect(caseRow(panel, 't04')).toContainText('Pass');
  await expect(caseRow(panel, 't04')).toContainText('Cloud');
  await expect(panel.getByTestId('report-summary')).toContainText('No model 5 · On device 3 · Cloud 2');

  // Back to "as each case says" with the device on: a v1 case needs no model again.
  await layout.selectOption('');
  await panel.getByRole('checkbox', { name: 'On-device AI unavailable' }).uncheck();
  await runAndConsent(panel, () => caseRow(panel, 't01').getByRole('button', { name: 'Run', exact: true }).click());
  await expect(caseRow(panel, 't01')).toContainText('No model');

  // Model calls were picks only, and every cloud call followed a consent the person gave.
  const calls = await ext.fakeCalls();
  expect(calls.length).toBeGreaterThan(0);
  for (const c of calls) expect(c.text).toMatch(new RegExp(PICK));
  expect(calls.filter((c) => c.level === 'L2')).toHaveLength(consents + asked);
  // Always a dry run: nothing ordered, nothing downloaded, no notification; the installed list is untouched.
  expect((await demoState(context)).orders).toEqual([]);
  expect(downloads).toEqual([]);
  expect(await ext.notifications()).toEqual([]);
  expect(Object.keys(await ext.installed())).not.toContain('e2e-bench');
});

test('E2E-15b Fix this on a failing case → diff → accept → case passes', async ({ ext, panel, context, downloads }) => {
  const ID = 'e2e-fix';
  await putDraft(ext, ID, { recipe: priceCheck(ID), testCases: [priceCase('t01', OLD_AND_NEW), priceCase('t02', PLAIN)] });
  await ext.fakeAi({ L1: { rules: priceAnswers() }, L2: { rules: [fixAnswer()] } });
  await openStudio(ext, panel, `/studio/${ID}/tests`);

  await panel.getByRole('button', { name: 'Run all' }).click();
  await expect(caseRow(panel, 't01')).toContainText('Fail');
  await expect(caseRow(panel, 't01')).toContainText('facts.price: expected 24.99, got 2.49');
  await expect(caseRow(panel, 't02')).toContainText('Pass');
  await expect(caseRow(panel, 't02')).toContainText('facts: On device');
  await expect(panel.getByTestId('report-summary')).toContainText('Report saved: 1 of 2 pass (50%)');
  expect(await ext.fakeCalls().then((cs) => cs.map((c) => c.level))).toEqual(['L1', 'L1']);

  // Fix this: consent first, with the failing case in the text that will be sent.
  await caseRow(panel, 't01').getByRole('button', { name: 'Fix this' }).click();
  const preview = await sendConsent(panel);
  expect(preview).toContain('2.49');
  const dialog = panel.getByRole('dialog', { name: 'Suggested fix' });
  await expect(dialog).toContainText(FIX_EXPLANATION);
  const diff = dialog.getByLabel('Changes to the recipe');
  await expect(diff).toContainText('current selling price');
  await expect(diff).toContainText('Extract the price as a number');
  // Nothing changes until the creator accepts.
  expect((await draft(ext, ID))!.recipe.steps[1]!.instruction).toBe(priceCheck(ID).steps[1]!.instruction);

  await dialog.getByRole('button', { name: 'Accept and re-run' }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByText('Fix accepted. The case passes now.')).toBeVisible();
  await expect(caseRow(panel, 't01')).toContainText('Pass');
  expect((await draft(ext, ID))!.recipe.steps[1]!.instruction).toBe(FIXED_INSTRUCTION);

  // t02's result belongs to the old version; Run all saves a fresh report for the fixed recipe.
  await expect(caseRow(panel, 't02')).toContainText('older version');
  await panel.getByRole('button', { name: 'Run all' }).click();
  await expect(panel.getByTestId('report-summary')).toContainText('Report saved: 2 of 2 pass (100%)');
  expect((await draft(ext, ID))!.lastReport).toMatchObject({ n: 2, pass: 2 });

  // One cloud call (the fix, after consent); the rest ran on device. No run reached the ledger, nothing else happened.
  const calls = await ext.fakeCalls();
  expect(calls.filter((c) => c.level === 'L2')).toHaveLength(1);
  expect(calls.find((c) => c.level === 'L2')!.text).toMatch(/^You fix a Once recipe/);
  expect(downloads).toEqual([]);
  expect(await ext.notifications()).toEqual([]);
  expect((await demoState(context)).orders).toEqual([]);
});
