import { describe, expect, it, vi } from 'vitest';
import type { ConfirmRequest } from '@once/runtime/context';
import { foregroundCheck } from '../src/studio/foreground';
import { webHost } from '../src/studio/web-host';
import { priceRecipe, shopRecipe } from './fixtures';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

function host(over: Partial<Parameters<typeof webHost>[0]> = {}) {
  const ui = { confirm: vi.fn(async () => false), show: vi.fn(), notify: vi.fn() };
  const saved: { name: string; mime: string; data: string }[] = [];
  const h = webHost({
    recipeId: 'price-stock-alert', ui, storage: memoryStorage(),
    page: () => ({ text: 'Price 12.50 In stock', html: '<p>Price 12.50 In stock</p>', title: 'Sample', url: 'about:sample' }),
    save: (f) => void saved.push(f),
    ...over,
  });
  return { h, ui, saved };
}

describe('webHost (Studio fallback host)', () => {
  it('reads the pasted sample page', async () => {
    const { h } = host();
    expect((await h.readPage()).text).toBe('Price 12.50 In stock');
    expect((await h.readSelection()).text).toBe('Price 12.50 In stock');
  });

  it('keeps recipe store values per recipe', async () => {
    const storage = memoryStorage();
    const a = host({ storage }).h;
    const b = host({ storage, recipeId: 'other-recipe' }).h;
    await a.store.set('last', { price: 12.5 });
    expect(await a.store.get('last')).toEqual({ price: 12.5 });
    expect(await b.store.get('last')).toBeUndefined();
  });

  it('asks the page for every confirm, and declines by default', async () => {
    const { h, ui } = host();
    const req: ConfirmRequest = { runId: 'r', recipeId: 'x', stepId: 's', kind: 'act.click', summary: 'Place order', risk: 'commit' };
    expect(await h.confirm(req)).toBe(false);
    expect(ui.confirm).toHaveBeenCalledWith(req);
  });

  it('shows, notifies and saves files in the page', async () => {
    const { h, ui, saved } = host();
    await h.show({ total: 3 });
    await h.notify({ title: 'Back in stock', body: 'Now 12.50' });
    await h.download({ name: 'a.csv', mime: 'text/csv', data: 'a,b' });
    expect(ui.show).toHaveBeenCalledWith({ total: 3 });
    expect(ui.notify).toHaveBeenCalledWith({ title: 'Back in stock', body: 'Now 12.50' });
    expect(saved).toEqual([{ name: 'a.csv', mime: 'text/csv', data: 'a,b' }]);
  });

  it('has no tabs and no screenshots without the extension', async () => {
    const { h } = host();
    expect(await h.listTabs('all')).toEqual([]);
    expect(await h.captureTab()).toBeNull();
    await expect(h.closeTabs([1])).rejects.toThrow(/extension/);
  });

  it('fetches pages with the given fetch', async () => {
    const fetchFn = vi.fn(async () => new Response('<title>T</title><p>Hello</p>', { status: 200 }));
    const { h } = host({ fetchFn });
    const page = await h.fetchPage('http://localhost:5174/demo-pages/product');
    expect(page.status).toBe(200);
    expect(page.title).toBe('T');
    expect(page.text).toContain('Hello');
  });
});

describe('foregroundCheck', () => {
  it('blocks act recipes: they need the extension to use other sites', () => {
    const c = foregroundCheck(shopRecipe);
    expect(c.ok).toBe(false);
    expect(c.blockers.join(' ')).toMatch(/extension/);
  });

  it('allows a watch recipe once, now, with a note about its schedule', () => {
    const c = foregroundCheck(priceRecipe);
    expect(c.ok).toBe(true);
    expect(c.notes.join(' ')).toMatch(/once, now/);
  });
});
