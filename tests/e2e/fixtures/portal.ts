// The unattended portal-statement variant with a commit step (E2E-10, E2E-11, E2E-25-style): it reads the newest
// statement like portal-statement, then files a ticket about it on the Demo Portal, and "Submit" is a commit.
// Installed with unattended on; runs are started by its alarm (background, minimized run window).
import { expect, type Page } from '@playwright/test';
import type { Entry, Ext } from './extension';
import { named, PICK, type FakeScriptFile } from './fake-ai';
import { recipe, type RecipeJson } from './recipes';

export const TICKET_TITLE = 'New statement October 2026';

export function portalCommitVariant(): RecipeJson {
  const base = recipe('portal-statement');
  // Without the download and notify steps, and without the 'statement' fields binding: the Demo Portal is a
  // client-rendered page, so rules built from its fetched HTML can't work; the extract step runs on the device.
  const steps = base.steps.filter((s) => s.id !== 'save' && s.id !== 'note').map((s) => {
    if (s.id !== 'latest') return s;
    const { compile: _c, ...rest } = s;
    return rest;
  });
  return {
    ...base,
    version: '1.0.1',
    title: 'Statement saver with a ticket',
    permissions: ['act.sites', 'act.unattended', 'storage.local', 'notify', 'cloud.ai'],
    targets: {
      ...base.targets,
      ticketTitle: { description: 'The title field of the new ticket form', role: 'textbox', binding: 'portal' },
      submitTicket: { description: 'The button that submits the ticket', role: 'button', commit: true, binding: 'portal' },
    },
    setup: {
      bindings: [
        { id: 'portal', purpose: 'Find the Statements link, the CSV link and the ticket form on your portal', page: '{{inputs.portalUrl}}', kind: 'targets', targets: ['statementsLink', 'latestCsv', 'ticketTitle', 'submitTicket'] },
      ],
    },
    steps: [
      ...steps,
      { id: 'tickets', kind: 'act.navigate', with: { url: '{{inputs.portalUrl}}/tickets' } },
      { id: 'title', kind: 'act.type', target: 'ticketTitle', with: { text: 'New statement {{steps.latest.period}}' } },
      { id: 'submit', kind: 'act.click', target: 'submitTicket' },
      { id: 'note', kind: 'code.notify', with: { title: 'Ticket filed', body: 'Filed a ticket about {{steps.latest.period}}', url: '{{inputs.portalUrl}}/tickets' } },
    ],
  };
}

/** On-device picks by name and the statement facts (grounded in the Demo Portal's newest statement). */
export const portalAi = (): FakeScriptFile => ({
  L1: {
    rules: [
      {
        match: PICK,
        pick: {
          statementsLink: '\\|link\\s*\\|\\s*Statements', latestCsv: 'Download CSV', ticketTitle: '\\|textbox\\s*\\|\\s*Title', submitTicket: named('Submit'),
        },
      },
      { match: 'Find the newest statement', json: { period: 'October 2026', issued: '2026-11-01', amount: 142.18 } },
    ],
  },
  L2: { available: false, rules: [] },
});

/** Installs the variant (unattended, on), sets it up from the Library (on-device picks) and fires its alarm. */
export async function runUntilPaused(ext: Ext, panel: Page): Promise<{ runId: string; entries: Entry[] }> {
  await ext.installRecipe(portalCommitVariant(), { enabled: true, unattended: true });
  await ext.fakeAi(portalAi());
  await panel.goto(ext.url('/library/portal-statement'));
  await panel.getByRole('button', { name: 'Set up again' }).click();
  await expect(panel.locator('li[data-binding="portal"][data-status]')).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Save setup' }).click();
  await expect.poll(async () => Object.keys((await ext.get<Record<string, unknown>>('bindings:portal-statement')) ?? {})).toEqual(['portal']);
  await ext.fakeAi(portalAi());
  const after = Date.now();
  await ext.fireAlarm('portal-statement');
  const entries = await ext.waitForRun('portal-statement', { stepId: 'submit', after, timeout: 45_000 });
  const runId = entries[0]!.runId;
  await expect.poll(async () => (await ext.inbox()).some((i) => i.kind === 'approval' && i.runId === runId), { timeout: 15_000 }).toBe(true);
  return { runId, entries };
}
