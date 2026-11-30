// Dev builds install the act recipes the Once page hands off (OPEN_INSTALL) from the bundled copy when the store has
// none; release builds never do. Also: OPEN_INSTALL takes both recipe ids.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { err, ok, RecipeSchema } from '@once/spec';
import { storeError } from '@once/store-client';
import formJson from '../../../recipes/form-helper/recipe.json';
import shopJson from '../../../recipes/shop-reorder/recipe.json';
import { hasBundled, loadVersion } from '../src/sidepanel/pages/install/bundled';
import { handleExternal, storeOrigins } from '../src/sw/external';
import { chromeMock } from './chrome-mock';
import { h1, main, renderPage, version } from './pages-store-fixtures';
import { fakeStore } from './shell-fixtures';

vi.mock('../src/shared/env', async (orig) => ({ ...(await orig<typeof import('../src/shared/env')>()), ALLOW_LOCALHOST: true }));

const notFound = fakeStore({ getVersion: async (id: string) => err(storeError('NOT_FOUND', `listings/${id} not found`)) } as never);

afterEach(() => { vi.useRealTimers(); });

describe('bundled act recipes (dev builds)', () => {
  it('covers exactly the two hand-off recipes, and only in dev builds', () => {
    expect(hasBundled('shop-reorder', true)).toBe(true);
    expect(hasBundled('form-helper', true)).toBe(true);
    expect(hasBundled('price-stock-alert', true)).toBe(false);
    expect(hasBundled('shop-reorder', false)).toBe(false);
  });

  it('uses the bundled recipe without a store or when the store has none', async () => {
    for (const store of [null, notFound]) {
      const r = await loadVersion(store, 'form-helper', { allow: true });
      expect(r.ok && r.value.recipe).toEqual(RecipeSchema.parse(formJson));
      expect(r.ok && r.value.contentHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('prefers the store when it has the version', async () => {
    const v = version(RecipeSchema.parse(shopJson), { changelog: 'from the store' });
    const r = await loadVersion(fakeStore({ getVersion: async () => ok(v) } as never), 'shop-reorder', { allow: true });
    expect(r).toEqual({ ok: true, value: v });
  });

  it('does not wait long for a store that never answers', async () => {
    vi.useFakeTimers();
    const p = loadVersion(fakeStore({ getVersion: () => new Promise(() => {}) } as never), 'shop-reorder', { allow: true, timeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(150);
    expect((await p).ok).toBe(true);
  });

  it('leaves other recipes and release builds to the store', async () => {
    expect(await loadVersion(notFound, 'price-stock-alert', { allow: true })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await loadVersion(notFound, 'shop-reorder', { allow: false })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await loadVersion(null, 'shop-reorder', { allow: false })).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE' } });
  });

  it('the install screen opens on the bundled recipe when the store has none', async () => {
    const shop = await renderPage('/install/shop-reorder', { store: notFound });
    expect(h1()).toBe('Install Reorder my usual items');
    expect(main().querySelector('.once-perms')?.textContent).toContain('http://localhost:5174/demo/shop*');
    shop.unmount();
    const form = await renderPage('/install/form-helper', { store: null });
    expect(h1()).toBe('Install Form helper');
    form.unmount();
  });

  it('OPEN_INSTALL takes both hand-off recipe ids from the local Once page', async () => {
    const m = chromeMock() as unknown as { sidePanel: Record<string, unknown> };
    m.sidePanel.setOptions = vi.fn(async () => undefined);
    const sender = { origin: 'http://localhost:5173', tab: { windowId: 1 } as chrome.tabs.Tab };
    for (const recipeId of ['shop-reorder', 'form-helper']) {
      expect(await handleExternal({ t: 'OPEN_INSTALL', recipeId }, sender, storeOrigins('demo-once', true))).toEqual({ ok: true });
    }
  });
});
