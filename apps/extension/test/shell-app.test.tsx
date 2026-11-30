// Side panel shell: routes (LLD §11.7), nav and Inbox badge, Studio gate, the global confirm/consent dialog host
// (B9, wired to CONFIRM_REQ / CONSENT_REQ), toasts and the connection status line.
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { err, ok, onceError } from '@once/spec';
import { PLACEHOLDER_PNG } from '@once/runtime/testing/fake-host';
import { newReqId, request } from '../src/shared/messages';
import type { InboxItem } from '../src/shared/inbox';
import { NAV } from '../src/sidepanel/App';
import { listenForDialogRequests } from '../src/sidepanel/state/dialogs';
import { ROUTE_TTL_MS, routeToFollow } from '../src/sidepanel/state/panel-route';
import { chromeMock } from './chrome-mock';
import { fakeAppServices, renderApp } from './shell-fixtures';
import { byText, click, dataRecipe, fakeServices, flush, putDraft, type Mounted } from './studio-b-fixtures';

let view: Mounted | undefined;
const stops: (() => void)[] = [];
afterEach(() => { view?.unmount(); view = undefined; stops.splice(0).forEach((s) => s()); document.body.innerHTML = ''; });

const h1 = () => document.querySelector('main h1')?.textContent;
const navLinks = () => [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Main"] a')];
const inboxItem = (id: string, status: InboxItem['status']): InboxItem => ({ id, kind: 'approval', recipeId: 'shop-reorder', title: 'Approve order', at: 1, status });

describe('routes and nav', () => {
  it('shows the main nav in order and sends / to the store', async () => {
    view = await renderApp('/');
    expect(navLinks().map((a) => a.textContent)).toEqual(NAV.map((n) => n.label));
    expect(navLinks().map((a) => a.getAttribute('href'))).toEqual(['/store', '/library', '/activity', '/inbox', '/studio', '/dashboard', '/settings']);
    expect(h1()).toBe('Store');
    expect(navLinks()[0]!.getAttribute('aria-current')).toBe('page');
  });

  it.each([
    ['/store', 'Store'], ['/store/search?q=price', 'Search'], ['/store/l/shop-reorder', 'Listing'], ['/store/buy/shop-reorder', 'Checkout'],
    ['/install/shop-reorder', 'Install'], ['/library', 'Library'], ['/library/shop-reorder', 'Installed automation'],
    ['/activity', 'Activity'], ['/inbox', 'Inbox'], ['/studio', 'Studio'], ['/profile/u1', 'Creator profile'],
    ['/settings', 'Settings'], ['/admin', 'Admin'], ['/eval', 'Eval'], ['/nowhere', 'Page not found'],
  ])('%s renders %s', async (path, heading) => {
    view = await renderApp(path);
    expect(h1()).toBe(heading);
  });

  it('passes route params to pages', async () => {
    view = await renderApp('/store/l/shop-reorder');
    expect(document.querySelector('main')!.textContent).toContain('shop-reorder');
  });

  it('hides the eval page in release builds', async () => {
    view = await renderApp('/eval', fakeAppServices({ devPages: false }));
    expect(h1()).toBe('Page not found');
  });

  it('moves focus to the page after navigating', async () => {
    view = await renderApp('/store');
    await click(navLinks().find((a) => a.textContent === 'Library'));
    expect(h1()).toBe('Library');
    expect(document.activeElement).toBe(document.querySelector('main'));
  });
});

describe('one-time panel route (web store OPEN_INSTALL)', () => {
  it('follows a fresh route once, on start and while open, then removes it', async () => {
    await chromeMock().storage.session.set({ panelRoute: { path: '/install/shop-reorder', at: Date.now() } });
    view = await renderApp('/store');
    expect(h1()).toBe('Install');
    expect(chromeMock().storage.session.data.panelRoute).toBeUndefined();

    await click(navLinks().find((a) => a.textContent === 'Library'));
    expect(h1()).toBe('Library');
    await act(async () => {
      chromeMock().storage.onChanged.fire({ panelRoute: { newValue: { path: '/install/page-watcher', at: Date.now() } } }, 'session');
    });
    await flush(5);
    expect(h1()).toBe('Install');
  });

  it('ignores stale routes and pages other than install', async () => {
    expect(routeToFollow({ path: '/install/x', at: 1 }, 1 + ROUTE_TTL_MS + 1)).toBeUndefined();
    expect(routeToFollow({ path: '/settings', at: 1 }, 1)).toBeUndefined();
    expect(routeToFollow({ path: '/install/../admin', at: 1 }, 1)).toBeUndefined();
    expect(routeToFollow({ path: '/install/shop-reorder', at: 1 }, 2)).toBe('/install/shop-reorder');
    await chromeMock().storage.session.set({ panelRoute: { path: '/install/shop-reorder', at: Date.now() - ROUTE_TTL_MS - 5 } });
    view = await renderApp('/library');
    expect(h1()).toBe('Library');
  });
});

describe('Inbox badge', () => {
  it('counts open items and follows storage changes', async () => {
    await chrome.storage.local.set({ inbox: [inboxItem('a', 'open'), inboxItem('b', 'done'), inboxItem('c', 'open')] });
    view = await renderApp('/store');
    const badge = () => document.querySelector('[data-testid="inbox-badge"]');
    expect(badge()?.textContent).toBe('2 open');
    expect(navLinks()[3]!.textContent).toBe('Inbox2 open');
    await act(async () => {
      chromeMock().storage.onChanged.fire({ inbox: { newValue: [inboxItem('a', 'open'), inboxItem('b', 'open'), inboxItem('c', 'open')] } }, 'local');
    });
    expect(badge()?.textContent).toBe('3 open');
    await act(async () => { chromeMock().storage.onChanged.fire({ inbox: { newValue: [inboxItem('a', 'dismissed')] } }, 'local'); });
    expect(badge()).toBeNull();
  });
});

describe('Studio routes', () => {
  it('explains why the Studio is unavailable when it has no services', async () => {
    view = await renderApp('/studio/d1/tests', fakeAppServices({ studio: null, studioReason: 'Studio could not start: bad script' }));
    expect(document.querySelector('main')!.textContent).toContain('Studio could not start: bad script');
    view.unmount();
    view = await renderApp('/dashboard', fakeAppServices({ studio: null }));
    expect(document.querySelector('main')!.textContent).toContain('Studio is unavailable');
  });

  it('opens a draft on the Build tab and routes the studio-b tabs to their pages', async () => {
    await putDraft('d1', { recipe: dataRecipe() });
    const services = fakeAppServices({ studio: fakeServices() });
    view = await renderApp('/studio/d1', services);
    const tabs = [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Studio"] a')];
    expect(tabs.map((a) => a.textContent)).toEqual(['Build', 'Edit', 'JSON', 'Tests', 'Debug', 'Publish']);
    expect(tabs.map((a) => a.getAttribute('href'))).toEqual(['/studio/d1/build', '/studio/d1/edit', '/studio/d1/json', '/studio/d1/tests', '/studio/d1/debug', '/studio/d1/publish']);
    expect(h1()).toBe('Build');
    expect(tabs[0]!.getAttribute('aria-current')).toBe('page');
    await click(tabs[3]);
    await flush(10);
    expect(document.querySelector('#tests-title')?.textContent).toBe('Tests');
    expect(byText(document.body, 'Run all')).toBeTruthy();
  });

  it('renders the creator dashboard inside the Studio services', async () => {
    view = await renderApp('/dashboard', fakeAppServices({ studio: fakeServices() }));
    await flush(10);
    expect(document.querySelector('#dash-title')?.textContent).toBe('Creator dashboard');
  });
});

describe('dialog host (B9)', () => {
  it('shows a CONFIRM_REQ with its summary, preview and screenshot, and replies with the answer', async () => {
    const services = fakeAppServices({ screens: { get: async (id) => (id === 's1' ? PLACEHOLDER_PNG : undefined) } });
    stops.push(listenForDialogRequests(services.dialogs));
    view = await renderApp('/library', services);
    const reqId = newReqId();
    const res = request('offscreen', 'panel', { t: 'CONFIRM_REQ', reqId, stepId: 'order', summary: 'Click Place order', preview: 'Total 24.99', screenshotId: 's1' }, 5_000);
    await flush();
    const dlg = document.querySelector('[role="alertdialog"]')!;
    expect(dlg.textContent).toContain('Confirm this step');
    expect(dlg.textContent).toContain('Click Place order');
    expect(dlg.querySelector('pre')?.textContent).toBe('Total 24.99');
    expect(dlg.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    expect(document.activeElement?.textContent).toBe('Cancel');                // the safe choice is focused first
    await click(byText(dlg, 'Yes, do it'));
    expect(await res).toEqual({ ok: true, value: { t: 'CONFIRM_RES', reqId, ok: true } });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('names the recipe for in-panel confirms; Cancel declines', async () => {
    const services = fakeAppServices({ recipeTitle: async (id) => (id === 'mail-tidy' ? 'Mail tidy' : undefined) });
    view = await renderApp('/library', services);
    let answer: boolean | undefined;
    await act(async () => { void services.dialogs.confirm({ recipeId: 'mail-tidy', stepId: 'del', summary: 'Delete the message' }).then((a) => { answer = a; }); });
    await flush();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('Mail tidy');
    await click(byText(document.body, 'Cancel'));
    expect(answer).toBe(false);
  });

  it('shows a CONSENT_REQ with the exact preview, reason and quota; remember + Send replies always', async () => {
    const asked: unknown[] = [];
    const services = fakeAppServices({ quotaFor: async (a) => { asked.push(a); return { used: 3, limit: 20 }; }, recipeTitle: async () => 'Polite reply' });
    stops.push(listenForDialogRequests(services.dialogs));
    view = await renderApp('/activity', services);
    const reqId = newReqId();
    const preview = 'Hi Sam,\n  thanks for the "update" <b>.</b>';
    const res = request('offscreen', 'panel', { t: 'CONSENT_REQ', reqId, recipeId: 'polite-reply', purpose: 'run', preview, reason: 'On-device AI is unavailable on this computer' }, 5_000);
    await flush();
    const dlg = document.querySelector('[role="dialog"]')!;
    expect(dlg.textContent).toContain('Send to cloud AI?');
    expect(dlg.textContent).toContain('Polite reply wants to use cloud AI');
    expect(dlg.querySelector('pre')?.textContent).toBe(preview);
    expect(dlg.textContent).toContain('On-device AI is unavailable on this computer');
    expect(dlg.querySelector('meter, [role="meter"], progress')).toBeTruthy();
    expect(asked).toEqual([{ recipeId: 'polite-reply', purpose: 'run', preview, reason: 'On-device AI is unavailable on this computer' }]);
    await click(dlg.querySelector('input[type="checkbox"]'));
    await click(byText(dlg, 'Send'));
    expect(await res).toEqual({ ok: true, value: { t: 'CONSENT_RES', reqId, ok: true, remember: 'always' } });
  });

  it("Don't send declines consent", async () => {
    const services = fakeAppServices();
    stops.push(listenForDialogRequests(services.dialogs));
    view = await renderApp('/activity', services);
    const reqId = newReqId();
    const res = request('offscreen', 'panel', { t: 'CONSENT_REQ', reqId, recipeId: 'polite-reply', purpose: 'heal', preview: 'x', reason: 'y' }, 5_000);
    await flush();
    await click(byText(document.body, "Don't send"));
    expect(await res).toEqual({ ok: true, value: { t: 'CONSENT_RES', reqId, ok: false } });
  });

  it('asks build consent for Studio builder calls with the exact preview', async () => {
    const services = fakeAppServices();
    view = await renderApp('/studio', services);
    let answer: boolean | undefined;
    await act(async () => {
      void services.dialogs.buildConsent({ call: 'plan', preview: 'Tell me when the kettle is under 20', reason: 'Plan your recipe' }).then((a) => { answer = a; });
    });
    const dlg = document.querySelector('[role="alertdialog"]')!;
    expect(dlg.textContent).toContain('Studio wants to use cloud AI to plan your automation');
    expect(dlg.querySelector('pre')?.textContent).toBe('Tell me when the kettle is under 20');
    expect(document.activeElement?.textContent).toBe("Don't send");
    await click(byText(dlg, 'Send'));
    expect(answer).toBe(true);
  });
});

describe('toasts and connection', () => {
  it('shows toasts and dismisses them; errors are alerts', async () => {
    const services = fakeAppServices();
    view = await renderApp('/store', services);
    await act(async () => { services.toasts.show('Saved'); services.toasts.show('Could not reach the store', { tone: 'danger' }); });
    expect(document.querySelector('.sp-toasts [role="status"]')?.textContent).toContain('Saved');
    expect(document.querySelector('.sp-toasts [role="alert"]')?.textContent).toContain('Could not reach the store');
    await click(document.querySelector('.sp-toasts [role="status"] button'));
    expect(document.querySelector('.sp-toasts [role="status"]')).toBeNull();
    expect(services.toasts.list()).toHaveLength(1);
  });

  it('reports whether the service worker and offscreen runner answer', async () => {
    view = await renderApp('/store', fakeAppServices({ ping: async () => ok({ from: 'sw', at: 1, via: { from: 'offscreen', at: 2 } }) }));
    expect(document.querySelector('[data-testid="connection"]')?.textContent).toBe('Connected to the service worker and the offscreen runner.');
    view.unmount();
    view = await renderApp('/store', fakeAppServices({ ping: async () => err(onceError('TIMEOUT', 'PING to sw: no reply')) }));
    expect(document.querySelector('[data-testid="connection"]')?.textContent).toBe('Not connected: PING to sw: no reply');
  });
});
