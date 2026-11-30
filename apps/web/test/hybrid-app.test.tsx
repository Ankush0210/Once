// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ok, type Recipe } from '@once/spec';
import type { Listing } from '@once/store-client';
import { mergeDemoPageState } from '../../demo-apps/server/pages';
import { App } from '../src/hybrid/App';
import type { AppDeps } from '../src/hybrid/app-deps';
import { SAMPLE_BILLS } from '../src/hybrid/samples';
import type { Install } from '../src/hybrid/storage';
import { fakeStore } from '../src/hybrid/store/fake';
import type { HybridStore } from '../src/hybrid/store/types';
import { demoWorld, memoryStorage, picksFor } from '../src/hybrid/testing';

let root: Root | undefined;
// Node's own global localStorage hides happy-dom's and throws, so give the page a working one.
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { act(() => root?.unmount()); root = undefined; vi.unstubAllGlobals(); });

async function settle(times = 4) {
  for (let i = 0; i < times; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

interface MountOpts { notifications?: AppDeps['notifications']; world?: ReturnType<typeof demoWorld>; simulated?: boolean; store?: HybridStore }

function mountApp(opts: MountOpts = {}) {
  const w = opts.world ?? demoWorld();
  let gate: Promise<void> | undefined;
  const deps: AppDeps = {
    ...w.deps,
    fetchPage: async (url) => { if (gate) await gate; return w.deps.fetchPage(url); },
    nano: { status: async () => ({ state: 'available' }), prepare: async () => {} },
    cloudStatus: async () => ({ ok: true }),
    ...(opts.notifications && { notifications: opts.notifications }),
    ...(opts.simulated && { simulated: true }),
    ...(opts.store && { store: opts.store }),
    demo: {
      get: async () => ({ ...w.state }),
      set: async (patch) => {
        const m = mergeDemoPageState(w.state, patch);
        if (!m.ok) throw new Error(m.error);
        Object.assign(w.state, m.state);
        return { ...w.state };
      },
    },
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<App deps={deps} />));
  /** Holds every page fetch until the returned function is called. */
  const hold = () => { let release!: () => void; gate = new Promise((r) => { release = r; }); return () => { gate = undefined; release(); }; };
  return { w, el, hold };
}

const shown = (e: Element) => !e.closest('[hidden]');
const panel = () => document.querySelector('.o-panel:not([hidden])')!;
const buttons = (scope: ParentNode = document) => [...scope.querySelectorAll('button')].filter(shown);
function button(name: string | RegExp, scope: ParentNode = document) {
  const b = buttons(scope).find((x) => (typeof name === 'string' ? x.textContent?.trim() === name || x.getAttribute('aria-label') === name : name.test(x.textContent ?? '')));
  if (!b) throw new Error(`no button ${String(name)}; have: ${buttons(scope).map((x) => x.textContent).join(' | ')}`);
  return b;
}
const click = async (name: string | RegExp, scope?: ParentNode) => { await act(async () => { button(name, scope).click(); }); await settle(); };
const inDialog = () => document.querySelector('[role=dialog],[role=alertdialog]')!;
function field(label: string) {
  const lab = [...document.querySelectorAll('label')].filter(shown).find((l) => l.textContent?.startsWith(label));
  if (!lab) throw new Error(`no field ${label}`);
  return document.getElementById(lab.htmlFor) as HTMLInputElement | HTMLTextAreaElement;
}
function type(label: string, value: string) {
  const input = field(label);
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const savedInstalls = () => JSON.parse(localStorage.getItem('once.installs.v1') ?? '[]') as Install[];

async function installPrice(w: ReturnType<typeof demoWorld>, target = '30') {
  w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'In stock') }]);
  await click('Install Price drop alert');
  type('Alert me below', target);
  await click('Install and set up');
  await click('Allow');
  await click('Done');
}

