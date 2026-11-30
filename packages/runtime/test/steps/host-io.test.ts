import { describe, expect, it } from 'vitest';
import { copy } from '../../src/steps/copy';
import { inbox } from '../../src/steps/inbox';
import { notify } from '../../src/steps/notify';
import { show } from '../../src/steps/show';
import { storeGet, storeSet } from '../../src/steps/store';
import { closeTabs, listTabs } from '../../src/steps/tabs';
import { FakeHost } from '../../src/testing/fake-host';
import { envFor, makeCtx } from '../helpers';

describe('code.store_get / code.store_set', () => {
  it('round-trips a value under a recipe-scoped key', async () => {
    const ctx = makeCtx();
    expect(await storeGet({ key: 'last' }, envFor(ctx))).toEqual({ ok: true, value: { value: null } });
    expect(await storeSet({ key: 'last', value: { price: 24.99 } }, envFor(ctx))).toEqual({ ok: true, value: {} });
    expect(ctx.host.data.get('store:test-recipe:last')).toEqual({ price: 24.99 });
    expect(await storeGet({ key: 'last' }, envFor(ctx))).toEqual({ ok: true, value: { value: { price: 24.99 } } });
  });
  it('rejects empty and oversized keys', async () => {
    expect(await storeGet({ key: '' }, envFor(makeCtx()))).toMatchObject({ ok: false });
    expect(await storeSet({ key: 'k'.repeat(201), value: 1 }, envFor(makeCtx()))).toMatchObject({ ok: false });
  });
});

describe('code.notify / code.inbox / code.show / code.copy', () => {
  it('notify sends title, body and url', async () => {
    const ctx = makeCtx();
    await notify({ title: 'Price dropped', body: 'Now 19.99', url: 'https://shop.example.org/k' }, envFor(ctx));
    await notify({ title: 'T', body: 'B' }, envFor(ctx));
    expect(ctx.host.notifications).toEqual([{ title: 'Price dropped', body: 'Now 19.99', url: 'https://shop.example.org/k' }, { title: 'T', body: 'B' }]);
  });
  it('inbox adds an info item and returns its id', async () => {
    const ctx = makeCtx();
    expect(await inbox({ title: 'New ticket', body: 'From mail', action: { open: 'x' } }, envFor(ctx))).toEqual({ ok: true, value: { itemId: 'inbox_1' } });
    expect(ctx.host.inboxItems[0]).toEqual({ id: 'inbox_1', kind: 'info', recipeId: 'test-recipe', runId: 'run1', title: 'New ticket', body: 'From mail', action: { open: 'x' } });
  });
  it('show passes text or json', async () => {
    const ctx = makeCtx();
    await show({ text: 'hello' }, envFor(ctx));
    await show({ json: { a: [1] } }, envFor(ctx));
    expect(ctx.host.shown).toEqual(['hello', { a: [1] }]);
  });
  it('copy puts text on the clipboard', async () => {
    const ctx = makeCtx();
    await copy({ text: 'Dear team' }, envFor(ctx));
    expect(ctx.host.clipboard).toEqual(['Dear team']);
  });
});

describe('code.list_tabs / code.close_tabs', () => {
  const tabs = [{ id: 1, title: 'A', url: 'https://a.example.org/', lastAccessed: 5 }, { id: 2, title: 'B', url: 'https://b.example.org/', lastAccessed: 9 }];

  it('lists tabs', async () => {
    const ctx = makeCtx({ host: new FakeHost({ tabs }) });
    expect(await listTabs({ window: 'all' }, envFor(ctx))).toEqual({ ok: true, value: { tabs } });
  });
  it('closes tabs by id list, by tab objects or a single id', async () => {
    const ctx = makeCtx({ host: new FakeHost({ tabs }) });
    expect(await closeTabs({ ids: [1] }, envFor(ctx))).toEqual({ ok: true, value: {} });
    expect(await closeTabs({ ids: [tabs[1]!] }, envFor(ctx))).toMatchObject({ ok: true });
    expect(await closeTabs({ ids: 7 }, envFor(ctx))).toMatchObject({ ok: true });
    expect(ctx.host.closed).toEqual([1, 2, 7]);
  });
  it('rejects ids that are not tab ids', async () => {
    const ctx = makeCtx();
    expect(await closeTabs({ ids: ['x'] }, envFor(ctx))).toMatchObject({ ok: false });
    expect(await closeTabs({ ids: [1.5] }, envFor(ctx))).toMatchObject({ ok: false });
    expect(ctx.host.closed).toEqual([]);
  });
});
