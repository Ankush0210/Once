import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ExternalRuntime } from '../src/extension';
import { createQuotaStore, DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import type { ForegroundRunner } from '../src/studio/foreground';
import { webRunner } from '../src/studio/runner';
import { ADMIN_USER, fakeApi, GOOGLE_USER } from './fake-api';
import { byRole, click, mount, seriousIssues, settle, text, type } from './helpers';

const headings = (el: Element, level = 'h2') => [...el.querySelectorAll(level)].map(text);

describe('layout', () => {
  it('has a skip link, a main landmark and store navigation', async () => {
    const { el } = await mount('/');
    expect(byRole('link', 'Skip to content').getAttribute('href')).toBe('#main');
    expect(el.querySelector('main#main')).not.toBeNull();
    for (const name of ['Store', 'Search', 'Studio']) expect(byRole('link', name, el.querySelector('nav')!)).toBeTruthy();
  });

  it('shows a not-found page for unknown routes', async () => {
    const { el } = await mount('/nope');
    expect(headings(el, 'h1')).toEqual(['Page not found']);
  });

  it('mounts the UI gallery at /ui in dev builds only', async () => {
    expect(headings((await mount('/ui')).el)).toContain('Buttons');
    expect(headings((await mount('/ui', { env: { extensionUrl: '/x', allowLocalhost: false, dev: false } })).el, 'h1')).toEqual(['Page not found']);
  });
});

describe('Home (E2E-19)', () => {
  it('renders seeded shelves', async () => {
    const { el } = await mount('/');
    const h2 = headings(el);
    for (const shelf of ['Featured', 'Trending this week', 'New', 'Runs with no model most days', 'Browse by kind', 'Categories']) expect(h2).toContain(shelf);
    const featured = el.querySelector('[aria-labelledby="shelf-featured"]')!;
    expect(text(featured)).toContain('Reorder my usual items');
    expect(byRole('link', 'Reorder my usual items').getAttribute('href')).toBe('/l/shop-reorder');
    expect(byRole('link', /^Watch/).getAttribute('href')).toBe('/search?kind=watch');
  });

  it('shows an empty state when the store has no listings', async () => {
    const api = fakeApi();
    api.listings.forEach((l) => (l.status = 'removed'));
    const { el } = await mount('/', { api });
    expect(text(el)).toContain('No recipes yet');
  });

  it('has 0 serious axe issues', async () => {
    await mount('/');
    expect(await seriousIssues()).toEqual([]);
  });
});

describe('Search (E2E-19b)', () => {
  it('finds the price alert for "price" and keeps the query in the URL state', async () => {
    const { el, api } = await mount('/search?q=price');
    expect(api.calls.find((c) => c.name === 'search')?.arg).toEqual({ text: 'price' });
    expect(text(el.querySelector('#results')!)).toContain('Price and stock alert');
    expect((byRole('textbox', 'Search recipes') as HTMLInputElement).value).toBe('price');
  });

  it('filters to free listings', async () => {
    const { el } = await mount('/search');
    expect(text(el.querySelector('#results')!)).toContain('Monthly statement saver');
    await type(byRole('combobox', 'Price'), 'free');
    const results = text(el.querySelector('#results')!);
    expect(results).not.toContain('Monthly statement saver');
    expect(results).toContain('Price and stock alert');
    expect(text(el.querySelector('#result-count')!)).toBe('2 results');
  });

  it('filters by the site it acts on and keeps it in the URL state', async () => {
    const { el } = await mount('/search?site=demo%2Fshop');
    expect((byRole('textbox', 'Site it acts on') as HTMLInputElement).value).toBe('demo/shop');
    expect(text(el.querySelector('#result-count')!)).toBe('1 result');
    expect(text(el.querySelector('#results')!)).toContain('Reorder my usual items');
    const site = byRole('textbox', 'Site it acts on') as HTMLInputElement;
    await type(site, 'example.org');
    await act(async () => { site.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await settle();
    expect(text(el.querySelector('#result-count')!)).toBe('0 results');
  });

  it('applies the no-model filter', async () => {
    const { el } = await mount('/search?nomodel=1');
    expect((byRole('checkbox', /no model most days/) as HTMLInputElement).checked).toBe(true);
    expect(text(el.querySelector('#results')!)).not.toContain('Price and stock alert');
  });
});

describe('Listing (E2E-20)', () => {
  it('renders every section for shop-reorder', async () => {
    const { el } = await mount('/l/shop-reorder');
    expect(headings(el, 'h1')).toEqual(['Reorder my usual items']);
    expect(headings(el)).toEqual(['What it does', 'Where and when it runs', 'Permissions', 'Setup and measured results', 'Versions', 'Provenance', 'Reviews']);
    expect(el.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toMatch(/Asks first/);
    const body = text(el);
    expect(body).toContain('Open and use these sites for you: http://localhost:5174/demo/shop/*');
    expect(body).toContain('When you run it');
    expect(body).toContain('Setup may use up to 1 cloud AI call');
    expect(body).toContain('Passed 92% of 12 tests with gemini-nano');
    expect(body).toContain('First release');
    // Version history, newest first, with changelogs.
    const history = [...el.querySelectorAll('ol[aria-label="Version history"] li')].map(text);
    expect(history).toEqual([expect.stringContaining('1.1.0'), expect.stringContaining('1.0.0')]);
    expect(history[0]).toContain('Handles the new checkout page');
    expect(body).toContain('bbbbbbbbbbbb');
    expect(byRole('link', /base-reorder/).getAttribute('href')).toBe('/l/base-reorder');
    expect(body).toContain('Saves me ten minutes a week.');
    expect(body).toContain('Thanks!');
    expect(byRole('link', 'Team Once').getAttribute('href')).toBe('/u/u-maker');
    expect(byRole('link', 'Install').getAttribute('href')).toBe('/install/shop-reorder');
    expect(byRole('link', 'Remix in Studio').getAttribute('href')).toBe('/studio?remix=shop-reorder');
    expect(byRole('button', 'Report')).toBeTruthy();
  });

  it('marks a stale badge', async () => {
    const { el } = await mount('/l/price-stock-alert');
    expect(text(el)).toContain('Stale');
  });

  it('locks a paid recipe until bought', async () => {
    const { el } = await mount('/l/portal-statement');
    expect(byRole('link', 'Buy (test mode)').getAttribute('href')).toBe('/checkout/portal-statement');
    expect(() => byRole('link', 'Install')).toThrow();
    expect(text(el)).toContain('Buy this recipe to see its steps');
  });

  it('sends a report from the dialog', async () => {
    const { api } = await mount('/l/shop-reorder');
    await click(byRole('button', 'Report'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await type(byRole('combobox', 'Reason'), 'broken');
    await type(byRole('textbox', 'Details'), 'Fails at checkout');
    await click(byRole('button', 'Send report'));
    expect(api.calls.find((c) => c.name === 'report')?.arg).toEqual({ recipeId: 'shop-reorder', reason: 'broken', text: 'Fails at checkout' });
    expect(text(document.body)).toContain('Thanks. We will review this listing.');
  });

  it('says when a listing is not available', async () => {
    const { el } = await mount('/l/missing-one');
    expect(text(el)).toContain("This recipe isn't available");
  });

  it('has 0 serious axe issues', async () => {
    await mount('/l/shop-reorder');
    expect(await seriousIssues()).toEqual([]);
  });
});

describe('Sign-in mode', () => {
  it('hybrid mode (real AI config, emulated data) asks for an email and shows the local banner', async () => {
    const api = fakeApi({ local: false, emulators: true });
    const { el } = await mount('/', { api });
    expect(text(el)).toContain('Local mode: data from the Firebase emulators');
    await click(byRole('button', 'Sign in'));
    expect(document.querySelector('[role="dialog"], [role="alertdialog"], dialog')?.textContent).toContain('Sign in (local)');
    await type(byRole('textbox', 'Email'), 'ada@example.com');
    await click(byRole('button', 'Sign in with local Google'));
    expect(api.calls.find((c) => c.name === 'signIn')?.arg).toEqual({ email: 'ada@example.com', name: undefined });
  });

  it('a real project without emulators uses the plain Google button and no banner', async () => {
    const api = fakeApi({ local: false, emulators: false });
    const { el } = await mount('/', { api });
    expect(text(el)).not.toContain('Local mode');
    await click(byRole('button', 'Sign in'));
    expect(api.calls.find((c) => c.name === 'signIn')?.arg).toEqual({ email: undefined, name: undefined });
    // The fake refuses without an email, so the error is shown next to the button.
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Enter an email');
  });
});

describe('Checkout (E2E-21)', () => {
  it('requires Google sign-in, labels test mode and confirms before buying', async () => {
    const api = fakeApi();
    const { el } = await mount('/checkout/portal-statement', { api });
    expect(text(el)).toContain('Test mode, no charge');
    expect(text(el)).toContain('Sign in with Google to buy');
    expect(byRole('button', 'Buy in test mode').hasAttribute('disabled')).toBe(true);

    await click(byRole('button', 'Sign in'));
    await type(byRole('textbox', 'Email'), 'buyer@example.com');
    await click(byRole('button', 'Sign in with local Google'));
    await click(byRole('button', 'Buy in test mode'));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(api.calls.some((c) => c.name === 'buy')).toBe(false);
    await click(byRole('button', 'Buy, no charge'));
    expect(api.calls.find((c) => c.name === 'buy')?.arg).toBe('portal-statement');
    // Back on the listing: owned, so install is allowed.
    expect(headings(document.body, 'h1')).toEqual(['Monthly statement saver']);
    expect(text(document.body)).toContain('Owned');
    expect(byRole('link', 'Install').getAttribute('href')).toBe('/install/portal-statement');
  });

  it('cancel does not buy', async () => {
    const api = fakeApi({ user: GOOGLE_USER });
    await mount('/checkout/portal-statement', { api });
    await click(byRole('button', 'Buy in test mode'));
    await click(byRole('button', 'Cancel'));
    expect(api.calls.some((c) => c.name === 'buy')).toBe(false);
  });

  it('says a free recipe needs no checkout', async () => {
    const { el } = await mount('/checkout/shop-reorder');
    expect(text(el)).toContain('This recipe is free');
  });
});

describe('Install deep link', () => {
  it('shows "Get the extension" when there is no extension', async () => {
    const { el } = await mount('/install/shop-reorder');
    expect(headings(el)).toContain('Get the extension');
    expect(byRole('link', 'Get the Once extension').getAttribute('href')).toBe('/get-extension');
  });

  it('opens the install flow in the extension on click', async () => {
    const sent: unknown[] = [];
    const extension: ExternalRuntime = { sendMessage: (_id, msg, cb) => { sent.push(msg); queueMicrotask(() => cb({ ok: true, version: '0.1.0' })); } };
    const { el } = await mount('/install/shop-reorder', { extension, env: { extensionId: 'ext1', extensionUrl: '/get-extension', allowLocalhost: true, dev: true } });
    expect(sent).toEqual([{ t: 'PING' }]);
    await click(byRole('button', 'Open in Once'));
    expect(sent).toEqual([{ t: 'PING' }, { t: 'OPEN_INSTALL', recipeId: 'shop-reorder' }]);
    expect(text(el)).toContain('Continue in the Once side panel');
  });

  it('asks to buy first for a paid recipe', async () => {
    const { el } = await mount('/install/portal-statement');
    expect(byRole('link', 'Buy it first (test mode)', el).getAttribute('href')).toBe('/checkout/portal-statement');
  });

  it('explains how to get the extension', async () => {
    const { el } = await mount('/get-extension');
    expect(headings(el, 'h1')).toEqual(['Get the Once extension']);
  });
});

describe('Profile', () => {
  it('shows the creator, trusted badge and listings', async () => {
    const { el } = await mount('/u/u-maker');
    expect(headings(el, 'h1')).toEqual(['Team Once']);
    expect(text(el)).toContain('Trusted creator');
    expect(text(el)).toContain('Reorder my usual items');
  });
});

describe('Admin (E2E-24)', () => {
  it('is for admins only', async () => {
    const { el } = await mount('/admin', { api: fakeApi({ user: GOOGLE_USER }) });
    expect(text(el)).toContain('Admins only');
  });

  it('unpublish removes a listing from search; restore brings it back', async () => {
    const api = fakeApi({ user: ADMIN_USER });
    const { el } = await mount('/admin', { api });
    expect(text(el)).toContain('Stopped working');
    await type(byRole('textbox', 'Listing id'), 'price-stock-alert');
    await click(byRole('button', 'Unpublish'));
    await click(byRole('button', 'Unpublish listing'));
    expect(api.calls.find((c) => c.name === 'admin')?.arg).toEqual({ action: 'unpublish', target: 'price-stock-alert' });
    expect((await api.search('price')).ok && (await api.search('price'))).toMatchObject({ value: [] });
    await click(byRole('button', 'Restore'));
    expect(((await api.search('price')) as { value: unknown[] }).value).toHaveLength(1);
  });

  it('resolves a report', async () => {
    const api = fakeApi({ user: ADMIN_USER });
    const { el } = await mount('/admin', { api });
    await click(byRole('button', 'Resolve'));
    expect(api.calls.find((c) => c.name === 'admin')?.arg).toEqual({ action: 'resolveReport', target: 'r1' });
    expect(text(el)).toContain('No open reports');
  });
});

describe('Studio fallback', () => {
  it('shows the fallback notice and validates the starter recipe', async () => {
    const { el } = await mount('/studio');
    expect(text(el)).toContain('Studio fallback');
    expect(text(el)).toContain('Valid recipe');
    expect(el.querySelector('svg[role="img"]')).not.toBeNull();
  });

  it('shows validator issues with paths', async () => {
    const { el } = await mount('/studio');
    await type(byRole('textbox', 'Recipe JSON'), '{"specVersion":1}');
    expect(text(el)).toMatch(/issue/);
    expect(byRole('button', 'Run in this page').hasAttribute('disabled')).toBe(true);
  });

  it('loads a remix from a listing and blocks act steps', async () => {
    const { el } = await mount('/studio?remix=shop-reorder');
    expect(text(el)).toContain('Remix of shop-reorder 1.0.0');
    expect((byRole('textbox', 'Recipe JSON') as HTMLTextAreaElement).value).toContain('"id": "shop-reorder-remix"');
    expect(text(el)).toContain('needs the Once extension');
    expect(byRole('button', 'Run in this page').hasAttribute('disabled')).toBe(true);
  });

  it('says why Run is off when there is no runner', async () => {
    const { el } = await mount('/studio');
    expect(byRole('button', 'Run in this page').hasAttribute('disabled')).toBe(true);
    expect(text(el)).toContain('This page has no runner');
  });

  it('runs the starter recipe with the real runtime runner (webRunner, as main.tsx wires it)', async () => {
    const runner = webRunner({
      device: new FakeAIClient('L1', { available: false, rules: [] }), cloud: new FakeAIClient('L2', { available: false, rules: [] }),
      policy: () => DEFAULT_POLICY, quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }), allowLocalhost: true,
    });
    const { el } = await mount('/studio', { runner });
    const run = byRole('button', 'Run in this page');
    expect(run.hasAttribute('disabled')).toBe(false);
    await click(run);
    await settle();
    expect(el.querySelector('[aria-label="Output"]')?.textContent).toBe('Title: Sample page');
    expect(text(el)).toContain('Run ok');
  });

  it('runs in the foreground with a runner and asks before a confirm step', async () => {
    const runner = vi.fn<ForegroundRunner>(async ({ host, recipe }) => {
      await host.show('Hello from the page');
      const ok = await host.confirm({ runId: 'r', recipeId: recipe.id, stepId: 'out', kind: 'code.copy', summary: 'Copy the text' });
      return { runId: 'r', status: ok ? 'ok' : 'stopped', outputs: {}, calls: { L1: 0, L2: 0 }, levels: {}, staleBindings: [], ms: 5 };
    });
    const { el } = await mount('/studio', { runner });
    await click(byRole('button', 'Run in this page'));
    expect(text(el)).toContain('Hello from the page');
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('Copy the text');
    await click(byRole('button', 'Allow'));
    await settle();
    expect(text(el)).toContain('Run ok');
  });
});
