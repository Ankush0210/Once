// Store pages in the side panel: home shelves (E2, E2E-19), search with URL filters (E3, E2E-19b), the listing page
// and Remix (E4, E2E-20), test-mode checkout (E5, E2E-21) and reviews (E10, E2E-23).
import { afterEach, describe, expect, it } from 'vitest';
import { ok } from '@once/spec';
import type { Draft } from '../src/shared/keys';
import { applyFilters, noModelShare, readSearch, writeSearch } from '../src/sidepanel/pages/store/search-filters';
import { badgeText, setupCostText, triggerText } from '../src/sidepanel/pages/store/listing-view';
import { remixId } from '../src/sidepanel/pages/store/remix';
import { featuredIds } from '../src/sidepanel/pages/store/Home';
import { fakeStore } from './shell-fixtures';
import { byText, click, flush, typeInto, type Mounted } from './studio-b-fixtures';
import { googleUser, h1, listing, loc, main, renderPage, seed, storeWorld, T0 } from './pages-store-fixtures';

let view: Mounted | undefined;
afterEach(() => { view?.unmount(); view = undefined; document.body.innerHTML = ''; });

const shelf = (id: string) => main().querySelector(`[data-shelf="${id}"]`);
const cardTitles = (root: ParentNode | null) => [...(root?.querySelectorAll('.once-listing__title a') ?? [])].map((a) => a.textContent);
const section = (id: string) => main().querySelector(`[data-section="${id}"]`);

describe('helpers', () => {
  it('round-trips search state through the URL and drops unknown values', () => {
    const s = readSearch(new URLSearchParams('q=price&kind=watch&price=free&perm=notify&site=shop&nomodel=1&trigger=bogus'));
    expect(s).toEqual({ q: 'price', kind: 'watch', price: 'free', perm: 'notify', site: 'shop', noModel: true });
    expect(writeSearch(s).toString()).toBe('q=price&kind=watch&price=free&perm=notify&site=shop&nomodel=1');
  });

  it('filters by price, trigger, permission, site and no-model share', () => {
    const { listings } = seed();
    const ids = (q: string) => applyFilters(listings, readSearch(new URLSearchParams(q))).map((l) => l.id);
    expect(ids('price=paid')).toEqual(['portal-statement']);
    expect(ids('price=free')).not.toContain('portal-statement');
    expect(ids('trigger=schedule')).toEqual(['price-stock-alert']);
    expect(ids('perm=notify')).toEqual(['price-stock-alert']);
    expect(ids('site=demo/portal')).toEqual(['portal-statement']);
    expect(ids('nomodel=1')).toEqual(['shop-reorder', 'price-stock-alert']);
    expect(noModelShare(listing('xyz'))).toBe(0);
  });

  it('describes triggers, setup cost and badges in plain words', () => {
    expect(triggerText({ type: 'schedule', every: { minutes: 60 } })).toBe('Every 60 minutes');
    expect(triggerText({ type: 'page_visit', urlPatterns: ['https://a.example/*'] })).toBe('When you open https://a.example/*');
    expect(setupCostText({ setupCost: { L2Calls: 1 } })).toMatch(/up to 1 cloud AI call,/);
    expect(setupCostText({})).toBe('Setup runs on this device.');
    expect(badgeText({ levelShare: { L0: 1, L1: 0, L2: 0 }, passRate: 0.9, measuredAt: T0, model: 'gemini-nano', n: 10 }))
      .toBe('Passed 90% of 10 tests with gemini-nano on Nov 1, 2026.');
  });

  it('picks a free remix id within the id limit', () => {
    expect(remixId('shop-reorder', () => false)).toBe('shop-reorder-remix');
    expect(remixId('shop-reorder', (c) => c === 'shop-reorder-remix')).toBe('shop-reorder-remix-2');
    expect(remixId('a'.repeat(64), () => false)).toHaveLength(64);
  });

  it('falls back to the default featured list when Remote Config fails', async () => {
    const store = fakeStore({ loadRemoteConfig: async () => { throw new Error('offline'); } });
    expect(await featuredIds(store)).toContain('shop-reorder');
  });
});

