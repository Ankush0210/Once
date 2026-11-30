import { describe, expect, it, vi } from 'vitest';
import { bindingsKey, KEYS, runKey, snapKey, storeKey } from '../src/shared/keys';
import { appendLedger, appendRing, INBOX_MAX, LEDGER_MAX, local, migrate, SCHEMA_VERSION, session } from '../src/shared/storage';
import { chromeConsentStore } from '../src/shared/consent-store';
import { chromeQuotaStore } from '../src/shared/quota-store';
import { addInboxItem, listInbox, removeInboxItem, setInboxStatus } from '../src/shared/inbox';
import type { LedgerEntry } from '../src/shared/messages';
import { chromeMock } from './chrome-mock';

const entry = (i: number): LedgerEntry => ({
  runId: `r${i}`, recipeId: 'page-watcher', recipeVersion: '1.0.0', stepId: 's', at: i, kind: 'code.diff',
  level: 'code', attempt: 1, reason: 'unchanged', ms: 1, leftDevice: false,
});

describe('typed storage', () => {
  it('gets, sets, updates and removes keys in chrome.storage.local', async () => {
    expect(await local.get('installed')).toBeUndefined();
    await local.set('schedules', { 'page-watcher': { nextAt: 5 } });
    expect(await local.get('schedules')).toEqual({ 'page-watcher': { nextAt: 5 } });
    expect(chromeMock().storage.local.data.schedules).toEqual({ 'page-watcher': { nextAt: 5 } });
    const next = await local.update('schedules', (s = {}) => ({ ...s, other: { nextAt: 9, running: true } }));
    expect(Object.keys(next)).toEqual(['page-watcher', 'other']);
    await local.remove('schedules');
    expect(await local.get('schedules')).toBeUndefined();
  });

  it('builds the prefixed keys from LLD §11.4', async () => {
    expect(bindingsKey('shop-reorder')).toBe('bindings:shop-reorder');
    expect(snapKey('page-watcher', 'main')).toBe('snap:page-watcher:main');
    expect(storeKey('a-b', 'k')).toBe('store:a-b:k');
    expect(runKey('r1')).toBe('runs:r1');
    await local.set(snapKey('page-watcher', 'main'), { hash: 'h', text: 't', at: 1 });
    expect(await local.get(snapKey('page-watcher', 'main'))).toEqual({ hash: 'h', text: 't', at: 1 });
  });

  it('serializes concurrent updates of one key in a context', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => local.update('ledger', (l = []) => [...l, entry(i)])));
    expect((await local.get('ledger'))?.map((e) => e.at)).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it('keeps working after an update callback throws', async () => {
    await expect(local.update('queue', () => { throw new Error('bad'); })).rejects.toThrow('bad');
    await local.update('queue', () => []);
    expect(await local.get('queue')).toEqual([]);
  });

  it('uses chrome.storage.session for session keys', async () => {
    await session.set('runWindowId', 42);
    expect(chromeMock().storage.session.data.runWindowId).toBe(42);
    expect(chromeMock().storage.local.data.runWindowId).toBeUndefined();
  });
});

describe('ring buffers', () => {
  it('evicts the oldest ledger entries beyond 1,000', async () => {
    expect(LEDGER_MAX).toBe(1000);
    await appendLedger(Array.from({ length: 990 }, (_, i) => entry(i)));
    await appendLedger(Array.from({ length: 20 }, (_, i) => entry(990 + i)));
    const l = (await local.get('ledger'))!;
    expect(l).toHaveLength(1000);
    expect(l[0]!.at).toBe(10);
    expect(l.at(-1)!.at).toBe(1009);
  });

  it('keeps only the newest items when one append is larger than the buffer', async () => {
    await appendRing('ledger', Array.from({ length: 5 }, (_, i) => entry(i)), 3);
    expect((await local.get('ledger'))!.map((e) => e.at)).toEqual([2, 3, 4]);
  });

  it('evicts the oldest inbox items beyond 200', async () => {
    expect(INBOX_MAX).toBe(200);
    for (let i = 0; i < 205; i++) await addInboxItem({ kind: 'info', recipeId: 'page-watcher', title: `n${i}` }, i);
    const items = await listInbox();
    expect(items).toHaveLength(200);
    expect(items.map((x) => x.title)).not.toContain('n4');
    expect(items.map((x) => x.title)).toContain('n5');
  });
});

