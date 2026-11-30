import { describe, expect, it } from 'vitest';
import { FakeHost, PLACEHOLDER_PNG } from '../src/testing/fake-host';

describe('FakeHost', () => {
  it('stores copies, so a run cannot mutate what it stored', async () => {
    const h = new FakeHost({ store: { 'store:r:a': [1] } });
    expect(await h.store.get('store:r:a')).toEqual([1]);
    const v = { n: 1 };
    await h.store.set('k', v);
    v.n = 2;
    expect(await h.store.get('k')).toEqual({ n: 1 });
    expect(await h.store.get('missing')).toBeUndefined();
  });

  it('answers confirms from a script in order, then yes; or from a function', async () => {
    const req = { runId: 'r', recipeId: 'x', stepId: 's', kind: 'code.copy', summary: 'copy' };
    const h = new FakeHost({ confirm: [false, true] });
    expect([await h.confirm(req), await h.confirm(req), await h.confirm(req)]).toEqual([false, true, true]);
    expect(h.confirms).toHaveLength(3);
    const f = new FakeHost({ confirm: (r) => r.kind !== 'code.close_tabs' });
    expect(await f.confirm({ ...req, kind: 'code.close_tabs' })).toBe(false);
  });

  it('serves pages by URL (404 otherwise), fails fetches when offline, and records them', async () => {
    const h = new FakeHost({ pages: { 'https://a.example.org/': { html: '<title>A</title><p>Hi</p>' } } });
    expect(await h.fetchPage('https://a.example.org/')).toEqual({ text: 'Hi', html: '<title>A</title><p>Hi</p>', title: 'A', status: 200 });
    expect((await h.fetchPage('https://b.example.org/')).status).toBe(404);
    h.isOnline = false;
    expect(h.online()).toBe(false);
    await expect(h.fetchPage('https://a.example.org/')).rejects.toThrow('offline');
    expect(h.fetched).toEqual(['https://a.example.org/', 'https://b.example.org/', 'https://a.example.org/']);
  });

  it('reads the current page, optionally narrowed, and the selection', async () => {
    const h = new FakeHost({ current: { html: '<title>P</title><main><p class="x">One</p></main><p>Two</p>', url: 'https://p.example.org/' }, selection: 'picked' });
    expect(await h.readPage()).toMatchObject({ title: 'P', url: 'https://p.example.org/', text: 'One\nTwo' });
    expect(await h.readPage('.x')).toMatchObject({ html: '<p class="x">One</p>', text: 'One' });
    expect(await h.readSelection()).toEqual({ text: 'picked' });
  });

  it('records notifications, inbox items, shows, downloads, clipboard and closed tabs', async () => {
    const h = new FakeHost({ tabs: [{ id: 1, title: 'a', url: 'https://a/', lastAccessed: 1 }, { id: 2, title: 'b', url: 'https://b/', lastAccessed: 2 }] });
    await h.notify({ title: 't', body: 'b' });
    expect(await h.inbox({ kind: 'info', recipeId: 'x', title: 't', body: 'b' })).toBe('inbox_1');
    expect(await h.inbox({ kind: 'approval', recipeId: 'x', title: 't2', body: 'b2' })).toBe('inbox_2');
    await h.show({ a: 1 });
    await h.download({ name: 'f.csv', mime: 'text/csv', data: 'a' });
    await h.copy('hello');
    await h.closeTabs([1]);
    expect(h.notifications).toEqual([{ title: 't', body: 'b' }]);
    expect(h.inboxItems.map((i) => [i.id, i.kind])).toEqual([['inbox_1', 'info'], ['inbox_2', 'approval']]);
    expect(h.shown).toEqual([{ a: 1 }]);
    expect(h.downloads).toHaveLength(1);
    expect(h.clipboard).toEqual(['hello']);
    expect(h.closed).toEqual([1]);
    expect((await h.listTabs('all')).map((t) => t.id)).toEqual([2]);
  });

  it('captures a placeholder image unless told otherwise', async () => {
    expect(await new FakeHost().captureTab()).toEqual(PLACEHOLDER_PNG);
    expect(await new FakeHost({ capture: null }).captureTab()).toBeNull();
  });
});