describe('store home (E2, E2E-19)', () => {
  it('shows the seeded shelves with links into listings', async () => {
    const w = storeWorld();
    view = await renderPage('/store', { store: w.store });
    expect(h1()).toBe('Store');
    expect(w.calls.find((c) => c.name === 'homeShelves')?.args[0]).toEqual(['shop-reorder', 'price-stock-alert']);
    expect(cardTitles(shelf('featured'))).toEqual(['Shop reorder', 'Price and stock alert']);
    expect(cardTitles(shelf('trending'))).toHaveLength(2);
    expect(cardTitles(shelf('new'))[0]).toBe('Portal statement');
    expect(cardTitles(shelf('nomodel'))).toEqual(['Shop reorder', 'Price and stock alert']);
    expect(shelf('featured')!.querySelector('a')!.getAttribute('href')).toBe('/store/l/shop-reorder');
    expect([...shelf('kinds')!.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/store/search?kind=watch', '/store/search?kind=transform', '/store/search?kind=act']);
    expect(shelf('categories')!.querySelector('a[href="/store/search?category=shopping"]')).not.toBeNull();
    // The Once app (once.html) is the main store; this page says it shows the same listings.
    expect(main().textContent).toContain('Classic view, same store.');
    expect(main().querySelector('a[href="once.html#/app/store"]')?.textContent).toBe('Open the store in Once');
  });

  it('shows a skeleton while loading, then an empty state for an empty store', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const store = fakeStore({
      loadRemoteConfig: async () => ({ values: { featured_recipes: [] }, source: 'defaults' }) as never,
      homeShelves: async () => { await gate; return ok({ featured: [], top: [], trending: [], newest: [] }); },
    });
    view = await renderPage('/store', { store });
    expect(main().querySelector('[role="status"]')?.textContent).toBe('Loading');
    release();
    await flush();
    expect(main().textContent).toContain('No automations yet');
  });

  it('offers a retry when the store fails, and explains when there is no store', async () => {
    view = await renderPage('/store', { store: fakeStore({ loadRemoteConfig: async () => ({ values: { featured_recipes: [] }, source: 'defaults' }) as never }) });
    expect(main().textContent).toContain('Something went wrong');
    expect(byText(main(), 'Try again')).toBeDefined();
    view.unmount();
    view = await renderPage('/store', { store: null, storeReason: 'Firebase is not configured.' });
    expect(main().textContent).toContain('Firebase is not configured.');
  });

  it('search box goes to the search page with the query', async () => {
    view = await renderPage('/store', { store: storeWorld().store });
    await typeInto(main().querySelector('#home-q'), 'price');
    await click(byText(main(), 'Search'));
    expect(loc()).toBe('/store/search?q=price');
    expect(h1()).toBe('Search');
  });
});

describe('search (E3, E2E-19b)', () => {
  const results = () => cardTitles(main().querySelector('#results'));

  it('"price" finds the price alert, and the free filter is in the URL', async () => {
    const w = storeWorld();
    view = await renderPage('/store/search?q=price', { store: w.store });
    expect(main().querySelector<HTMLInputElement>('#search-q')!.value).toBe('price');
    expect(results()).toContain('Price and stock alert');
    await typeInto(main().querySelector('#f-price'), 'paid');
    expect(loc()).toBe('/store/search?q=price&price=paid');
    expect(results()).toEqual([]);
    await typeInto(main().querySelector('#f-price'), 'free');
    expect(loc()).toBe('/store/search?q=price&price=free');
    expect(results()).toEqual(['Price and stock alert']);
    expect(main().querySelector('#result-count')!.textContent).toBe('1 result');
  });

  it('sends kind and category to the query, and applies the rest to the results', async () => {
    const w = storeWorld();
    view = await renderPage('/store/search?kind=act', { store: w.store });
    expect(w.calls.filter((c) => c.name === 'searchListings').at(-1)?.args).toEqual(['', { kind: 'act' }]);
    expect(results()).toEqual(['Shop reorder', 'Portal statement']);
    await typeInto(main().querySelector('#f-site'), 'demo/shop');
    await click(byText(main(), 'Search'));
    expect(loc()).toBe('/store/search?kind=act&site=demo%2Fshop');
    expect(results()).toEqual(['Shop reorder']);
    const box = main().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await click(box);
    expect(loc()).toContain('nomodel=1');
    expect(results()).toEqual(['Shop reorder']);
  });

  it('shows "No matches" when nothing fits', async () => {
    view = await renderPage('/store/search?q=zebra', { store: storeWorld().store });
    expect(main().textContent).toContain('No matches');
  });
});

describe('listing page (E4, E2E-20)', () => {
  it('renders every section for shop-reorder', async () => {
    const w = storeWorld();
    w.reviews.set('shop-reorder', [{ uid: 'r1', rating: 5, text: 'Saves me time.', createdAt: T0, updatedAt: T0, verifiedRuns: 3, reply: { text: 'Thanks!', at: T0 } }]);
    view = await renderPage('/store/l/shop-reorder', { store: w.store });
    expect(h1()).toBe('Shop reorder');
    const text = main().textContent!;
    expect(text).toContain('by Ada Creator');
    expect(text).toContain('42 installs');
    expect(main().querySelector('a[href="/profile/creator1"]')).not.toBeNull();
    for (const s of ['what', 'where', 'permissions', 'measured', 'versions', 'provenance', 'reviews']) expect(section(s), s).not.toBeNull();
    expect(section('what')!.querySelector('svg')).not.toBeNull();
    expect(section('what')!.textContent).toContain('Asks first');
    expect(section('where')!.textContent).toContain('When you run it');
    expect(section('where')!.textContent).toContain('http://localhost:5174/demo/shop/*');
    expect(section('permissions')!.querySelectorAll('li').length).toBeGreaterThan(0);
    expect(section('measured')!.textContent).toContain('up to 2 cloud AI calls');
    expect(section('measured')!.textContent).toContain('with gemini-nano on Nov 3, 2026');
    expect(section('measured')!.textContent).toContain('Stale badge');
    expect(section('versions')!.textContent).toContain('Latest: 1.0.0');
    expect(section('versions')!.textContent).toContain('Handles the new checkout button.');
    expect(section('versions')!.querySelector('ol[aria-label="Version history"]')).toBeNull();   // one version: no history list
    expect(section('provenance')!.textContent).toContain('ab12cd34ef56');
    expect(section('provenance')!.textContent).toContain('Nov 1, 2026');
    expect(section('provenance')!.querySelector('a[href="/store/l/shop-basic"]')!.textContent).toBe('shop-basic 1.2.0');
    expect(section('reviews')!.textContent).toContain('Saves me time.');
    expect(section('reviews')!.textContent).toContain('Creator reply: Thanks!');
    expect(main().querySelector('a[href="/install/shop-reorder"]')!.textContent).toBe('Install');
    expect(byText(main(), 'Remix in Studio')).toBeDefined();
    expect(byText(main(), 'Report')).toBeDefined();
  });

  it('lists the version history with changelogs, newest first', async () => {
    const w = storeWorld();
    const v1 = w.versions['shop-reorder']!;
    w.history['shop-reorder'] = [{ ...v1, version: '1.1.0', changelog: 'Reads the sale price too.', createdAt: Date.UTC(2026, 10, 20) }];
    view = await renderPage('/store/l/shop-reorder', { store: w.store });
    const items = [...section('versions')!.querySelectorAll('ol[aria-label="Version history"] li')].map((li) => li.textContent);
    expect(items).toEqual([expect.stringContaining('1.1.0'), expect.stringContaining('1.0.0')]);
    expect(items[0]).toContain('Reads the sale price too.');
    expect(items[1]).toContain('Handles the new checkout button.');
  });

  it('Remix creates a Studio draft with the parent and opens it', async () => {
    const w = storeWorld();
    view = await renderPage('/store/l/shop-reorder', { store: w.store });
    await click(byText(main(), 'Remix in Studio'));
    const drafts = (await chrome.storage.local.get('drafts')).drafts as Record<string, Draft & { parent?: unknown }>;
    const d = drafts['shop-reorder-remix']!;
    expect(d.parent).toEqual({ id: 'shop-reorder', version: '1.0.0' });
    expect(d.recipe.id).toBe('shop-reorder-remix');
    expect(d.recipe.steps).toEqual(w.versions['shop-reorder']!.recipe.steps);
    expect(loc()).toMatch(/^\/studio\/shop-reorder-remix/);
  });

  it('reports a listing through the report dialog', async () => {
    const w = storeWorld();
    view = await renderPage('/store/l/price-stock-alert', { store: w.store });
    await click(byText(main(), 'Report'));
    const dialog = document.querySelector('[role="dialog"]')!;
    await typeInto(dialog.querySelector('#report-reason'), 'spam');
    await typeInto(dialog.querySelector('#report-text'), 'Copies another listing.');
    await click(byText(dialog, 'Send report'));
    expect(w.reports).toMatchObject([{ recipeId: 'price-stock-alert', reason: 'spam', text: 'Copies another listing.' }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('shows "not available" for an unpublished listing', async () => {
    const w = storeWorld();
    w.listings.set('mail-to-ticket', { ...w.listings.get('mail-to-ticket')!, status: 'removed' });
    view = await renderPage('/store/l/mail-to-ticket', { store: w.store });
    expect(h1()).toBe('Listing');
    expect(main().textContent).toContain("This automation isn't available");
  });
});

describe('paid listing and test checkout (E5, E2E-21)', () => {
  it('blocks install before buying; checkout needs Google; buying makes it owned and installable', async () => {
    const w = storeWorld();
    view = await renderPage('/store/l/portal-statement', { store: w.store });
    expect(main().querySelector('a[href="/install/portal-statement"]')).toBeNull();
    expect(main().querySelector('a[href="/store/buy/portal-statement"]')!.textContent).toBe('Buy (test mode)');
    expect(section('what')!.textContent).toContain('Buy this automation to see its steps.');
    expect(byText(main(), 'Remix in Studio')).toBeUndefined();

    await click(main().querySelector('a[href="/store/buy/portal-statement"]'));
    expect(h1()).toBe('Checkout');
    expect(main().textContent).toContain('Test mode, no charge');
    const buy = () => byText(main(), /Buy in test mode/) as HTMLButtonElement;
    expect(buy().disabled).toBe(true);

    await typeInto(main().querySelector('#signin-email'), 'mia@example.com');
    await click(byText(main(), 'Sign in with Google'));
    expect(w.calls.find((c) => c.name === 'signInLocalGoogle')?.args[0]).toBe('mia@example.com');
    expect(buy().disabled).toBe(false);

    await click(buy());
    const confirm = document.querySelector('[role="alertdialog"]')!;
    expect(confirm.textContent).toContain('$3.00 test order');
    expect(document.activeElement?.textContent).toBe('Cancel');
    await click(byText(confirm, 'Buy, no charge'));
    expect(w.calls.find((c) => c.name === 'createTestOrder')?.args[0]).toEqual({ recipeId: 'portal-statement' });
    await flush();
    expect(loc()).toBe('/store/l/portal-statement');
    expect(main().textContent).toContain('Owned');
    expect(main().querySelector('a[href="/install/portal-statement"]')).not.toBeNull();
    expect(section('what')!.querySelector('svg')).not.toBeNull();
  });

  it('cancelling the confirm buys nothing; a server error is shown', async () => {
    const w = storeWorld({ user: googleUser() });
    view = await renderPage('/store/buy/portal-statement', { store: w.store });
    await click(byText(main(), /Buy in test mode/));
    await click(byText(document.querySelector('[role="alertdialog"]')!, 'Cancel'));
    expect(w.calls.some((c) => c.name === 'createTestOrder')).toBe(false);
    w.store.createTestOrder = async () => ({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many orders today.' } });
    await click(byText(main(), /Buy in test mode/));
    await click(byText(document.querySelector('[role="alertdialog"]')!, 'Buy, no charge'));
    expect(main().querySelector('[role="alert"]')!.textContent).toBe('Too many orders today.');
    expect(loc()).toBe('/store/buy/portal-statement');
  });

  it('a free listing needs no checkout', async () => {
    view = await renderPage('/store/buy/price-stock-alert', { store: storeWorld().store });
    expect(main().textContent).toContain('This automation is free.');
  });
});

describe('reviews (E10, E2E-23)', () => {
  it('is blocked before a verified run and allowed after one', async () => {
    const w = storeWorld({ user: googleUser() });
    view = await renderPage('/store/l/price-stock-alert', { store: w.store });
    expect(main().querySelector('[data-testid="review-blocked"]')!.textContent).toContain('after one verified run');
    expect(main().querySelector('#review-text')).toBeNull();
    view.unmount();

    w.runMarks.set('me_price-stock-alert', 1);
    view = await renderPage('/store/l/price-stock-alert', { store: w.store });
    expect(main().querySelector('[data-testid="review-blocked"]')).toBeNull();
    await click(byText(main(), 'Post review'));
    expect(main().querySelector('[role="alert"]')!.textContent).toBe('Choose 1 to 5 stars.');
    await click(main().querySelector('input[aria-label="4 stars"]'));
    await typeInto(main().querySelector('#review-text'), 'Caught a price drop.');
    await click(byText(main(), 'Post review'));
    expect(w.calls.find((c) => c.name === 'submitReview')?.args[0]).toEqual({ recipeId: 'price-stock-alert', rating: 4, text: 'Caught a price drop.' });
    expect(section('reviews')!.textContent).toContain('Caught a price drop.');
    expect(section('reviews')!.textContent).toContain('your review');
    expect(byText(main(), 'Update review')).toBeDefined();
    expect(main().querySelector<HTMLTextAreaElement>('#review-text')!.value).toBe('Caught a price drop.');
  });

  it('asks for Google sign-in after a run when the account is a guest', async () => {
    const w = storeWorld();
    w.runMarks.set('me_price-stock-alert', 2);
    view = await renderPage('/store/l/price-stock-alert', { store: w.store });
    expect(section('reviews')!.textContent).toContain('Sign in with Google to post a review.');
    expect(main().querySelector('#review-text')).toBeNull();
  });

  it('lets the creator reply', async () => {
    const w = storeWorld({ user: googleUser('creator1', 'Ada Creator') });
    w.reviews.set('price-stock-alert', [{ uid: 'r1', rating: 3, text: 'Slow.', createdAt: T0, updatedAt: T0, verifiedRuns: 1 }]);
    view = await renderPage('/store/l/price-stock-alert', { store: w.store });
    expect(section('reviews')!.textContent).toContain('This is your listing.');
    await typeInto(main().querySelector('#reply-r1'), 'Fixed in 1.1.');
    await click(byText(main(), 'Reply'));
    expect(w.calls.find((c) => c.name === 'replyReview')?.args[0]).toEqual({ recipeId: 'price-stock-alert', reviewerUid: 'r1', text: 'Fixed in 1.1.' });
    expect(section('reviews')!.textContent).toContain('Creator reply: Fixed in 1.1.');
  });
});

describe('accessibility', () => {
  // axe-core ships with @axe-core/playwright (a root dev dependency); color-contrast needs real layout.
  const axeIssues = async (): Promise<string[]> => {
    const { createRequire } = await import('node:module');
    const req = createRequire(createRequire(import.meta.url).resolve('@axe-core/playwright'));
    const axe = req('axe-core') as { run: (c: Element, o: object) => Promise<{ violations: { id: string; impact: string; nodes: { html: string }[] }[] }> };
    const r = await axe.run(document.body, { resultTypes: ['violations'], rules: { 'color-contrast': { enabled: false } } });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`);
  };

  it.each(['/store', '/store/search?q=price', '/store/l/shop-reorder', '/store/buy/portal-statement'])('%s has 0 serious axe issues', async (path) => {
    view = await renderPage(path, { store: storeWorld().store });
    expect(await axeIssues()).toEqual([]);
  });
});