describe('Once page', () => {
  it('shows the store with the built-ins then the registered items, the status bar and five tabs', async () => {
    const { el } = mountApp();
    await settle();
    expect([...el.querySelectorAll('[role=tab]')].map((t) => t.textContent)).toEqual(['Store', 'My automations (0)', 'Activity', 'Create with cloud', 'Creator']);
    expect([...panel().querySelectorAll('.o-store-row__t')].map((h) => h.textContent)).toEqual([
      'Price drop alert', 'Results posted watcher', 'Bill to calendar reminder', 'Polite reply',
      'New posts watcher', 'Receipt to expense', 'Summarise this page', 'Reorder from Demo Shop', 'Fill a form on Demo Portal',
    ]);
    expect(el.textContent).toContain('Setup: Gemini in the cloud, once · Runs: no model most of the time, Gemini Nano when the page changes');
    expect(el.textContent).toContain('Ready');
    // Every panel has a heading under the h1, so cards (h3) never skip a level.
    expect(panel().querySelector('h2')!.textContent).toBe('Store');
    expect(panel().querySelector('.o-store-row__t')!.tagName).toBe('H3');
    // The site's levels row, with the same fee column.
    expect(panel().querySelector('.s-scale--compact')!.textContent).toContain('Model feesPer call');
    // The store's opening: a first step and this browser's own split (nothing yet), never a made-up number.
    expect(panel().querySelector('.o-storehead__live')!.textContent).toBe('On this device: no runs yet');
    await click('Start with a price drop alert →');
    expect(inDialog().textContent).toContain('Product page URL');
    expect(inDialog().textContent).toContain('A price, for example 25');
  });

  it('the setup form claims no currency before setup, and the demo-page hint shows only while the demo URL is there', async () => {
    mountApp();
    await settle();
    await click('Install Price drop alert');
    const target = field('Alert me below');
    expect(target.closest('.once-field')!.querySelector('.o-adorn--pre')).toBeNull(); // the page's currency is not known yet
    const urlHint = () => document.getElementById(field('Product page URL').getAttribute('aria-describedby')!)!.textContent;
    expect(urlHint()).toBe('Filled in with our demo shop page. Any product page works.');
    const demo = field('Product page URL').value;
    type('Product page URL', 'https://lotus-lane.example/p/copper-kettle');
    expect(urlHint()).toBe('Any product page. Other sites ask for your OK first.');
    expect(inDialog().textContent).not.toContain('demo shop page');
    type('Product page URL', demo);
    expect(urlHint()).toBe('Filled in with our demo shop page. Any product page works.');
  });

  it('installs the price alert: validation focus → consent → setup → notifications → My automations → Activity', async () => {
    let perm: NotificationPermission = 'default';
    const notifications = { permission: () => perm, request: vi.fn(async () => { perm = 'granted'; return perm; }), show: vi.fn() };
    const { w, el } = mountApp({ notifications });
    await settle();
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'In stock') }]);
    await click('Install Price drop alert');
    expect(inDialog().textContent).toContain('Product page URL');
    await click('Install and set up');
    expect(document.body.textContent).toContain('Alert me below is required.');
    expect(document.activeElement).toBe(field('Alert me below')); // the error is reached and read out
    expect(notifications.request).not.toHaveBeenCalled();
    type('Alert me below', '30');
    await click('Install and set up');
    expect(notifications.request).toHaveBeenCalledTimes(1); // asked from the install click
    expect(document.body.textContent).toContain('Send this list to Gemini in the cloud?');
    expect(document.activeElement?.textContent).toBe('Send this list to Gemini in the cloud?'); // focus moves to the consent
    const preview = document.querySelector('pre[aria-label="Text that will be sent"]')!.textContent!;
    expect(preview).toContain('$24.99');
    expect(w.cloud.calls).toHaveLength(0); // nothing sent before Allow
    await click('Allow');
    expect(w.cloud.calls).toHaveLength(1);
    expect(document.body.textContent).toContain('Found the price: $24.99');
    expect(document.body.textContent).toContain('Desktop notifications: on.');
    await click('Done');
    expect(el.querySelector('[role=tab][aria-selected=true]')!.textContent).toBe('My automations (1)');
    expect(document.activeElement?.getAttribute('data-install-heading')).toBeTruthy(); // focus lands on the new card
    expect(el.textContent).toContain('Next check in');
    expect(el.textContent).toContain('Demo schedule: runs while this tab is open.');

    await click('Run now');
    await settle();
    expect(el.textContent).toContain('$24.99, in stock: below 30.00');
    expect(document.querySelector('.o-toasts')!.textContent).toContain('Price dropped');
    expect(notifications.show).toHaveBeenCalledTimes(1);
    expect(notifications.show).toHaveBeenCalledWith('Price dropped: $24.99', expect.stringContaining('below your 30.00'), expect.stringContaining('/demo-pages/product'));
    await click('Run now');
    await settle();
    expect(notifications.show).toHaveBeenCalledTimes(1); // once per drop

    await click('Activity');
    // Four run counts by level that add up to the total; model calls on their own line.
    expect([...panel().querySelectorAll('.o-statline__n')].map((n) => n.textContent)).toEqual(['3 runs', '2 no model', '0 on device', '1 cloud']);
    expect(panel().querySelector('.o-callsline')!.textContent).toBe('Model calls: 0 on device · 1 to the cloud');
    const levels = [...panel().querySelectorAll('tbody td:nth-child(4)')].map((td) => td.textContent);
    expect(levels).toEqual(['No model', 'No model', 'Cloud']);
    const filter = field('Sent to the cloud') as HTMLInputElement;
    await act(async () => { filter.click(); });
    const rows = panel().querySelectorAll('tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('setup');
    expect(rows[0]!.querySelector('pre')!.textContent).toBe(preview); // what was shown is what was sent
  });

  it('a transform installs with no setup and runs pasted text on Nano; the result survives a tab switch', async () => {
    const { w, el } = mountApp();
    await settle();
    await click('Install Polite reply');
    await click('Install and set up');
    await click('Done');
    expect(panel().textContent).toContain('Tone: Friendly');
    w.device.setScript([{ json: { text: 'Hello! Could you please send the invoice today? Thank you.' } }]);
    await click('Run on Nano');
    expect(el.textContent).toContain('Could you please send the invoice today?');
    expect(button('Copy')).toBeTruthy();
    expect(w.cloud.calls).toHaveLength(0);
    await click('Store');
    await click(/^My automations/);
    expect(panel().textContent).toContain('Could you please send the invoice today?');
  });

  it('the bill reminder has settings with the cloud-help toggle', async () => {
    mountApp();
    await settle();
    await click('Install Bill to calendar reminder');
    await click('Install', inDialog());
    await click('Done');
    await click('Settings');
    const toggle = field('Allow cloud help') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await act(async () => { toggle.click(); });
    await click('Save settings');
    expect(savedInstalls()[0]!.allowCloud).toBe(true);
    expect(panel().textContent).toContain('Cloud help on');
  });

  it('a new results page address drops the old snapshot, so the next check takes a new first look', async () => {
    mountApp();
    await settle();
    await click('Install Results posted watcher');
    await click('Install and set up');
    await click('Done');
    expect(savedInstalls()[0]!.state.snapshot).toContain('have not been posted yet');
    await click('Settings');
    expect(button('Run setup again', panel())).toBeTruthy();
    type('Page URL', 'http://localhost:5173/demo-pages/results?term=spring');
    await click('Save settings');
    expect(panel().textContent).toContain('the next check takes a new first look');
    const [inst] = savedInstalls();
    expect(inst!.state.snapshot).toBeUndefined();
    expect(inst!.state.last).toBeUndefined();
    expect(inst!.configRev).toBe(1);
  });

  it('a watch that keeps failing shows one polite toast, not one per run', async () => {
    const { w } = mountApp();
    await settle();
    await installPrice(w, '10');
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    await click('Run now');
    await settle();
    await click('Run now');
    await settle();
    const toasts = document.querySelectorAll('.o-toasts .once-toast');
    expect(toasts).toHaveLength(1);
    expect(toasts[0]!.textContent).toContain('Could not find the price');
    expect(toasts[0]!.className).toContain('once-tone-warn');
    expect(document.querySelector('.o-toasts [role=alert]')).toBeNull();
    expect(document.querySelector('.o-toasts')!.getAttribute('aria-live')).toBe('polite');
  });

  it('an in-flight run does not bring back the rule for a page address changed meanwhile', async () => {
    const { w, hold } = mountApp();
    await settle();
    await installPrice(w);
    const release = hold();
    act(() => button('Run now').focus()); // a real click focuses the button; .click() alone does not
    await click('Run now');
    const runNow = button('Running…');
    expect(runNow.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(runNow); // focus stays on the button while it runs
    expect(panel().textContent).toContain('Running now');
    await click('Settings');
    type('Product page URL', 'http://localhost:5173/demo-pages/product?color=red');
    await click('Save settings');
    expect(panel().textContent).toContain('Setup has not finished');
    release();
    await settle();
    expect(panel().textContent).toContain('Setup has not finished');
    expect(savedInstalls()[0]!.state.binding).toBeUndefined();
  });

  it('cancelling setup closes the dialog, sends nothing and logs a cancelled entry', async () => {
    const { w, el } = mountApp();
    await settle();
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99') }]);
    await click('Install Price drop alert');
    type('Alert me below', '30');
    await click('Install and set up');
    await click('Cancel setup', inDialog());
    await settle();
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(w.cloud.calls.length + w.device.calls.length).toBe(0);
    expect(el.querySelector('[role=tab][aria-selected=true]')!.textContent).toBe('Store');
    await click('Activity');
    expect(panel().textContent).toContain('Setup cancelled');
    expect(savedInstalls()).toEqual([]);
  });

  it('clearing activity asks first', async () => {
    const { w } = mountApp();
    await settle();
    await installPrice(w);
    await click('Activity');
    await click('Clear activity');
    await click('Cancel', inDialog());
    expect(panel().querySelectorAll('tbody tr')).toHaveLength(1);
    await click('Clear activity');
    await click('Clear activity', inDialog());
    expect(panel().textContent).toContain('No activity yet');
  });

  it('removing an automation moves focus to the section heading', async () => {
    const { w } = mountApp();
    await settle();
    await installPrice(w);
    await click('Remove');
    await click('Remove', inDialog());
    await settle();
    expect(panel().textContent).toContain('Nothing installed yet');
    expect(document.activeElement?.id).toBe('o-h-mine');
  });

  it('installs, rules and activity survive a reload', async () => {
    const { w } = mountApp();
    await settle();
    await installPrice(w);
    await click('Run now');
    await settle();
    act(() => root!.unmount());
    root = undefined;

    const { el } = mountApp({ world: w });
    await settle();
    expect(el.querySelector('[role=tab][aria-selected=true]')!.textContent).toBe('My automations (1)');
    expect(panel().textContent).not.toContain('Setup has not finished');
    expect(savedInstalls()[0]!.state.binding?.sampleText).toBe('$24.99');
    await click('Run now');
    await settle();
    expect(panel().textContent).toContain('$24.99, in stock: below 30.00');
    await click('Activity');
    expect(el.textContent).toMatch(/3\s*runs/);
  });
});

