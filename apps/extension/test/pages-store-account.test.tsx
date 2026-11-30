// Profile, settings and admin pages (card E11): creator profile with trusted badge; settings account sign-in,
// quota usage, export and clear; admin reports queue and unpublish → gone from search → restore (E2E-24).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQuotaStore, DEFAULT_POLICY, localDay } from '@once/ai';
import { memoryScreenBackend } from '../src/shared/idb';
import { clearData, exportData, quotaUsage } from '../src/sidepanel/pages/settings/data';
import { chromeMock } from './chrome-mock';
import { byText, click, dataRecipe, typeInto, type Mounted } from './studio-b-fixtures';
import { googleUser, h1, loc, main, renderPage, storeWorld, T0 } from './pages-store-fixtures';

let view: Mounted | undefined;
afterEach(() => { view?.unmount(); view = undefined; document.body.innerHTML = ''; vi.restoreAllMocks(); });

const results = () => [...main().querySelectorAll('#results .once-listing__title a')].map((a) => a.textContent);

describe('creator profile', () => {
  it('shows the creator, the trusted badge, installs and listings', async () => {
    view = await renderPage('/profile/creator1', { store: storeWorld().store });
    expect(h1()).toBe('Ada Creator');
    expect(main().textContent).toContain('Trusted creator');
    expect(main().textContent).toContain('4 automations · 42 installs · 4.5 average rating');
    expect(main().querySelectorAll('.once-listing')).toHaveLength(4);
  });

  it('says when the creator does not exist', async () => {
    view = await renderPage('/profile/nobody', { store: storeWorld().store });
    expect(h1()).toBe('Creator profile');
    expect(main().textContent).toContain("This creator isn't available");
  });
});

describe('settings', () => {
  it('signs a guest in with Google (local emulator account) and out again', async () => {
    const w = storeWorld();
    view = await renderPage('/settings', { store: w.store });
    expect(h1()).toBe('Settings');
    expect(main().textContent).toContain('Guest');
    expect(main().textContent).toContain('Local mode');
    await click(byText(main(), 'Sign in with Google'));
    expect(main().querySelector('[role="alert"]')!.textContent).toBe('Enter an email for the local test account.');
    await typeInto(main().querySelector('#signin-email'), 'mia@example.com');
    await typeInto(main().querySelector('#signin-name'), 'Mia');
    await click(byText(main(), 'Sign in with Google'));
    expect(w.calls.find((c) => c.name === 'signInLocalGoogle')?.args).toEqual(['mia@example.com', 'Mia']);
    expect(main().textContent).toContain('Google account');
    expect(main().textContent).toContain('Mia');
    await click(byText(main(), 'Sign out'));
    expect(w.calls.some((c) => c.name === 'signOut')).toBe(true);
    expect(main().textContent).toContain('Guest');
  });

  it('uses chrome.identity when connected to a real project', async () => {
    const w = storeWorld();
    const real = { ...w.store, local: false, fb: { emulators: false } as never, signInWithChromeIdentity: vi.fn(async () => ({ ok: true as const, value: googleUser() as never })) };
    view = await renderPage('/settings', { store: real });
    expect(main().querySelector('#signin-email')).toBeNull();
    await click(byText(main(), 'Sign in with Google'));
    expect(real.signInWithChromeIdentity).toHaveBeenCalledOnce();
    expect(main().textContent).toContain('Google account');
  });

  it('explains a missing store and still shows quota and data', async () => {
    view = await renderPage('/settings', { store: null, storeReason: 'No Firebase config.' });
    expect(main().textContent).toContain('No Firebase config.');
    expect(byText(main(), 'Export data (JSON)')).toBeDefined();
    expect(main().querySelectorAll('meter').length).toBeGreaterThanOrEqual(2);
  });

  it('shows quota used today, per install', async () => {
    const recipe = dataRecipe();
    await chrome.storage.local.set({
      installed: { 'price-check': { recipe, hash: 'h', version: '1.0.0', inputs: {}, installedAt: 1, enabled: true, unattended: false, driver: 'dom' } },
      quota: { day: localDay(Date.now()), run: 5, setup: { 'price-check': 1 }, heal: {}, build: 0 },
    });
    view = await renderPage('/settings', { store: null });
    const text = main().textContent!;
    expect(text).toContain(`Cloud AI in runs, today${DEFAULT_POLICY.quotas.userDailyCloud - 5} of ${DEFAULT_POLICY.quotas.userDailyCloud} left`);
    expect(text).toContain(`Setup for Price check${DEFAULT_POLICY.quotas.setupPerInstall - 1} of ${DEFAULT_POLICY.quotas.setupPerInstall} left`);
  });

  it('quotaUsage counts from the quota store', async () => {
    const limits = { ...DEFAULT_POLICY.quotas, userDailyCloud: 3 };
    const q = createQuotaStore({ limits: () => limits });
    await q.spend('run');
    const rows = await quotaUsage(q, limits, {});
    expect(rows.find((r) => r.id === 'run')).toEqual({ id: 'run', label: 'Cloud AI in runs, today', used: 1, limit: 3 });
  });

  it('exports all local data as JSON', async () => {
    await chrome.storage.local.set({ drafts: { d1: { recipe: dataRecipe(), testCases: [], updatedAt: 1 } }, ledger: [] });
    const { json, filename } = await exportData(() => T0);
    expect(filename).toBe('once-data-2026-11-01.json');
    const parsed = JSON.parse(json);
    expect(parsed.format).toBe('once-export');
    expect(parsed.data.drafts.d1.recipe.id).toBe('price-check');
  });

  it('export downloads a file from the page', async () => {
    const created = vi.fn(() => 'blob:x');
    URL.createObjectURL = created as never;
    URL.revokeObjectURL = vi.fn();
    const clicks: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicks.push(this.download); });
    const s = await renderPage('/settings', { store: null });
    view = s;
    await click(byText(main(), 'Export data (JSON)'));
    expect(created).toHaveBeenCalledOnce();
    expect(clicks[0]).toMatch(/^once-data-\d{4}-\d{2}-\d{2}\.json$/);
    expect(s.services.toasts.list().at(-1)?.text).toContain('Exported');
  });

  it('clear data asks first, then removes storage, recipe alarms and screenshots', async () => {
    await chrome.storage.local.set({ installed: { a: {} }, ledger: [{ x: 1 }] });
    const m = chromeMock() as unknown as { alarms: { getAll: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn> } };
    m.alarms.getAll.mockResolvedValue([{ name: 'recipe:a', scheduledTime: 1 }, { name: 'other', scheduledTime: 1 }]);
    view = await renderPage('/settings', { store: null });
    await click(byText(main(), 'Clear all data'));
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(document.activeElement?.textContent).toBe('Cancel');
    await click(byText(dialog, 'Cancel'));
    expect((await chrome.storage.local.get(null)).installed).toBeDefined();
    await click(byText(main(), 'Clear all data'));
    await click(byText(document.querySelector('[role="alertdialog"]')!, 'Clear everything'));
    expect(await chrome.storage.local.get(null)).toEqual({});
    expect(m.alarms.clear).toHaveBeenCalledWith('recipe:a');
    expect(m.alarms.clear).not.toHaveBeenCalledWith('other');
  });

  it('clearData empties the screenshot store', async () => {
    const screens = memoryScreenBackend();
    await screens.put({ id: 's1', mime: 'image/png', data: 'x', usedAt: 1 });
    await clearData(screens);
    expect(await screens.idsByUse()).toEqual([]);
  });
});

