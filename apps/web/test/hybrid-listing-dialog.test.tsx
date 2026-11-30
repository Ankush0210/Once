// @vitest-environment happy-dom
// A store listing in the Once app: Get (free) or Buy · test mode (paid), then install here or hand off to the extension.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type Recipe } from '@once/spec';
import type { Listing, Version } from '@once/store-client';
import { storeError } from '@once/store-client/errors';
import { EXTENSION_NEEDED, ListingDialog } from '../src/hybrid/components/ListingDialog';
import { StoreTab, type StoreTabProps } from '../src/hybrid/components/StoreTab';
import { openInstallScreen } from '../src/hybrid/items/act/handoff';
import { fakeStore } from '../src/hybrid/store/fake';
import type { HybridStore, ListingView, StoreUser } from '../src/hybrid/store/types';
import { byRole, click, settle, text } from './helpers';

vi.mock('../src/hybrid/items/act/handoff', () => ({ openInstallScreen: vi.fn() }));

let root: Root | undefined;
beforeEach(() => { vi.mocked(openInstallScreen).mockReset(); });
afterEach(() => { act(() => root?.unmount()); root = undefined; });

const recipeOf = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../recipes', id, 'recipe.json'), 'utf8')) as Recipe;
const H = 'a'.repeat(64);
const listing = (r: Recipe, over: Partial<Listing> = {}): Listing => ({
  id: r.id, ownerUid: 'u-seller', authorName: 'Demo Creator One', title: r.title, description: r.description,
  kind: r.kind, category: r.category, tags: [], trigger: r.trigger, permissions: r.permissions, sites: [],
  price: { amount: 0, currency: 'USD' }, status: 'published', latestVersion: '1.0.0', firstPublishedAt: 0, updatedAt: 0,
  firstHash: H, latestHash: H, structureHash: H,
  badge: { levelShare: { L0: 0, L1: 1, L2: 0 }, passRate: 1, measuredAt: Date.UTC(2026, 10, 20), model: 'fake AI (local)', source: 'fake-ai-local', n: 10 },
  stats: { installs: 3, activeUsers7d: 0, runs7d: 0, success7d: 0, L0_7d: 0, L1_7d: 0, L2_7d: 0, reports: 0 },
  rating: { count: 0, sum: 0 }, rankScore: 0, trending7d: 0, searchTokens: [], ...over,
} as Listing);
const version = (r: Recipe): Version => ({
  version: '1.0.0', recipe: r, contentHash: H, changelog: '', permissions: r.permissions, createdAt: 0,
  testReport: { contentHash: H, n: 10, pass: 10, passRate: 1, levels: { L0: 0, L1: 10, L2: 0 } },
});
const view = (r: Recipe, o: Partial<ListingView> = {}, l: Partial<Listing> = {}): ListingView =>
  ({ listing: listing(r, l), version: ok(version(r)), owned: false, mine: false, ...o });
const google: StoreUser = { uid: 'u-buyer', name: 'Buyer', google: true, sellerEligible: false };

async function mount(store: HybridStore, id: string) {
  const onInstallListing = vi.fn();
  const onNote = vi.fn();
  const onClose = vi.fn();
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root!.render(<ListingDialog store={store} id={id} onClose={onClose} onInstallListing={onInstallListing} onNote={onNote} />); });
  await settle();
  return { el, onInstallListing, onNote, onClose };
}

it('gets a free listing and installs it on this page, then records the install', async () => {
  const r = recipeOf('polite-reply');
  const recordInstall = vi.fn(async () => ok({ ok: true as const }));
  const m = await mount(fakeStore({ listing: async () => ok(view(r)), recordInstall }), r.id);
  const t = text(m.el);
  expect(t).toContain('by Demo Creator One');
  expect(t).toContain('Runs on this page with Gemini Nano');
  expect(t).toContain('Code steps that save or copy are shown, not done, on this page.');
  expect(t).toContain('with fake AI (local)');
  expect(t).toContain('When you run it');
  await click(byRole('button', 'Get', m.el));
  expect(m.onInstallListing).toHaveBeenCalledWith(expect.objectContaining({
    catalogId: 'custom', title: r.title, recipe: r, fields: {}, allowCloud: false, paused: false, state: {},
    listing: { id: r.id, version: '1.0.0', authorName: 'Demo Creator One', price: { amount: 0, currency: 'USD' } },
  }));
  expect(recordInstall).toHaveBeenCalledWith(r.id, '1.0.0');
  expect(m.onNote).not.toHaveBeenCalled();
});

it('still installs when the store cannot count it, and says so', async () => {
  const r = recipeOf('polite-reply');
  const m = await mount(fakeStore({ listing: async () => ok(view(r)), recordInstall: async () => err(storeError('UNAVAILABLE', 'offline')) }), r.id);
  await click(byRole('button', 'Get', m.el));
  expect(m.onInstallListing).toHaveBeenCalledTimes(1);
  expect(m.onNote).toHaveBeenCalledWith(expect.stringMatching(/install count was not recorded/));
});