const recipe = {
  specVersion: 1, id: 'bill-due-date', version: '1.0.0', kind: 'transform', category: 'money',
  title: 'Bill to reminder', description: 'Pull the biller, amount and due date out of a pasted bill.',
  trigger: { type: 'manual' }, permissions: ['cloud.ai'],
  inputs: [{ key: 'billText', label: 'Bill text', kind: 'longtext', required: true, scope: 'run' }],
  steps: [{
    id: 'facts', kind: 'ai.extract', instruction: 'Extract who the bill is from, the amount due and the due date.', input: '{{inputs.billText}}',
    output: { type: 'object', properties: { biller: { type: 'string' }, amount: { type: 'number' }, dueDate: { type: 'string', format: 'date' } }, required: ['biller', 'amount', 'dueDate'] },
    route: 'local_first', checks: [{ type: 'grounded', fields: ['amount', 'dueDate'] }],
  }],
} as unknown as Recipe;
const plan = {
  title: 'Bill to reminder', summary: 'Reads a pasted bill.', kind: 'transform', trigger: 'manual',
  inputs: [{ key: 'billText', label: 'Bill text', kind: 'longtext' }], targets: [],
  steps: [{ kind: 'ai.extract', does: 'Pull out the biller, amount and due date.' }], permissions: ['cloud.ai'], questions: [],
};

