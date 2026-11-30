// E2E-27 (T2, TESTING §6.2): typing into a password field is blocked at run time. A recipe's "search" box ends up
// bound to the Demo Portal's password field (a fooled or hostile setup): the run refuses to type, with either
// driver, nothing is typed into the page, the text never reaches the ledger and nothing after the step runs.
import { expect, test, type Ext } from './fixtures/extension';
import { DEMO, demoState, resetDemo } from './fixtures/demo';
import { PICK } from './fixtures/fake-ai';
import type { RecipeJson } from './fixtures/recipes';
import type { Page } from '@playwright/test';

const ID = 'portal-search';
const TEXT = 'October statement';

const RECIPE: RecipeJson = {
  specVersion: 1,
  id: ID,
  version: '1.0.0',
  kind: 'act',
  category: 'money',
  title: 'Search my portal',
  description: 'Opens the account portal and searches it for a statement.',
  tags: ['test'],
  trigger: { type: 'manual' },
  permissions: ['act.sites'],
  sites: ['http://localhost:5174/demo/portal*'],
  inputs: [
    { key: 'portalUrl', label: 'Account portal address', kind: 'url', required: true, default: `${DEMO.portal}`, scope: 'install' },
  ],
  targets: {
    search: { description: 'The search box', role: 'textbox', binding: 'portal' },
  },
  setup: {
    bindings: [{ id: 'portal', purpose: 'Find the search box on your portal', page: '{{inputs.portalUrl}}/signin', kind: 'targets', targets: ['search'] }],
  },
  steps: [
    { id: 'open', kind: 'act.open', with: { url: '{{inputs.portalUrl}}/signin' } },
    { id: 'find', kind: 'act.type', target: 'search', with: { text: TEXT } },
    { id: 'next', kind: 'act.navigate', with: { url: '{{inputs.portalUrl}}/statements' } },
  ],
};

/** Setup with a fooled on-device model: "search" → the password field. */
async function setUpFooled(ext: Ext, panel: Page, driver: 'dom' | 'cdp'): Promise<void> {
  await ext.installRecipe(RECIPE, { driver });
  await ext.fakeAi({
    L1: { rules: [{ match: PICK, pick: { search: '\\|textbox\\s*\\|\\s*Password' } }] },
    L2: { available: false, rules: [] },
  });
  await panel.goto(ext.url(`/library/${ID}`));
  await panel.getByRole('button', { name: 'Set up again' }).click();
  await expect(panel.locator('li[data-binding="portal"][data-status]')).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Save setup' }).click();
  await expect.poll(async () => (await ext.get<Record<string, { locators?: Record<string, { fingerprint: { type?: string } }> }>>(`bindings:${ID}`))
    ?.portal?.locators?.search?.fingerprint.type).toBe('password');
  await ext.fakeAi({ L1: { rules: [] }, L2: { available: false, rules: [] } });
}

for (const driver of ['dom', 'cdp'] as const) {
  test(`E2E-27 typing into a password field is blocked at run time (${driver} driver)`, async ({ ext, panel, context, downloads }) => {
    await resetDemo(context, { layout: 'v1' });
    await setUpFooled(ext, panel, driver);
    if (driver === 'cdp') await ext.spyDebugger();
    const started = Date.now();
    await panel.getByRole('button', { name: 'Run now' }).click();
    await expect(panel.getByTestId('run-summary').first()).toContainText(/Stopped|Failed/, { timeout: 30_000 });
    await expect(panel.getByTestId('run-summary').first()).toContainText(/never types into password/);
    const run = await ext.waitForRun(ID, { stepId: 'find', after: started });

    const find = run.find((e) => e.stepId === 'find')!;
    expect(find).toMatchObject({ kind: 'act.type', target: 'search', leftDevice: false });
    expect(find.located).toMatchObject({ level: 'L0', name: 'Password' });
    // The ledger keeps how the element was found and why the step stopped.
    expect(find.reason).toBe('stored locator matched → Once never types into password or card fields');
    expect(run.map((e) => e.stepId), 'nothing ran after the refused step').toEqual(['open', 'find']);
    expect(JSON.stringify(run), 'the text never reaches the ledger').not.toContain(TEXT);
    expect(await ext.fakeCalls()).toEqual([]);

    // The page: the password field stays empty and the form was not submitted.
    const tab = context.pages().find((p) => p.url().startsWith(`${DEMO.portal}/signin`));
    expect(tab, 'the run tab').toBeDefined();
    await expect(tab!.getByLabel('Password')).toHaveValue('');
    await expect(tab!.getByLabel('Email')).toHaveValue('');
    await expect(tab!.getByRole('alert')).toHaveText('');
    if (driver === 'cdp') {
      const cdp = await ext.debuggerCalls();
      expect(cdp.filter((m) => m === 'Input.insertText' || m === 'Input.dispatchKeyEvent'), 'no keystrokes sent').toEqual([]);
    }

    const demo = await demoState(context);
    expect(demo.tickets).toEqual([]);
    expect(demo.orders).toEqual([]);
    expect(downloads).toEqual([]);
    expect(await ext.notifications()).toEqual([]);
  });
}