describe('inbox', () => {
  it('adds, lists newest first, resolves and removes items', async () => {
    const a = await addInboxItem({ kind: 'approval', recipeId: 'shop-reorder', runId: 'r1', stepId: 'placeOrder', title: 'Approve order' }, 10);
    const b = await addInboxItem({ kind: 'heal', recipeId: 'price-stock-alert', title: 'Layout changed' }, 20);
    expect((await listInbox()).map((x) => x.id)).toEqual([b, a]);
    expect((await listInbox())[1]).toMatchObject({ id: a, status: 'open', at: 10, kind: 'approval' });
    expect(await setInboxStatus(a, 'done')).toBe(true);
    expect(await setInboxStatus('missing', 'done')).toBe(false);
    expect((await listInbox({ status: 'open' })).map((x) => x.id)).toEqual([b]);
    await removeInboxItem(b);
    expect((await listInbox()).map((x) => x.id)).toEqual([a]);
  });

  it('rejects malformed items', async () => {
    await expect(addInboxItem({ kind: 'spam', recipeId: 'x', title: 't' } as never)).rejects.toThrow();
  });
});

describe('migrations', () => {
  it('stamps a fresh install with the current version and runs nothing', async () => {
    const m = vi.fn();
    expect(await migrate({ 1: m }, 1)).toBe(1);
    expect(await local.get(KEYS.schemaVersion)).toBe(1);
    expect(m).not.toHaveBeenCalled();
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(1);
  });

  it('runs each pending migration once, in order', async () => {
    await local.set('installed', {});
    await local.set('schemaVersion', 1);
    const order: number[] = [];
    const ms = { 2: vi.fn(async () => { order.push(2); }), 3: vi.fn(async () => { order.push(3); }) };
    expect(await migrate(ms, 3)).toBe(3);
    expect(order).toEqual([2, 3]);
    expect(await migrate(ms, 3)).toBe(3);
    expect(ms[2]).toHaveBeenCalledOnce();
  });

  it('treats existing data without a version as version 0', async () => {
    await local.set('ledger', []);
    const m1 = vi.fn(async () => undefined);
    await migrate({ 1: m1 }, 1);
    expect(m1).toHaveBeenCalledOnce();
  });

  it('stops at a failing migration and keeps the last good version', async () => {
    await local.set('schemaVersion', 1);
    await expect(migrate({ 2: async () => undefined, 3: async () => { throw new Error('nope'); } }, 3)).rejects.toThrow('nope');
    expect(await local.get('schemaVersion')).toBe(2);
  });
});

describe('ConsentStore', () => {
  it("defaults to 'ask'", async () => {
    const s = chromeConsentStore();
    expect(await s.get('polite-reply', 'run')).toBe('ask');
  });

  it('persists choices per recipe and purpose', async () => {
    const s = chromeConsentStore();
    await s.set('polite-reply', 'run', 'always');
    await s.set('polite-reply', 'heal', 'never');
    expect(await s.get('polite-reply', 'run')).toBe('always');
    expect(await chromeConsentStore().get('polite-reply', 'heal')).toBe('never');
    expect(await s.get('polite-reply', 'configure')).toBe('ask');
    expect(await s.get('other-recipe', 'run')).toBe('ask');
    expect(await local.get('consent')).toEqual({ 'polite-reply': { run: 'always', heal: 'never' } });
  });

  it("reads corrupt values as 'ask'", async () => {
    await local.set('consent', { x: { run: 'yes please' } } as never);
    expect(await chromeConsentStore().get('x', 'run')).toBe('ask');
  });
});

describe('QuotaStore', () => {
  const limits = () => ({ userDailyCloud: 2, setupPerInstall: 1, healPerInstallWeek: 2, creatorDailyBuild: 3, trustedCreatorDailyBuild: 5 });
  const at = (s: string) => new Date(s).getTime();

  it('persists counters in the quota key and resets the day at local midnight', async () => {
    let now = at('2026-11-28T10:00:00');
    const q = chromeQuotaStore(limits, () => now);
    await q.spend('run');
    await q.spend('run');
    expect(await q.allow('run')).toBe(false);
    expect(await chromeQuotaStore(limits, () => now).remaining('run')).toBe(0);
    expect((await local.get('quota'))?.run).toBe(2);
    now = at('2026-11-28T23:59:00');
    expect(await q.allow('run')).toBe(false);
    now = at('2026-11-29T00:01:00');
    expect(await q.allow('run')).toBe(true);
    expect(await q.remaining('run')).toBe(2);
  });

  it('resets heal counts per ISO week and keeps setup per install', async () => {
    let now = at('2026-11-25T12:00:00');          // Wednesday, week 48
    const q = chromeQuotaStore(limits, () => now);
    const scope = { installId: 'i1' };
    await q.spend('heal', scope);
    await q.spend('heal', scope);
    expect(await q.allow('heal', scope)).toBe(false);
    expect(await q.allow('heal', { installId: 'i2' })).toBe(true);
    now = at('2026-11-29T23:00:00');                // Sunday, still week 48
    expect(await q.allow('heal', scope)).toBe(false);
    now = at('2026-11-30T09:00:00');                // Monday, week 49
    expect(await q.allow('heal', scope)).toBe(true);
    await q.spend('setup', scope);
    now = at('2027-01-10T09:00:00');
    expect(await q.allow('setup', scope)).toBe(false);
  });
});