describe('honest labels', () => {
  afterEach(() => { location.hash = ''; });

  it('with scripted models (the dev fixture), a model run is tagged SIMULATED and has no time', async () => {
    const { w } = mountApp({ simulated: true });
    await settle();
    await click('Install Polite reply');
    await click('Install and set up');
    await click('Done');
    w.device.setScript([{ json: { text: 'Hello! Could you please send the invoice today? Thank you.' } }]);
    await click('Run on Nano');
    await click('Activity');
    const row = panel().querySelector('tbody tr')!;
    expect(row.querySelector('.o-td-level')!.textContent).toBe('On device (Nano) Simulated');
    expect(row.querySelector('.o-td-took')!.textContent).toBe('—');
    expect(panel().textContent).toContain('1 run with a model call is simulated');
    expect(JSON.parse(localStorage.getItem('once.ledger.v1')!)[0].simulated).toBe(true);
  });

  it('real runs are never tagged simulated', async () => {
    const { w } = mountApp();
    await settle();
    await installPrice(w);
    await click('Activity');
    expect(panel().querySelector('.o-simtag')).toBeNull();
    expect(panel().textContent).not.toContain('simulated');
  });

  it('#/app/create opens the Create tab', async () => {
    location.hash = '#/app/create';
    const { el } = mountApp();
    await settle();
    expect(el.querySelector('[role=tab][aria-selected=true]')!.textContent).toBe('Create with cloud');
  });

  it('the notifications notice waits for an alert that could only show in this tab', async () => {
    const perm: NotificationPermission = 'denied';
    const notifications = { permission: () => perm, request: vi.fn(async () => perm), show: vi.fn() };
    const { w } = mountApp({ notifications });
    await settle();
    await installPrice(w);
    expect(panel().textContent).not.toContain('Notifications blocked');
    await click('Run now');
    await settle();
    expect(notifications.show).not.toHaveBeenCalled();
    expect(panel().textContent).toContain('Notifications blocked');
    expect(document.querySelector('.o-toasts')!.textContent).toContain('Price dropped');
  });
});

