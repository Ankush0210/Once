import { expect, it } from 'vitest';
import { actOptions, actTests, loadRecipe, recipeSuite, runActCase, type RecipePackage } from '../_harness';

const pkg = loadRecipe(import.meta.url);
const byId = (id: string) => pkg.cases.find((c) => c.id === id)!;

const extra = (p: RecipePackage) => {
  actTests(p);

  it('v1 at L0: no model call, the CSV link is clicked in a background tab and you are notified', async () => {
    const run = await runActCase(p, byId('t01'), { mode: 'L0' });
    expect(run.result).toMatchObject({ status: 'ok', calls: { L1: 0, L2: 0 }, levels: { latest: 'L0', go: 'L0', save: 'L0' } });
    expect(run.world.tabs.opened[0]).toMatchObject({ background: true });
    expect(run.world.tabs.actions.at(-1)).toMatchObject({ name: 'Download CSV', action: { type: 'click' } });
    expect(run.host.notifications).toEqual([{
      title: 'New statement: 142.18',
      body: 'Your October 2026 statement was issued on 2026-11-01. Once saved its CSV file.',
      url: 'http://localhost:5174/demo/portal/statements',
    }]);
  });

  it('the same statement next month: no notification and no second download', async () => {
    const first = await runActCase(p, byId('t01'), { mode: 'L0' });
    const again = await runActCase(p, byId('t01'), { mode: 'L0', store: first.host.data });
    expect(again.result.status).toBe('ok');
    expect(again.result.outputs.seen).toMatchObject({ changed: false });
    expect(again.result.levels).toMatchObject({ latest: 'L0' });
    expect(again.ctx.ledger.entries.filter((e) => e.level === 'skipped').map((e) => e.stepId)).toEqual(['save', 'note']);
    expect(again.host.notifications).toHaveLength(0);
    expect(again.world.tabs.actions.map((a) => a.name)).not.toContain('Download CSV');
  });

  it('v2 layout: the rules break, on-device AI reads the statement, both bindings are reported stale', async () => {
    const run = await runActCase(p, byId('t02'), { mode: 'L0' });
    expect(run.result.status).toBe('ok');
    expect(run.result.levels).toMatchObject({ latest: 'L1', save: 'L1' });
    expect(run.result.staleBindings.sort()).toEqual(['portal', 'statement']);
    expect(run.ctx.ledger.entries.find((e) => e.stepId === 'latest')?.reason).toMatch(/^binding rule failed/);
  });

  it('signed out: SIGN_IN_REQUIRED with a sign-in item in the inbox; no password is ever typed', async () => {
    const run = await runActCase(p, byId('t11'), { mode: 'L1' });
    expect(run.result.error?.code).toBe('SIGN_IN_REQUIRED');
    expect(run.host.inboxItems).toMatchObject([{ kind: 'sign_in', title: 'Please sign in to localhost:5174' }]);
    expect(run.world.tabs.actions.filter((a) => a.action.type === 'type')).toHaveLength(0);
  });

  it('unattended with consent "ask": the statement read waits in the inbox queue instead of asking', async () => {
    const run = await runActCase(p, byId('t02'), { mode: 'L2', consent: 'ask' });
    expect(run.result).toMatchObject({ status: 'queued', error: { code: 'OFFLINE_QUEUED', stepId: 'latest' } });
    expect(run.consentAsked).toBe(0);
    expect(run.cloud.calls).toHaveLength(0);
  });
};

recipeSuite(import.meta.url, { ...actOptions(pkg), extra });