describe('admin (E2E-24)', () => {
  it('is for admins only', async () => {
    view = await renderPage('/admin', { store: storeWorld().store });
    expect(h1()).toBe('Admin');
    expect(main().textContent).toContain('for store admins only');
    expect(main().querySelector('#a-listing-id')).toBeNull();
  });

  it('unpublish removes the listing from search; restore brings it back', async () => {
    const w = storeWorld({ user: googleUser('admin1', 'Ana Admin') });
    w.admins.add('admin1');
    view = await renderPage('/store/search?q=price', { store: w.store });
    expect(results()).toEqual(['Price and stock alert']);
    view.unmount();

    view = await renderPage('/admin', { store: w.store });
    expect(main().textContent).toContain('No open reports');
    await typeInto(main().querySelector('#a-listing-id'), 'price-stock-alert');
    await click(byText(main(), 'Unpublish'));
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('price-stock-alert disappears from the store');
    await click(byText(dialog, 'Unpublish listing'));
    expect(w.calls.find((c) => c.name === 'adminAction')?.args[0]).toEqual({ action: 'unpublish', target: 'price-stock-alert' });
    view.unmount();

    view = await renderPage('/store/search?q=price', { store: w.store });
    expect(results()).toEqual([]);
    view.unmount();

    view = await renderPage('/admin', { store: w.store });
    await typeInto(main().querySelector('#a-listing-id'), 'price-stock-alert');
    await click(byText(main(), 'Restore'));
    expect(w.calls.filter((c) => c.name === 'adminAction').at(-1)?.args[0]).toEqual({ action: 'restore', target: 'price-stock-alert' });
    view.unmount();

    view = await renderPage('/store/search?q=price', { store: w.store });
    expect(results()).toEqual(['Price and stock alert']);
  });

  it('works the reports queue and bans with confirmation', async () => {
    const w = storeWorld({ user: googleUser('admin1') });
    w.admins.add('admin1');
    w.reports.push({ id: 'rep1', recipeId: 'mail-to-ticket', uid: 'u9', reason: 'spam', text: 'Spammy.', createdAt: T0, status: 'open' });
    const s = await renderPage('/admin', { store: w.store });
    view = s;
    expect(main().textContent).toContain('mail-to-ticket · Spam');
    await click(byText(main(), 'Resolve'));
    expect(w.reports[0]!.status).toBe('resolved');
    expect(main().textContent).toContain('No open reports');
    await typeInto(main().querySelector('#a-user-id'), 'u9');
    await click(byText(main(), 'Ban'));
    await click(byText(document.querySelector('[role="alertdialog"]')!, 'Ban user'));
    expect(w.calls.filter((c) => c.name === 'adminAction').at(-1)?.args[0]).toEqual({ action: 'ban', target: 'u9' });
    expect(s.services.toasts.list().at(-1)?.text).toBe('Banned: u9');
    expect(loc()).toBe('/admin');
  });
});