describe('Create with cloud', () => {
  it('a build in progress survives a tab switch; save it, then try two inputs on Nano', async () => {
    const { w, el } = mountApp();
    await settle();
    w.cloud.setScript([{ json: plan, times: 1, latencyMs: 40 }, { json: { recipe: JSON.stringify(recipe) }, latencyMs: 40 }]);
    await click('Create with cloud');
    await click('Build with cloud');
    await click('Activity');
    await click('Create with cloud');
    const building = button('Building with cloud…');
    expect(building.disabled).toBe(true); // no second build while the first runs
    await wait(150);
    await settle();
    expect(panel().querySelector('h4')!.textContent).toBe('Bill to reminder');
    expect(w.cloud.calls).toHaveLength(2);

    await click('Save to My automations');
    expect(el.querySelector('[role=tab]:nth-child(2)')!.textContent).toBe('My automations (1)');
    expect(savedInstalls()[0]).toMatchObject({ catalogId: 'custom', title: 'Bill to reminder' });

    w.device.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    type('Inputs', `${SAMPLE_BILLS[0]!}\n---\n${SAMPLE_BILLS[0]!}`);
    await click('Run on Nano (2 inputs)');
    await settle();
    expect(panel().querySelectorAll('tbody tr')).toHaveLength(2);
    expect(panel().querySelector('.o-summary')!.textContent).toMatch(/2 runs · 2 passed.*0 cloud calls/);
    expect(w.cloud.calls).toHaveLength(2); // only the build went to the cloud

    // The build's ledger entry counts the real cloud calls and records what each carried.
    await click('Activity');
    const build = [...panel().querySelectorAll('tbody tr')].find((r) => r.textContent?.includes('Built "Bill to reminder"'))!;
    expect(build.textContent).toContain('2 cloud calls');
    // Plan and draft both carry the creator's description: shown once, and the header says it went in both calls.
    const sentTexts = w.cloud.calls.map((c) => c.prompt.userText);
    expect(sentTexts).toEqual([sentTexts[0], sentTexts[0]]);
    expect([...build.querySelectorAll('pre')].map((p) => p.textContent)).toEqual([sentTexts[0]]);
    expect(build.querySelector('.o-calls__head')!.textContent).toBe(`Same text · sent in 2 calls (plan, draft) · ${sentTexts[0]!.length} characters each`);
  });
});

