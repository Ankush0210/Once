// @vitest-environment happy-dom
// Store tab "From creators": listings from the store, with only the numbers the store docs carry.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { err, ok } from '@once/spec';
import type { Listing } from '@once/store-client';
import { storeError } from '@once/store-client/errors';
import { CreatorsShelf } from '../src/hybrid/components/CreatorsShelf';
import { fakeStore } from '../src/hybrid/store/fake';
import type { HybridStore } from '../src/hybrid/store/types';
import type { Install } from '../src/hybrid/storage';
import { byRole, click, settle, text, type } from './helpers';

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; });

const H = 'a'.repeat(64);
const listing = (over: Partial<Listing> = {}): Listing => ({
  id: 'tidy-notes', ownerUid: 'u-1', authorName: 'Demo Creator One', title: 'Tidy notes', description: 'Turns a page into notes.',
  kind: 'transform', category: 'study', tags: [], trigger: { type: 'manual' }, permissions: ['page.read'], sites: [],
  price: { amount: 0, currency: 'USD' }, status: 'published', latestVersion: '1.0.0', firstPublishedAt: 0, updatedAt: 0,
  firstHash: H, latestHash: H, structureHash: H,
  badge: { levelShare: { L0: 0.25, L1: 0.75, L2: 0 }, passRate: 0.9, measuredAt: Date.UTC(2026, 10, 20), model: 'fake AI (local)', source: 'fake-ai-local', n: 10 },
  stats: { installs: 7, activeUsers7d: 0, runs7d: 0, success7d: 0, L0_7d: 0, L1_7d: 0, L2_7d: 0, reports: 0 },
  rating: { count: 2, sum: 9 }, rankScore: 0, trending7d: 0, searchTokens: [],
  ...over,
} as Listing);

type On = { onView?: (id: string) => void; onManage?: (i: Install) => void; visible?: boolean };
const shelf = (store: HybridStore | undefined, installs: Install[], on: On) =>
  <CreatorsShelf store={store} installs={installs} onView={on.onView ?? (() => {})} onManage={on.onManage} visible={on.visible ?? true} />;
async function mount(store: HybridStore | undefined, installs: Install[] = [], on: On = {}) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root!.render(shelf(store, installs, on)); });
  await settle();
  return el;
}

it('says plainly when no store is connected', async () => {
  const el = await mount(undefined);
  expect(text(el)).toContain('The store is not connected here.');
  expect(el.querySelector('input,select')).toBeNull();
});

it('lists creators\' listings with only the numbers the store gave', async () => {
  const search = vi.fn(async () => ok([listing(), listing({ id: 'deal-check', title: 'Deal check', kind: 'watch', price: { amount: 250, currency: 'USD' }, rating: { count: 0, sum: 0 }, stats: { ...listing().stats, installs: 0 }, badge: undefined })]));
  const onView = vi.fn();
  const el = await mount(fakeStore({ search }), [], { onView });
  expect(search).toHaveBeenCalledWith('', {});
  const t = text(el);
  expect(t).toContain('Made by people on Once. Publish yours from Create with cloud.');
  expect(t).toContain('by Demo Creator One');
  expect(t).toContain('Free');
  expect(t).toContain('$2.50');
  expect(t).toContain('No model 25% · On device 75% · Cloud 0%');
  expect(t).toContain('with fake AI (local)');
  expect(t).toContain('4.5 (2)');
  expect(t).toContain('No ratings yet');
  // The label says Installs; the value is just the number (never "Installs 1 installs").
  const installs = [...el.querySelectorAll('.o-kv')].filter((kv) => kv.querySelector('dt')?.textContent === 'Installs').map((kv) => kv.querySelector('dd')!.textContent);
  expect(installs).toEqual(['7', '0']);
  expect(t).not.toMatch(/\d installs/);
  expect(t).toContain('Not measured yet');
  await click(byRole('button', 'View Deal check'));
  expect(onView).toHaveBeenCalledWith('deal-check');
});

it('searches by text and category', async () => {
  const search = vi.fn(async () => ok([listing()]));
  const el = await mount(fakeStore({ search }));
  await type(byRole('combobox', 'Category', el), 'study');
  expect(search).toHaveBeenLastCalledWith('', { category: 'study' });
  await type(byRole('textbox', 'Search creators\' automations', el), 'notes');
  await click(byRole('button', 'Search', el));
  expect(search).toHaveBeenLastCalledWith('notes', { category: 'study' });
  await type(byRole('combobox', 'Category', el), '');
  expect(search).toHaveBeenLastCalledWith('notes', {});
});

it('shows empty and error states, with a retry', async () => {
  let fail = true;
  const search = vi.fn(async () => (fail ? err(storeError('UNAVAILABLE', 'down')) : ok([])));
  const el = await mount(fakeStore({ search }));
  expect(text(el)).toContain('Could not load the store');
  fail = false;
  await click(byRole('button', 'Try again', el));
  expect(text(el)).toContain('No automations from creators match yet.');
});

it('marks a listing already installed from the store and manages it', async () => {
  const inst = { id: 'inst-1', catalogId: 'custom', title: 'Tidy notes', fields: {}, allowCloud: false, paused: false, createdAt: 1, state: {},
    listing: { id: 'tidy-notes', version: '1.0.0', authorName: 'Demo Creator One', price: { amount: 0, currency: 'USD' } } } as Install;
  const onManage = vi.fn();
  const el = await mount(fakeStore({ search: async () => ok([listing()]) }), [inst], { onManage });
  await click(byRole('button', 'Installed · Manage Tidy notes', el));
  expect(onManage).toHaveBeenCalledWith(inst);
});

it('runs the same search again, quietly, each time it is shown again', async () => {
  let list = [listing()];
  const search = vi.fn(async () => ok(list));
  const store = fakeStore({ search });
  const el = await mount(store);
  await type(byRole('combobox', 'Category', el), 'study');
  expect(search).toHaveBeenCalledTimes(2);
  // Hidden (a listing open, or another tab) while a new listing is published and installs change.
  await act(async () => { root!.render(shelf(store, [], { visible: false })); });
  list = [listing({ stats: { ...listing().stats, installs: 8 } }), listing({ id: 'new-one', title: 'New one' })];
  expect(search).toHaveBeenCalledTimes(2);
  await act(async () => { root!.render(shelf(store, [], { visible: true })); });
  await settle();
  expect(search).toHaveBeenCalledTimes(3);
  expect(search).toHaveBeenLastCalledWith('', { category: 'study' });
  expect(byRole('button', 'View New one', el)).toBeTruthy();
  expect([...el.querySelectorAll('.o-kv')].find((kv) => kv.querySelector('dt')?.textContent === 'Installs')!.querySelector('dd')!.textContent).toBe('8');
});

it('a slower earlier search never overwrites a newer one', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const search = vi.fn(async (q: string) => {
    if (q === 'slow') { await gate; return ok([listing({ id: 'old', title: 'Old' })]); }
    return ok([listing({ id: 'fresh', title: 'Fresh' })]);
  });
  const el = await mount(fakeStore({ search }));
  await type(byRole('textbox', 'Search creators\' automations', el), 'slow');
  act(() => { byRole('button', 'Search', el).click(); });
  await type(byRole('textbox', 'Search creators\' automations', el), 'fresh');
  await click(byRole('button', 'Search', el));
  await act(async () => { release(); });
  await settle();
  expect(byRole('button', 'View Fresh', el)).toBeTruthy();
  expect(() => byRole('button', 'View Old', el)).toThrow();
});
