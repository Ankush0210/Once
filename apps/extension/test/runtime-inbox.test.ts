// B9 inbox processing: heal, sign-in, queued steps and pending on-device items (approvals: runtime-schedule.test.ts).
import { describe, expect, it, vi } from 'vitest';
import { err, ok, onceError } from '@once/spec';
import { actOnInbox, retryOffline, signInUrl, type InboxDeps } from '../src/run/inbox-actions';
import { queueStep } from '../src/run/deps';
import { addInboxItem, listInbox, type InboxItemInput } from '../src/shared/inbox';
import { local } from '../src/shared/storage';
import { install, SHOP, shopRecipe } from './runtime-fixtures';

function deps(o: Partial<InboxDeps> = {}) {
  const started: string[] = [];
  const d: InboxDeps = {
    runs: {
      start: vi.fn(async (recipeId: string) => { started.push(recipeId); return ok({ runId: `run_${started.length}` }); }),
      resume: vi.fn(async (runId: string) => ok({ runId })),
    },
    heal: vi.fn(async () => ({ ok: true, via: 'pending', message: 'healed addToCart' })),
    openTab: vi.fn(async () => undefined),
    online: () => true,
    ...o,
  };
  return { d, started };
}

async function item(input: Partial<InboxItemInput> & Pick<InboxItemInput, 'kind'>) {
  await addInboxItem({ recipeId: 'shop-reorder', title: 't', ...input });
  return (await listInbox())[0]!;
}

describe('actOnInbox (B9)', () => {
  it('heal: approve heals in the foreground and closes the item; reject keeps the binding', async () => {
    const { d } = deps();
    const h = await item({ kind: 'heal', data: { type: 'heal', recipeId: 'shop-reorder', bindingId: 'shop' } });
    expect(await actOnInbox(h, 'approve', d)).toEqual(ok('healed addToCart'));
    expect(d.heal).toHaveBeenCalledWith('shop-reorder', 'shop');
    expect((await listInbox())[0]!.status).toBe('done');
    const h2 = await item({ kind: 'heal', data: { type: 'heal', recipeId: 'shop-reorder', bindingId: 'shop' } });
    await actOnInbox(h2, 'reject', d);
    expect((await listInbox())[0]!.status).toBe('dismissed');
    expect(d.heal).toHaveBeenCalledTimes(1);
  });

  it('heal: a failed heal leaves the item open with the reason', async () => {
    const { d } = deps({ heal: async () => ({ ok: false, message: 'consent declined' }) });
    const h = await item({ kind: 'heal', data: { type: 'heal', recipeId: 'shop-reorder', bindingId: 'shop' } });
    const r = await actOnInbox(h, 'approve', d);
    expect(!r.ok && r.error.message).toBe('consent declined');
    expect((await listInbox())[0]!.status).toBe('open');
  });

  it('sign-in: opens the recipe\'s site, then Retry runs it again', async () => {
    await install(shopRecipe(), { shopUrl: SHOP, items: ['kettle'] });
    const { d, started } = deps();
    const s = await item({ kind: 'sign_in', runId: 'run_0' });
    expect(await signInUrl(s)).toBe(`${SHOP}`);
    expect((await actOnInbox(s, 'approve', d)).ok).toBe(true);
    expect(d.openTab).toHaveBeenCalledWith(SHOP);
    expect((await listInbox())[0]!.status).toBe('open');
    expect(await actOnInbox((await listInbox())[0]!, 'retry', d)).toEqual(ok('started run run_1'));
    expect(started).toEqual(['shop-reorder']);
    expect((await listInbox())[0]!.status).toBe('done');
  });

  it('queued step: retries only when online and clears the queue entry', async () => {
    await queueStep({ runId: 'run_q', recipeId: 'shop-reorder', stepId: 'judge', input: 'x', reason: 'offline: cloud step waits for the network', at: 1 });
    const q = (await listInbox({ kind: 'queued_step' }))[0]!;
    expect(q).toMatchObject({ runId: 'run_q', data: { type: 'retry', recipeId: 'shop-reorder' } });
    const off = deps({ online: () => false });
    const r = await actOnInbox(q, 'retry', off.d);
    expect(!r.ok && r.error.code).toBe('OFFLINE_QUEUED');
    const on = deps();
    expect((await actOnInbox(q, 'retry', on.d)).ok).toBe(true);
    expect(await local.get('queue')).toEqual([]);
  });

  it('a retried queued step runs again with the run inputs it had (E2E-30: polite-reply lost its draft)', async () => {
    await queueStep({ runId: 'run_d', recipeId: 'polite-reply', stepId: 'reply', input: 'x', reason: 'offline: device unavailable', at: 1 }, { draft: 'Send it now.' });
    const q = (await listInbox({ kind: 'queued_step' }))[0]!;
    expect(q.data).toEqual({ type: 'retry', recipeId: 'polite-reply', inputs: { draft: 'Send it now.' } });
    const { d } = deps();
    expect(await retryOffline(d)).toEqual(['polite-reply']);
    expect(d.runs.start).toHaveBeenCalledWith('polite-reply', { mode: 'foreground', inputs: { draft: 'Send it now.' } });
  });

  it('back online: re-runs recipes that waited for the network, not those waiting for consent', async () => {
    await queueStep({ runId: 'run_a', recipeId: 'page-watcher', stepId: 's', input: '', reason: 'offline: no network', at: 1 });
    await queueStep({ runId: 'run_b', recipeId: 'polite-reply', stepId: 's', input: '', reason: 'needs consent for cloud AI: …', at: 1 });
    const { d, started } = deps();
    expect(await retryOffline(d)).toEqual(['page-watcher']);
    expect(started).toEqual(['page-watcher']);
    expect(await retryOffline(deps({ online: () => false }).d)).toEqual([]);
  });

  it('approval: a run that is no longer waiting closes the item with the reason; handled items are refused', async () => {
    const { d } = deps({ runs: { start: async () => ok({ runId: 'x' }), resume: async () => err(onceError('APPROVAL_EXPIRED', 'this run is no longer waiting for approval')) } });
    const a = await item({ kind: 'approval', runId: 'run_x', data: { type: 'resume_run', runId: 'run_x' } });
    expect(await actOnInbox(a, 'approve', d)).toEqual(ok('this run is no longer waiting for approval'));
    const again = await actOnInbox((await listInbox())[0]!, 'approve', d);
    expect(!again.ok && again.error.message).toMatch(/already handled/);
  });

  it('pending on-device item: Retry runs it in the foreground', async () => {
    const { d, started } = deps();
    const p = await item({ kind: 'pending_ai', data: { type: 'run', recipeId: 'shop-reorder' } });
    expect((await actOnInbox(p, 'retry', d)).ok).toBe(true);
    expect(started).toEqual(['shop-reorder']);
  });

  it('pending on-device item of a page_visit run: Retry runs it on the page it was for', async () => {
    const { d } = deps();
    const p = await item({ kind: 'pending_ai', data: { type: 'run', recipeId: 'shop-reorder', triggerUrl: 'https://news.example/a' } });
    expect((await actOnInbox(p, 'retry', d)).ok).toBe(true);
    expect(d.runs.start).toHaveBeenCalledWith('shop-reorder', { mode: 'foreground', triggerUrl: 'https://news.example/a' });
  });
});