describe('the store', () => {
  const fromStore = (listing?: Install['listing']) => ({
    id: 'inst-store', catalogId: 'custom', title: 'Bill to reminder', fields: {}, allowCloud: false, paused: false, createdAt: 1, recipe, state: {},
    ...(listing && { listing }),
  });
  const LISTING = { id: 'bill-due-date', version: '1.0.0', authorName: 'Demo Creator', price: { amount: 0, currency: 'USD' as const } };

  it('has a Creator tab; with no store connected each store part says so in one line', async () => {
    const { el } = mountApp();
    await settle();
    expect(el.textContent).toContain('Anyone builds one.');
    await click('Creator');
    expect(panel().textContent).toContain('Publish it.');
    expect(panel().textContent).toContain('The store is not connected here.');
  });

  it('Creator → View in store opens the listing in the Store; Get adds it to My automations, focused', async () => {
    const r = JSON.parse(readFileSync(join(__dirname, '../../../recipes/polite-reply/recipe.json'), 'utf8')) as Recipe;
    const H = 'a'.repeat(64);
    const listing = {
      id: r.id, ownerUid: 'u-me', authorName: 'Demo Creator One', title: r.title, description: r.description,
      kind: r.kind, category: r.category, tags: [], trigger: r.trigger, permissions: r.permissions, sites: [],
      price: { amount: 0, currency: 'USD' }, status: 'published', latestVersion: r.version, firstPublishedAt: 0, updatedAt: 0,
      firstHash: H, latestHash: H, structureHash: H,
      stats: { installs: 3, activeUsers7d: 0, runs7d: 0, success7d: 0, L0_7d: 0, L1_7d: 0, L2_7d: 0, reports: 0 },
      rating: { count: 0, sum: 0 }, rankScore: 0, trending7d: 0, searchTokens: [],
    } as Listing;
    const version = {
      version: r.version, recipe: r, contentHash: H, changelog: '', permissions: r.permissions, createdAt: 0,
      testReport: { contentHash: H, n: 10, pass: 10, passRate: 1, levels: { L0: 0, L1: 10, L2: 0 } },
    };
    const store = fakeStore({
      search: async () => ok([]),
      creatorSummary: async () => ok({
        listings: [{ id: listing.id, title: listing.title, status: listing.status, price: listing.price, rating: listing.rating, installs: 3, runs7d: 0, orders: 0, grossCents: 0 }],
        totals: { installs: 3, runs7d: 0, orders: 0, grossCents: 0 }, mode: 'test' as const,
      }),
      listing: async () => ok({ listing, version: ok(version), owned: false, mine: true }),
      recordInstall: async () => ok({ ok: true as const }),
    }, { uid: 'u-me', name: 'Me', google: true, sellerEligible: false });
    const { el } = mountApp({ store });
    await settle();
    await click('Creator');
    expect(panel().textContent).toContain('Test mode: no real money moves.');
    await click(`View ${r.title} in store`);
    expect(el.querySelector('[role=tab][aria-selected=true]')!.textContent).toBe('Store');
    expect(panel().textContent).toContain('by Demo Creator One');
    await click('Get');
    await settle();
    expect(el.querySelector('[role=tab][aria-selected=true]')!.textContent).toBe('My automations (1)');
    expect(savedInstalls()[0]).toMatchObject({ catalogId: 'custom', title: r.title, listing: { id: r.id, authorName: 'Demo Creator One' } });
    expect(document.querySelector('.o-toasts')!.textContent).toContain(`Added "${r.title}" by Demo Creator One to My automations.`);
    expect(document.activeElement?.getAttribute('data-install-heading')).toBe(savedInstalls()[0]!.id);
    // Back in the Store, the listing is closed and the shelf is there again.
    await click('Store');
    expect(panel().textContent).toContain('From creators');
  });

  it('a run of an automation from the store sends the store counts only, never the text or the result', async () => {
    localStorage.setItem('once.installs.v1', JSON.stringify([fromStore(LISTING)]));
    const reportRun = vi.fn<HybridStore['reportRun']>(async () => ok({ ok: true as const }));
    const { w } = mountApp({ store: fakeStore({ reportRun }) });
    await settle();
    await click(/^My automations/);
    w.device.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    type('Text to run on', SAMPLE_BILLS[0]!);
    await click('Run on Nano');
    await settle();
    expect(reportRun).toHaveBeenCalledTimes(1);
    expect(reportRun.mock.calls[0]![0]).toEqual({ recipeId: 'bill-due-date', version: '1.0.0', ok: true, levels: { L0: 0, L1: 1, L2: 0 }, ms: expect.any(Number) });
    expect(JSON.stringify(reportRun.mock.calls)).not.toContain('Northfield');
  });

  it('DEV fixture (scripted answers): a run of a store install sends no receipt, so the store never counts it', async () => {
    localStorage.setItem('once.installs.v1', JSON.stringify([fromStore(LISTING)]));
    const reportRun = vi.fn<HybridStore['reportRun']>(async () => ok({ ok: true as const }));
    const { w } = mountApp({ store: fakeStore({ reportRun }), simulated: true });
    await settle();
    await click(/^My automations/);
    w.device.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    type('Text to run on', SAMPLE_BILLS[0]!);
    await click('Run on Nano');
    await settle();
    expect(JSON.parse(localStorage.getItem('once.ledger.v1')!)[0]).toMatchObject({ simulated: true });
    expect(reportRun).not.toHaveBeenCalled();
  });

  it('a run of an automation made here reports nothing', async () => {
    localStorage.setItem('once.installs.v1', JSON.stringify([fromStore()]));
    const reportRun = vi.fn<HybridStore['reportRun']>(async () => ok({ ok: true as const }));
    const { w } = mountApp({ store: fakeStore({ reportRun }) });
    await settle();
    await click(/^My automations/);
    w.device.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    type('Text to run on', SAMPLE_BILLS[0]!);
    await click('Run on Nano');
    await settle();
    expect(reportRun).not.toHaveBeenCalled();
  });

  it('a report that fails never breaks the run', async () => {
    localStorage.setItem('once.installs.v1', JSON.stringify([fromStore(LISTING)]));
    const reportRun = vi.fn<HybridStore['reportRun']>(async () => { throw new Error('offline'); });
    const { w } = mountApp({ store: fakeStore({ reportRun }) });
    await settle();
    await click(/^My automations/);
    w.device.setScript([{ json: { biller: 'Northfield Water Services', amount: 48.2, dueDate: '2026-12-05' } }]);
    type('Text to run on', SAMPLE_BILLS[0]!);
    await click('Run on Nano');
    await settle();
    expect(reportRun).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('once.ledger.v1')!)).toHaveLength(1);
    expect(panel().textContent).not.toContain('offline');
  });
});