it('buys a paid listing in test mode, reloads it, then installs it', async () => {
  const r = recipeOf('polite-reply');
  let bought = false;
  const listingFn = vi.fn(async () => ok(bought
    ? view(r, { owned: true }, { price: { amount: 199, currency: 'USD' } })
    : view(r, { version: err(storeError('NOT_ENTITLED', 'buy first')) }, { price: { amount: 199, currency: 'USD' } })));
  const buy = vi.fn(async () => { bought = true; return ok({ orderId: 'o-1' } as never); });
  const m = await mount(fakeStore({ listing: listingFn, buy, recordInstall: async () => ok({ ok: true as const }) }, google), r.id);
  expect(text(m.el)).toContain('Test mode: no real money moves.');
  expect(() => byRole('button', 'Get', m.el)).toThrow();
  await click(byRole('button', 'Buy · test mode', m.el));
  expect(text(document.body)).toContain('A $1.99 test order is recorded. No money moves.');
  expect(buy).not.toHaveBeenCalled();
  await click(byRole('button', 'Record test order'));
  expect(buy).toHaveBeenCalledWith(r.id);
  expect(listingFn).toHaveBeenCalledTimes(2);
  await click(byRole('button', 'Install', m.el));
  expect(m.onInstallListing).toHaveBeenCalledWith(expect.objectContaining({ listing: expect.objectContaining({ price: { amount: 199, currency: 'USD' } }) }));
});

it('asks for a Google sign-in before buying', async () => {
  const r = recipeOf('polite-reply');
  const store = fakeStore({ listing: async () => ok(view(r, { version: err(storeError('NOT_ENTITLED', 'buy first')) }, { price: { amount: 500, currency: 'USD' } })) });
  const m = await mount(store, r.id);
  expect(text(m.el)).toContain('Buying needs a Google sign-in.');
  expect(() => byRole('button', 'Buy · test mode', m.el)).toThrow();
  await act(async () => { await store.signIn('buyer@example.com'); });
  await settle();
  expect(byRole('button', 'Buy · test mode', m.el)).toBeTruthy();
});

it('says a creator\'s own listing is theirs, and still installs it', async () => {
  const r = recipeOf('polite-reply');
  const m = await mount(fakeStore({ listing: async () => ok(view(r, { mine: true, owned: true }, { price: { amount: 300, currency: 'USD' } })), recordInstall: async () => ok({ ok: true as const }) }, google), r.id);
  expect(text(m.el)).toContain('This is yours');
  expect(() => byRole('button', 'Buy · test mode', m.el)).toThrow();
  await click(byRole('button', 'Install', m.el));
  expect(m.onInstallListing).toHaveBeenCalledTimes(1);
});

it('follows the account: signing out of your own paid listing offers Buy; signing in to one you own offers Install', async () => {
  const r = recipeOf('polite-reply');
  const paid = { price: { amount: 300, currency: 'USD' as const } };
  const store = fakeStore({}, { ...google, uid: 'u-seller' });
  const listingFn = vi.fn(async () => {
    const u = store.user();
    if (u?.uid === 'u-seller') return ok(view(r, { mine: true, owned: true }, paid));
    if (u?.uid === 'u-buyer@example.com') return ok(view(r, { owned: true }, paid));
    return ok(view(r, { version: err(storeError('NOT_ENTITLED', 'buy first')) }, paid));
  });
  store.listing = listingFn;
  store.recordInstall = async () => ok({ ok: true as const });
  const m = await mount(store, r.id);
  expect(text(m.el)).toContain('This is yours');
  expect(byRole('button', 'Install', m.el)).toBeTruthy();

  await act(async () => { await store.signOut(); });
  await settle();
  expect(listingFn).toHaveBeenCalledTimes(2);
  expect(text(m.el)).not.toContain('This is yours');
  expect(() => byRole('button', 'Install', m.el)).toThrow();
  expect(text(m.el)).toContain('Buying needs a Google sign-in.');

  // A buyer who already owns it signs in from inside the view: Install, not a second test order.
  await act(async () => { await store.signIn('buyer@example.com'); });
  await settle();
  expect(listingFn).toHaveBeenCalledTimes(3);
  expect(() => byRole('button', 'Buy · test mode', m.el)).toThrow();
  expect(byRole('button', 'Install', m.el)).toBeTruthy();
});

it('hands a watch to the Once extension, and says plainly when it cannot', async () => {
  const r = recipeOf('price-stock-alert');
  vi.mocked(openInstallScreen).mockResolvedValueOnce(err('The Once extension is not installed or is turned off in this Chrome. Build it with pnpm build:ext:dev, choose "Load unpacked"…'));
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const m = await mount(fakeStore({ listing: async () => ok(view(r)) }), r.id);
  expect(text(m.el)).toContain('Needs the Once extension: checks a page on a schedule in the background');
  await click(byRole('button', 'Get in the Once extension', m.el));
  expect(openInstallScreen).toHaveBeenCalledWith(r.id);
  // A store visitor gets the next step, never build steps; the dev detail goes to the console in dev builds only.
  expect(text(m.el)).toContain(EXTENSION_NEEDED);
  expect(text(m.el)).not.toMatch(/pnpm|Load unpacked|chrome:\/\//);
  expect(info).toHaveBeenCalledWith(expect.stringContaining('pnpm build:ext:dev'));
  info.mockRestore();
  expect(m.onInstallListing).not.toHaveBeenCalled();
  vi.mocked(openInstallScreen).mockResolvedValueOnce(ok(undefined));
  await click(byRole('button', 'Get in the Once extension', m.el));
  expect(text(m.el)).toContain('Opened the install screen in the Once extension.');
});

it('shows a load error with a retry, and goes back to the store', async () => {
  let fail = true;
  const r = recipeOf('polite-reply');
  const m = await mount(fakeStore({ listing: async () => (fail ? err(storeError('NOT_FOUND', 'gone')) : ok(view(r))) }), r.id);
  expect(text(m.el)).toContain('Could not open this listing: gone');
  fail = false;
  await click(byRole('button', 'Try again', m.el));
  expect(byRole('button', 'Get', m.el)).toBeTruthy();
  await click(byRole('button', /Back to the store/, m.el));
  expect(m.onClose).toHaveBeenCalled();
});

describe('the Store tab', () => {
  async function tab(props: Partial<StoreTabProps>) {
    const el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    const all: StoreTabProps = { installs: [], onInstall: () => {}, onManage: () => {}, ...props };
    await act(async () => { root!.render(<StoreTab {...all} />); });
    await settle();
    return el;
  }
  const r = recipeOf('polite-reply');
  const store = () => fakeStore({ search: async () => ok([listing(r)]), listing: async () => ok(view(r)), recordInstall: async () => ok({ ok: true as const }) });
  const hiddenLists = (el: HTMLElement) => el.querySelector<HTMLElement>('[aria-label="Automations"]')!.closest('[hidden]') !== null;

  it('shows creators first, then Made by Once, and says when no store is connected', async () => {
    const el = await tab({});
    expect(text(el)).toContain('The store is not connected here.');
    expect(text(el).indexOf('The store is not connected here.')).toBeLessThan(text(el).indexOf('Made by Once'));
    expect(el.querySelectorAll('[aria-label="Automations"] .o-creator-row__by')[0]!.textContent).toBe('Made by Once');
  });

  it('opens a listing in place and comes back to the same search, focused on its View button', async () => {
    const onListingClosed = vi.fn();
    const el = await tab({ store: store(), onListingClosed });
    await click(byRole('button', `View ${r.title}`, el));
    expect(hiddenLists(el)).toBe(true);
    expect(document.activeElement?.textContent).toBe(r.title);
    await click(byRole('button', /Back to the store/, el));
    expect(hiddenLists(el)).toBe(false);
    expect(onListingClosed).toHaveBeenCalled();
    expect(document.activeElement).toBe(byRole('button', `View ${r.title}`, el));
  });

  it('opens on the platform: browse creators or publish your own; the first built-in moved down to Made by Once', async () => {
    const onCreate = vi.fn();
    const el = await tab({ store: store(), onCreate });
    const head = el.querySelector('.o-storehead')!;
    expect(text(head)).toContain('Anyone can build an automation');
    expect(text(head)).toContain('Creators can set a fee (test mode');
    expect(text(head)).not.toMatch(/price drop/i);
    await click(byRole('button', /Browse creators' automations/, el));
    expect(document.activeElement?.textContent).toBe('From creators');
    await click(byRole('button', /Publish your own/, el));
    expect(onCreate).toHaveBeenCalled();
    const made = el.querySelector('.o-made__h')!;
    const start = byRole('button', /Start with a price drop alert/, el);
    expect(made.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('after "View in store" for a new listing, Back runs the search again and focus lands on the section', async () => {
    let list: Listing[] = [];
    const s = fakeStore({ search: async () => ok(list), listing: async () => ok(view(r)) });
    const all: StoreTabProps = { installs: [], onInstall: () => {}, onManage: () => {}, store: s };
    // As App does: closing the listing clears the id it was opened with.
    const onListingClosed = () => root!.render(<StoreTab {...all} openListingId={null} />);
    const el = await tab({ ...all, openListingId: r.id, onListingClosed });
    list = [listing(r)]; // published since the shelf last searched
    await click(byRole('button', /Back to the store/, el));
    expect(document.activeElement?.textContent).toBe('From creators');
    expect(byRole('button', `View ${r.title}`, el)).toBeTruthy();
  });

  it('opens the listing it is asked to, and an install leaves the listing', async () => {
    const onInstallListing = vi.fn();
    const onListingClosed = vi.fn();
    const el = await tab({ store: store(), openListingId: r.id, onInstallListing, onListingClosed });
    expect(hiddenLists(el)).toBe(true);
    await click(byRole('button', 'Get', el));
    expect(onInstallListing).toHaveBeenCalledTimes(1);
    expect(onListingClosed).toHaveBeenCalled();
  });
});
