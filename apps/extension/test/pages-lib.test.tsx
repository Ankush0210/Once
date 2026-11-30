// Install (E6: E2E-08, E2E-09, E2E-32), Library (E7: E2E-22), Activity (E8: E2E-04) and Inbox (E9: E2E-11) pages,
// rendered on the side panel routes with fake services, a fake store and chrome.storage that reports its changes.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, RecipeSchema, type Binding, type Recipe, type Result } from '@once/spec';
import priceJson from '../../../recipes/price-stock-alert/recipe.json';
import shopJson from '../../../recipes/shop-reorder/recipe.json';
import politeJson from '../../../recipes/polite-reply/recipe.json';
import type { InboxItem } from '../src/shared/inbox';
import type { InstalledRecipe } from '../src/shared/keys';
import type { LedgerEntry, RunResultMsg } from '../src/shared/messages';
import { appendLedger } from '../src/shared/storage';
import { RUN_RESULT_EVENT } from '../src/sidepanel/pages/activity/run-watch';
import { checkUpdates, updateBlockers } from '../src/sidepanel/pages/library/updates';
import type { BoundConfigurer, ConfigureIssue, RunOpts, RunStarter } from '../src/sidepanel/state/services';
import { chromeMock } from './chrome-mock';
import { h1, listing, loc, main, renderPage, storeWorld, version, type World } from './pages-store-fixtures';
import { byText, click, flush, typeInto } from './studio-b-fixtures';

const price = (over: Partial<Recipe> = {}): Recipe => RecipeSchema.parse({ ...priceJson, ...over });
const shop = (): Recipe => RecipeSchema.parse(shopJson);
const polite = (): Recipe => RecipeSchema.parse(politeJson);

// ---- Fixtures --------------------------------------------------------------------------------------

/** chrome.storage.local that fires onChanged like Chrome does, plus permissions and the toolbar action. */
function setupChrome() {
  const m = chromeMock();
  const area = m.storage.local;
  const set = area.set;
  const remove = area.remove;
  const fire = (changes: Record<string, { newValue?: unknown }>) => { m.storage.onChanged.fire(changes, 'local'); };
  Object.assign(area, {
    set: vi.fn(async (items: Record<string, unknown>) => {
      await set(items);
      fire(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: JSON.parse(JSON.stringify(v)) }])));
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      await remove(keys);
      fire(Object.fromEntries((typeof keys === 'string' ? [keys] : keys).map((k) => [k, {}])));
    }),
  });
  const perms = { request: vi.fn(async (_p: unknown) => true), contains: vi.fn(async () => true), remove: vi.fn(async (_p: unknown) => true) };
  const action = { setBadgeText: vi.fn(async (_o: { text: string }) => undefined) };
  const tabsCreate = m.tabs.create;
  Object.assign(m, { permissions: perms, action });
  return { perms, action, tabsCreate };
}

const sentToSw = () => chromeMock().runtime.sendMessage.mock.calls.map((c) => c[0] as { to: string; msg: { t: string } })
  .filter((e) => e.to === 'sw').map((e) => e.msg.t);
const stored = async <T,>(key: string): Promise<T> => (await chrome.storage.local.get(key))[key] as T;

const ledgerEntry = (runId: string, stepId: string, over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  runId, recipeId: 'price-stock-alert', recipeVersion: '1.0.0', stepId, at: Date.UTC(2026, 10, 2, 9), kind: 'code.fetch_page', level: 'code',
  attempt: 1, reason: 'ok', ms: 3, leftDevice: false, ...over,
});

const binding = (recipeId: string, bindingId: string, createdBy: Binding['createdBy']): Binding => ({
  recipeId, recipeVersion: '1.0.0', bindingId, url: 'https://shop.example/p', createdAt: 1, createdBy,
  tested: { at: 1, pageHash: 'x' }, status: 'ok', staleCount: 0, rules: [{ field: 'price', from: { css: '.price' }, parse: 'price' }],
});

interface FakeConfigurer extends BoundConfigurer { calls: string[] }
/** Answers each binding with `answer(bindingId, attempt)`. */
function fakeConfigurer(answer: (bindingId: string, attempt: number) => Result<Binding, ConfigureIssue[]>): FakeConfigurer {
  const calls: string[] = [];
  return {
    calls,
    async configure(recipe) {
      const id = recipe.setup!.bindings[0]!.id;
      calls.push(id);
      const r = answer(id, calls.filter((c) => c === id).length);
      return r.ok ? ok({ [id]: r.value }) : r;
    },
    heal: async (b) => ok({ ...b, status: 'ok', staleCount: 0 }),
  };
}

/** Runs that record their steps in the ledger and announce the result the way in-panel runs do. */
function scriptedRuns(entries: (runId: string, opts: RunOpts) => Partial<LedgerEntry>[]) {
  const started: { recipeId: string; opts: RunOpts }[] = [];
  const runs: RunStarter = {
    async start(recipeId, opts) {
      started.push({ recipeId, opts });
      const runId = `run_${started.length}`;
      setTimeout(() => void (async () => {
        await appendLedger(entries(runId, opts).map((e, i) => ledgerEntry(runId, `s${i}`, { recipeId, dryRun: opts.dryRun, ...e })));
        const result: RunResultMsg = { runId, status: 'ok', outputs: {}, calls: { L1: 0, L2: 0 }, levels: {}, staleBindings: [], ms: 5 };
        dispatchEvent(new CustomEvent(RUN_RESULT_EVENT, { detail: result }));
      })(), 0);
      return ok({ runId });
    },
    resume: async (runId) => ok({ runId }),
  };
  return { runs, started };
}

function withVersions(...recipes: Recipe[]): World {
  const w = storeWorld();
  for (const r of recipes) w.versions[r.id] = version(r, { changelog: `Release ${r.version}.` });
  Object.assign(w.store, { recordInstall: async (req: unknown) => { w.calls.push({ name: 'recordInstall', args: [req] }); return ok({ ok: true as const }); } });
  return w;
}

const installedRecord = (recipe: Recipe, over: Partial<InstalledRecipe> = {}): InstalledRecipe => ({
  recipe, hash: 'h', version: recipe.version, inputs: {}, installedAt: Date.UTC(2026, 10, 1), enabled: true, unattended: false, driver: 'dom', ...over,
});

const button = (text: string | RegExp) => byText(main(), text);
const field = (label: string) => {
  const l = [...main().querySelectorAll('label')].find((x) => x.textContent?.startsWith(label));
  return l ? document.getElementById(l.htmlFor) : null;
};
const submit = async (form: Element | null) => {
  await act(async () => { form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await flush();
};
const h2 = () => main().querySelector('h2')?.textContent;

let view: Awaited<ReturnType<typeof renderPage>> | undefined;
let chromeParts: ReturnType<typeof setupChrome>;
beforeEach(() => { chromeParts = setupChrome(); });
afterEach(() => { view?.unmount(); view = undefined; document.body.innerHTML = ''; });

// ---- E6 Install ------------------------------------------------------------------------------------

describe('Install (E6)', () => {
  it('E2E-08: installs price-stock-alert, configured at L1, then dry run and turn on', async () => {
    const w = withVersions(price());
    const configurer = fakeConfigurer((id) => ok(binding('price-stock-alert', id, 'L1')));
    const { runs, started } = scriptedRuns(() => [{ stepId: 'page', level: 'code', reason: 'fetched the page' }, { stepId: 'facts', level: 'L0', reason: 'binding rules matched' }]);
    view = await renderPage('/install/price-stock-alert', { store: w.store, configurer, runs });
    expect(h1()).toBe('Install Price and stock alert');
    expect(main().querySelector('.once-perms')?.textContent).toContain('Check these sites: the sites you enter');
    await click(button('Allow and continue'));
    expect(chromeParts.perms.request).not.toHaveBeenCalled();         // nothing optional before the URL is known
    expect(h2()).toBe('Settings');
    expect(document.activeElement).toBe(main().querySelector('h2'));

    await typeInto(field('Product page'), 'https://shop.example/p');
    await typeInto(field('Alert below price'), 'cheap');
    await submit(main().querySelector('form'));
    expect(main().querySelector('[role="alert"]')?.textContent).toMatch(/Check the highlighted settings/);
    expect(field('Alert below price')?.getAttribute('aria-invalid')).toBe('true');
    await typeInto(field('Alert below price'), '30');
    await submit(main().querySelector('form'));
    expect(chromeParts.perms.request).toHaveBeenCalledWith({ origins: ['https://shop.example/*'] });

    expect(h2()).toBe('Set up');
    await flush();
    const row = main().querySelector('[data-binding="product"]')!;
    expect(row.getAttribute('data-status')).toBe('ok');
    expect(row.textContent).toContain('On device');
    await click(button('Continue'));
    const inst = (await stored<Record<string, InstalledRecipe>>('installed'))['price-stock-alert']!;
    expect(inst).toMatchObject({ version: '1.0.0', enabled: false, inputs: { url: 'https://shop.example/p', target: 30 } });
    expect(Object.keys(await stored<object>('bindings:price-stock-alert'))).toEqual(['product']);

    expect(h2()).toBe('Dry run');
    await click(button('Start dry run'));
    await flush();
    expect(started).toEqual([{ recipeId: 'price-stock-alert', opts: { mode: 'foreground', dryRun: true } }]);
    expect(main().querySelector('[data-testid="run-summary"]')?.textContent).toBe('Finished. 2 steps recorded. 2 actions skipped because this was a dry run.');
    expect(main().querySelector('[data-step="facts"]')?.textContent).toContain('No model');
    await click(button('Continue'));

    expect(h2()).toBe('Turn on');
    expect(main().textContent).toContain('Runs: Every hour.');
    expect(byText(main(), /Run unattended/, 'label')).toBeUndefined();
    await click(button('Finish'));
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['price-stock-alert']!.enabled).toBe(true);
    expect(sentToSw()).toContain('SCHEDULES_CHANGED');
    expect(w.calls.find((c) => c.name === 'recordInstall')?.args).toEqual([{ recipeId: 'price-stock-alert', version: '1.0.0' }]);
    expect(h2()).toBe('Done');
    expect(main().querySelector('a[href="/library/price-stock-alert"]')).not.toBeNull();
  });

  it('E2E-09: installs shop-reorder → configure → dry run summary ("would click Place order") → enable', async () => {
    const w = withVersions(shop());
    const configurer = fakeConfigurer((id) => ok({ ...binding('shop-reorder', id, 'L1'), rules: undefined, locators: {} } as Binding));
    const { runs } = scriptedRuns(() => [
      { stepId: 'open', kind: 'act.open', level: 'L0', reason: 'opened the shop' },
      { stepId: 'order', kind: 'act.click', level: 'L0', risk: 'commit', reason: 'would click Place order' },
    ]);
    view = await renderPage('/install/shop-reorder', { store: w.store, configurer, runs });
    expect(main().querySelector('.once-perms')?.textContent).toContain('Open and use these sites for you: http://localhost:5174/demo/shop*');
    await click(button('Allow and continue'));
    expect(chromeParts.perms.request).toHaveBeenCalledWith({ permissions: ['tabs'], origins: ['http://localhost:5174/*'] });
    expect((field('Shop address') as HTMLInputElement).value).toBe('http://localhost:5174/demo/shop');
    await typeInto(field('Items to reorder'), 'kettle\ntea');
    await submit(main().querySelector('form'));
    await flush();
    expect(main().querySelector('[data-binding="shop"]')?.getAttribute('data-status')).toBe('ok');
    await click(button('Continue'));
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['shop-reorder']!.inputs).toEqual({ shopUrl: 'http://localhost:5174/demo/shop', items: ['kettle', 'tea'] });
    await click(button('Start dry run'));
    await flush();
    expect(main().querySelector('[data-step="order"]')?.textContent).toContain('would click Place order');
    expect(main().querySelector('[data-testid="run-summary"]')?.textContent).toMatch(/2 actions skipped because this was a dry run/);
    await click(button('Continue'));
    expect(byText(main(), /Turn it on now/, 'label')).toBeUndefined();      // manual trigger: nothing to schedule
    await click(button('Finish'));
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['shop-reorder']).toMatchObject({ enabled: true, unattended: false, driver: 'dom' });
  });

  it('shows configure issues with Retry and "Skip, use on-device AI each run"', async () => {
    const w = withVersions(price());
    const configurer = fakeConfigurer((id, n) => (n === 1 ? err([{ bindingId: id, message: 'Could not find the price on the page.' }]) : ok(binding('price-stock-alert', id, 'L2'))));
    view = await renderPage('/install/price-stock-alert', { store: w.store, configurer });
    await click(button('Allow and continue'));
    await typeInto(field('Product page'), 'https://shop.example/p');
    await typeInto(field('Alert below price'), '30');
    await submit(main().querySelector('form'));
    await flush();
    const row = () => main().querySelector('[data-binding="product"]')!;
    expect(row().querySelector('[role="alert"]')?.textContent).toBe('Could not find the price on the page.');
    expect((button('Continue') as HTMLButtonElement).disabled).toBe(true);
    await click(byText(row(), 'Retry'));
    await flush();
    expect(row().textContent).toContain('Cloud');
    expect(configurer.calls).toEqual(['product', 'product']);
  });

  it('skipping a binding saves none for it; without a configurer the reason is shown', async () => {
    const w = withVersions(price());
    view = await renderPage('/install/price-stock-alert', { store: w.store, configurer: null, configurerReason: 'On-device AI is not set up here.' });
    await click(button('Allow and continue'));
    await typeInto(field('Product page'), 'https://shop.example/p');
    await typeInto(field('Alert below price'), '30');
    await submit(main().querySelector('form'));
    await flush();
    expect(main().querySelector('[data-binding="product"] [role="alert"]')?.textContent).toBe('On-device AI is not set up here.');
    await click(button('Skip, use on-device AI each run'));
    expect(main().querySelector('[data-binding="product"]')?.textContent).toContain('On-device AI will find these');
    await click(button('Continue'));
    expect(await stored('bindings:price-stock-alert')).toEqual({});
    expect(h2()).toBe('Dry run');
  });

  it('stops when Chrome refuses the permissions', async () => {
    chromeParts.perms.request.mockResolvedValue(false);
    view = await renderPage('/install/shop-reorder', { store: withVersions(shop()).store });
    await click(button('Allow and continue'));
    expect(main().querySelector('[role="alert"]')?.textContent).toMatch(/didn't grant the permissions/);
    expect(h2()).toBe('Permissions');
  });

  it('E2E-32: an update with an added permission shows the diff and needs re-approval', async () => {
    await chrome.storage.local.set({ installed: { 'price-stock-alert': installedRecord(price(), { inputs: { url: 'https://shop.example/p', target: 30 } }) } });
    const v2 = price({ version: '1.1.0', permissions: [...price().permissions, 'download'] });
    const configurer = fakeConfigurer((id) => ok(binding('price-stock-alert', id, 'L1')));
    view = await renderPage('/install/price-stock-alert', { store: withVersions(v2).store, configurer });
    expect(h1()).toBe('Update Price and stock alert');
    expect(h2()).toBe("What's new in 1.1.0");
    expect(main().querySelector('[data-testid="changelog"]')?.textContent).toBe('Release 1.1.0.');
    expect(main().querySelector('[data-testid="permission-diff"]')?.textContent).toContain('New: Save files (asks first)');
    chromeParts.perms.request.mockResolvedValueOnce(false);
    await click(button('Approve and continue'));
    expect(chromeParts.perms.request).toHaveBeenLastCalledWith({ permissions: ['downloads'], origins: ['https://shop.example/*'] });
    expect(h2()).toBe("What's new in 1.1.0");                            // refused: not updated
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['price-stock-alert']!.version).toBe('1.0.0');
    await click(button('Approve and continue'));
    expect((field('Product page') as HTMLInputElement).value).toBe('https://shop.example/p');   // re-uses the saved inputs
    await submit(main().querySelector('form'));
    await flush();
    await click(button('Continue'));
    const inst = (await stored<Record<string, InstalledRecipe>>('installed'))['price-stock-alert']!;
    expect(inst).toMatchObject({ version: '1.1.0', enabled: true, installedAt: Date.UTC(2026, 10, 1) });
    expect(configurer.calls).toEqual(['product']);                        // bindings re-tested
  });

  it('an update without new permissions just continues; the same version says it is installed', async () => {
    await chrome.storage.local.set({ installed: { 'price-stock-alert': installedRecord(price()) } });
    view = await renderPage('/install/price-stock-alert', { store: withVersions(price({ version: '1.0.1' })).store });
    expect(main().textContent).toContain('No new permissions.');
    expect(button('Continue')).toBeDefined();
    view.unmount();
    view = await renderPage('/install/price-stock-alert', { store: withVersions(price()).store });
    expect(main().textContent).toContain('Already installed');
  });

  it('the dry run asks for required run inputs first (polite-reply draft) and passes them', async () => {
    const w = storeWorld({ listings: [listing('polite-reply', { title: 'Polite reply', kind: 'transform', category: 'work' })], versions: { 'polite-reply': version(polite()) } });
    const { runs, started } = scriptedRuns(() => [{ stepId: 'reply', level: 'L1', reason: 'rewritten' }]);
    view = await renderPage('/install/polite-reply', { store: w.store, configurer: fakeConfigurer(() => ok(binding('polite-reply', 'x', 'L1'))), runs });
    await click(button('Allow and continue'));
    await submit(main().querySelector('form'));
    expect(h2()).toBe('Set up');
    await click(button('Continue'));
    expect(h2()).toBe('Dry run');
    expect(button('Start dry run')).toBeUndefined();
    expect(main().textContent).toContain('Fill in the run settings');
    await typeInto(field('Your draft'), 'Send me the file now.');
    await click(button('Start dry run'));
    await flush();
    expect(started).toEqual([{ recipeId: 'polite-reply', opts: { mode: 'foreground', dryRun: true, inputs: { draft: 'Send me the file now.' } } }]);
  });

  it('paid listings send you to checkout; no store says why', async () => {
    view = await renderPage('/install/portal-statement', { store: storeWorld().store });
    expect(main().textContent).toContain('Buy it first');
    expect(main().querySelector('a[href="/store/buy/portal-statement"]')).not.toBeNull();
    view.unmount();
    view = await renderPage('/install/portal-statement', { store: null, storeReason: 'Firebase is not set up.' });
    expect(main().textContent).toContain('Firebase is not set up.');
  });
});

// ---- E7 Library ------------------------------------------------------------------------------------

async function seedLibrary() {
  const pInst = installedRecord(price(), { inputs: { url: 'https://shop.example/p', target: 30 } });
  const sInst = installedRecord(shop(), { inputs: { shopUrl: 'http://localhost:5174/demo/shop', items: ['kettle'] } });
  await chrome.storage.local.set({
    installed: { 'price-stock-alert': pInst, 'shop-reorder': sInst },
    'bindings:price-stock-alert': { product: binding('price-stock-alert', 'product', 'L1') },
    'snap:price-stock-alert:page': { hash: 'x', text: 'Kettle 24.99', at: 1 },
    'store:price-stock-alert:lastPrice': 24.99,
    'pending:price-stock-alert': { locators: {} },
    schedules: { 'price-stock-alert': { nextAt: Date.UTC(2026, 10, 2, 10) } },
    consent: { 'price-stock-alert': { run: 'always' } },
    ledger: [ledgerEntry('r1', 'page'), ledgerEntry('r1', 'facts', { level: 'L1', kind: 'ai.extract', reason: 'rules missed the price → Nano passed' })],
  });
}

describe('Library (E7)', () => {
  it('a recipe with required settings missing (a starter recipe) is not turned on; it opens its settings', async () => {
    await chrome.storage.local.set({ installed: { 'price-stock-alert': installedRecord(price(), { inputs: {}, enabled: false }) } });
    view = await renderPage('/library', {});
    const toggle = () => main().querySelector('[data-recipe="price-stock-alert"] [role="switch"]')!;
    await click(toggle());
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['price-stock-alert']!.enabled).toBe(false);
    expect(sentToSw()).not.toContain('SCHEDULES_CHANGED');
    expect(loc()).toBe('/library/price-stock-alert');
    expect(view.services.toasts.list().map((t) => t.text).join(' ')).toMatch(/^Set up Price and stock alert first: .+/);
  });

  it('Run now on a recipe that needs run inputs opens its page instead of starting an empty run', async () => {
    await chrome.storage.local.set({ installed: { 'polite-reply': installedRecord(polite(), { inputs: { tone: 'friendly' } }) } });
    view = await renderPage('/library', {});
    await click(byText(main().querySelector('[data-recipe="polite-reply"]')!, 'Run now'));
    expect((view.services as unknown as { runLog: { started: unknown[] } }).runLog.started).toEqual([]);
    expect(loc()).toBe('/library/polite-reply');
  });

  it('E2E-22: lists status, toggles, runs now, and uninstall cleans storage', async () => {
    await seedLibrary();
    view = await renderPage('/library', {});
    const item = () => main().querySelector('[data-recipe="price-stock-alert"]')!;
    expect(item().textContent).toContain('Next run');
    expect(item().textContent).toContain('On device');                   // last result level
    const toggle = () => item().querySelector('[role="switch"]')!;
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    await click(toggle());
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['price-stock-alert']!.enabled).toBe(false);
    expect(sentToSw()).toContain('SCHEDULES_CHANGED');
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(item().textContent).toContain('Off: it will not run on its schedule');
    await click(byText(item(), 'Run now'));
    expect(view.services.toasts.list().map((t) => t.text)).toContain('Price and stock alert started');
    expect((view.services as unknown as { runLog: { started: unknown[] } }).runLog.started).toEqual([{ recipeId: 'price-stock-alert', opts: { mode: 'foreground' } }]);

    view.unmount();
    view = await renderPage('/library/price-stock-alert', {});
    expect(h1()).toBe('Price and stock alert');
    await click(byText(main(), 'Uninstall'));
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Uninstall Price and stock alert?');
    await click(byText(dialog, 'Uninstall'));
    await flush();
    const all = await chrome.storage.local.get(null);
    expect(Object.keys(all.installed as object)).toEqual(['shop-reorder']);
    expect(Object.keys(all).filter((k) => k.includes(':price-stock-alert'))).toEqual([]);
    expect(all.schedules).toEqual({});
    expect(all.consent).toEqual({});
    expect(chromeMock().alarms.clear).toHaveBeenCalledWith('recipe:price-stock-alert');
    expect(chromeParts.perms.remove).toHaveBeenCalledWith({ origins: ['https://shop.example/*'] });
    expect(loc()).toBe('/library');
  });

  it('detail: run now and dry run, settings, consent per purpose, driver, re-configure', async () => {
    await seedLibrary();
    const { runs, started } = scriptedRuns(() => [{ stepId: 'page', reason: 'fetched' }]);
    const configurer = fakeConfigurer((id) => ok({ ...binding('price-stock-alert', id, 'L0'), createdAt: 2 }));
    view = await renderPage('/library/price-stock-alert', { runs, configurer });
    await click(button('Dry run'));
    await click(button('Run now'));
    await flush();
    expect(started.map((s) => s.opts)).toEqual([{ mode: 'foreground', dryRun: true }, { mode: 'foreground' }]);
    expect(main().querySelectorAll('[data-testid="run-summary"]')).toHaveLength(2);

    expect((field('Steps during a run') as HTMLSelectElement).value).toBe('always');
    await typeInto(field('Setting up'), 'never');
    await flush();
    expect(await stored('consent')).toEqual({ 'price-stock-alert': { run: 'always', configure: 'never' } });

    await typeInto(field('Product page'), 'https://other.example/q');
    await submit(main().querySelector('form'));
    expect(chromeParts.perms.request).toHaveBeenLastCalledWith({ origins: ['https://other.example/*'] });
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['price-stock-alert']!.inputs).toEqual({ url: 'https://other.example/q', target: 30 });

    expect(main().querySelector('[data-binding="product"]')?.textContent).toContain('On device');
    await click(button('Set up again'));
    await flush();
    await click(button('Save setup'));
    expect((await stored<Record<string, Binding>>('bindings:price-stock-alert')).product!.createdBy).toBe('L0');
    expect(main().querySelector('[data-binding="product"]')?.textContent).toContain('No model');
    expect(main().querySelector('input[name="driver"]')).toBeNull();      // watch recipes have no driver choice
  });

  it('act recipes: automation mode only when declared and granted', async () => {
    const cdpRecipe = RecipeSchema.parse({ ...shopJson, permissions: [...shopJson.permissions, 'act.driver.cdp'] });
    await chrome.storage.local.set({ installed: { 'shop-reorder': installedRecord(cdpRecipe) } });
    view = await renderPage('/library/shop-reorder', {});
    const [dom, cdp] = [...main().querySelectorAll<HTMLInputElement>('input[name="driver"]')];
    expect(dom!.checked).toBe(true);
    chromeParts.perms.request.mockResolvedValueOnce(false);
    await click(cdp);
    expect(main().querySelector('[role="alert"]')?.textContent).toMatch(/didn't allow its automation mode/);
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['shop-reorder']!.driver).toBe('dom');
    await click(cdp);
    expect(chromeParts.perms.request).toHaveBeenLastCalledWith({ permissions: ['debugger'] });
    expect((await stored<Record<string, InstalledRecipe>>('installed'))['shop-reorder']!.driver).toBe('cdp');
  });

  it('empty library and unknown ids', async () => {
    view = await renderPage('/library', {});
    expect(main().textContent).toContain('Nothing installed yet');
    view.unmount();
    view = await renderPage('/library/nope', {});
    expect(h1()).toBe('Installed automation');
    expect(main().textContent).toContain('This automation is not installed');
  });
});

// ---- E8 Activity -----------------------------------------------------------------------------------

// ---- Store updates (PLAN §8.1) -----------------------------------------------------------------------

describe('Store updates (PLAN §8.1)', () => {
  const storeWith = (next: Recipe) => storeWorld({
    listings: [listing('price-stock-alert', { latestVersion: next.version })],
    versions: { 'price-stock-alert': version(next, { changelog: 'Faster price check.' }) },
  });
  const seed = async () => chrome.storage.local.set({
    installed: { 'price-stock-alert': installedRecord(price(), { inputs: { url: 'https://shop.example/p', target: 30 }, enabled: true }) },
    'bindings:price-stock-alert': { product: binding('price-stock-alert', 'product', 'L1') },
  });
  const inst = async () => (await stored<Record<string, InstalledRecipe>>('installed'))['price-stock-alert']!;

  it('applies an update with nothing new to allow on its own, keeping settings and setup', async () => {
    await seed();
    const report = await checkUpdates(storeWith(price({ version: '1.0.1', description: 'Now faster.' })).store, 1000);
    expect(report).toEqual({ applied: ['price-stock-alert'], flagged: [] });
    expect(await inst()).toMatchObject({ version: '1.0.1', enabled: true, inputs: { url: 'https://shop.example/p', target: 30 }, recipe: { description: 'Now faster.' } });
    expect(Object.keys(await stored<object>('bindings:price-stock-alert'))).toEqual(['product']);
    expect(sentToSw()).toContain('SCHEDULES_CHANGED');
    const items = (await stored<InboxItem[]>('inbox')) ?? [];
    expect(items.map((i) => i.title)).toEqual(['Price and stock alert updated to 1.0.1']);
    expect(await stored('updates')).toEqual({ checkedAt: 1000, flagged: {} });
    expect((await checkUpdates(storeWith(price({ version: '1.0.1' })).store, 2000)).applied).toEqual([]);   // already current
  });

  it('flags an update that needs more access; the Library links to the update screen; one inbox item per version', async () => {
    await seed();
    const more = price({ version: '1.1.0', permissions: [...price().permissions, 'clipboard.write'] });
    const report = await checkUpdates(storeWith(more).store, 1000);
    expect(report).toEqual({ applied: [], flagged: ['price-stock-alert'] });
    expect((await inst()).version).toBe('1.0.0');
    const flag = (await stored<{ flagged: Record<string, { version: string; reasons: string[] }> }>('updates')).flagged['price-stock-alert']!;
    expect(flag.version).toBe('1.1.0');
    expect(flag.reasons.join(' ')).toMatch(/^New: /);
    await checkUpdates(storeWith(more).store, 2000);
    expect(((await stored<InboxItem[]>('inbox')) ?? []).filter((i) => i.title.includes('needs your OK'))).toHaveLength(1);

    view = await renderPage('/library', {});
    const note = main().querySelector('[data-recipe="price-stock-alert"] [data-testid="update-available"]')!;
    expect(note.textContent).toContain('Update 1.1.0 needs your OK');
    expect(note.querySelector('a')!.getAttribute('href')).toBe('/install/price-stock-alert');
    view.unmount();
    view = await renderPage('/library/price-stock-alert', {});
    expect(main().querySelector('a[href="/install/price-stock-alert"]')!.textContent).toBe('Review update to 1.1.0');
    expect(main().querySelector('[data-testid="update-reasons"]')!.textContent).toMatch(/needs your OK: New: /);
  });

  it('new required settings or a changed setup also wait for the person', async () => {
    await seed();
    const withInput = price({ version: '1.0.2', inputs: [...price().inputs, { key: 'store', label: 'Store name', kind: 'text', required: true, scope: 'install' }] });
    expect((await checkUpdates(storeWith(withInput).store, 1000)).flagged).toEqual(['price-stock-alert']);
    const p = price();
    const newSetup = price({ version: '1.0.3', setup: { bindings: [{ ...p.setup!.bindings[0]!, purpose: 'Find the price and the stock line' }] } });
    expect(updateBlockers(await inst(), newSetup)).toEqual(['It needs to be set up again']);
  });
});

describe('Activity (E8)', () => {
  const PREVIEW = 'Instruction: Extract the price.\n  Page: Blue kettle <b>24.99</b> "in stock" — exactly as sent';

  async function seedLedger() {
    await chrome.storage.local.set({
      installed: { 'price-stock-alert': installedRecord(price()) },
      ledger: [
        ledgerEntry('rA', 'page', { at: 10 }),
        ledgerEntry('rA', 'facts', { at: 11, kind: 'ai.extract', level: 'L2', attempt: 3, leftDevice: true, sentPreview: PREVIEW, inputChars: 812, reason: 'Nano failed checks → cloud passed', verdict: 'pass' }),
        ledgerEntry('rB', 'order', { at: 20, recipeId: 'shop-reorder', kind: 'act.click', level: 'L1', risk: 'commit', target: 'placeOrder', located: { level: 'L1', score: 0.91, name: 'Place order' }, reason: 'would click Place order', dryRun: true, screenshotId: 'shot1' }),
      ],
    });
  }

  it('groups runs with level, risk, located element and reason; screenshots load on demand', async () => {
    await seedLedger();
    const screens = { get: vi.fn(async () => ({ mime: 'image/png' as const, data: 'AAAA' })) };
    view = await renderPage('/activity', { screens });
    const runs = [...main().querySelectorAll('[data-run]')];
    expect(runs.map((r) => r.getAttribute('data-run'))).toEqual(['rB', 'rA']);
    expect(runs[0]!.querySelector('h2')?.textContent).toBe('shop-reorder');
    expect(runs[1]!.querySelector('h2')?.textContent).toBe('Price and stock alert');
    const order = runs[0]!.querySelector('[data-step="order"]')!;
    expect(order.textContent).toContain('On device');
    expect(order.textContent).toContain('Asks first');
    expect(order.textContent).toContain('Element: “Place order” (found by on-device AI, match 91%)');
    expect(order.textContent).toContain('would click Place order');
    await click(byText(order, 'Show screenshot'));
    await flush();
    expect(screens.get).toHaveBeenCalledWith('shot1');
    expect(order.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
  });

  it('E2E-04: "left this device" shows exactly what was sent', async () => {
    await seedLedger();
    view = await renderPage('/activity', {});
    await click(byText(main(), /Only what left this device/, 'label')!.querySelector('input'));
    const runs = [...main().querySelectorAll('[data-run]')];
    expect(runs.map((r) => r.getAttribute('data-run'))).toEqual(['rA']);
    expect(runs[0]!.querySelectorAll('[data-step]')).toHaveLength(1);
    const pre = main().querySelectorAll('[data-testid="sent-preview"]');
    expect(pre).toHaveLength(1);
    expect(pre[0]!.textContent).toBe(PREVIEW);
    expect(main().textContent).toContain('812 characters');
  });

  it('follows new runs and says when there is nothing', async () => {
    view = await renderPage('/activity', {});
    expect(main().textContent).toContain('No runs yet');
    await act(async () => { await appendLedger([ledgerEntry('rC', 'page')]); });
    await flush();
    expect(main().querySelector('[data-run="rC"]')).not.toBeNull();
  });
});

// ---- E9 Inbox --------------------------------------------------------------------------------------

const inboxItem = (id: string, over: Partial<InboxItem>): InboxItem => ({
  id, kind: 'info', recipeId: 'shop-reorder', title: id, at: Date.UTC(2026, 10, 2, 8), status: 'open', ...over,
});

describe('Inbox (E9)', () => {
  it('E2E-11: approve resumes the paused run; reject stops another; the toolbar badge follows', async () => {
    await chrome.storage.local.set({
      installed: { 'shop-reorder': installedRecord(shop()) },
      inbox: [
        inboxItem('a1', { kind: 'approval', title: 'Place the order?', body: 'Reorder my usual items stopped before it would click Place order.', runId: 'run_p1', data: { runId: 'run_p1' }, expiresAt: Date.now() + 3_600_000 }),
        inboxItem('a2', { kind: 'approval', title: 'Second order?', runId: 'run_p2', data: { runId: 'run_p2' } }),
      ],
    });
    view = await renderPage('/inbox', {});
    const log = (view.services as unknown as { runLog: { resumed: { runId: string; decision: string }[] } }).runLog;
    expect(chromeParts.action.setBadgeText).toHaveBeenLastCalledWith({ text: '2' });
    const a1 = () => main().querySelector('[data-inbox="a1"]')!;
    expect(a1().textContent).toContain('Approval needed');
    expect(a1().textContent).toContain('Reorder my usual items');
    expect(a1().textContent).toContain('Waits until');
    await click(byText(a1(), 'Approve'));
    expect(log.resumed).toEqual([{ runId: 'run_p1', decision: 'approve' }]);
    expect((await stored<InboxItem[]>('inbox')).find((x) => x.id === 'a1')?.status).toBe('done');
    expect(view.services.toasts.list().map((t) => t.text)).toContain('Approved; the run continues');
    await click(byText(main().querySelector('[data-inbox="a2"]')!, 'Reject'));
    expect(log.resumed[1]).toEqual({ runId: 'run_p2', decision: 'reject' });
    expect(main().querySelector('ul[aria-label="Needs you"]')).toBeNull();
    expect(main().textContent).toContain('Nothing needs you');
    expect(main().querySelector('details')?.textContent).toContain('Handled (2)');
    expect(chromeParts.action.setBadgeText).toHaveBeenLastCalledWith({ text: '' });
  });

  it('repairs, sign-in, queued retries and info items', async () => {
    await chrome.storage.local.set({
      installed: { 'price-stock-alert': installedRecord(price()) },
      'bindings:price-stock-alert': { product: { ...binding('price-stock-alert', 'product', 'L1'), status: 'stale', staleCount: 2 } },
      inbox: [
        inboxItem('h1', { kind: 'heal', recipeId: 'price-stock-alert', title: 'Repair the price?', data: { bindingId: 'product' } }),
        inboxItem('s1', { kind: 'sign_in', title: 'Sign in to the shop', url: 'http://localhost:5174/demo/shop/login' }),
        inboxItem('q1', { kind: 'queued_step', title: 'A step waits', runId: 'r9' }),
        inboxItem('n1', { kind: 'info', title: 'Price dropped' }),
      ],
    });
    const configurer = fakeConfigurer(() => err([]));
    view = await renderPage('/inbox', { configurer });
    const log = (view.services as unknown as { runLog: { started: unknown[] } }).runLog;
    const item = (id: string) => main().querySelector(`[data-inbox="${id}"]`)!;
    await click(byText(item('h1'), 'Repair now'));
    expect((await stored<Record<string, Binding>>('bindings:price-stock-alert')).product).toMatchObject({ status: 'ok', staleCount: 0 });
    await click(byText(item('s1'), 'Open the site to sign in'));
    expect(chromeParts.tabsCreate).toHaveBeenCalledWith({ url: 'http://localhost:5174/demo/shop/login' });
    expect(item('s1').querySelector('button')).not.toBeNull();            // stays open for Retry
    await click(byText(item('q1'), 'Retry now'));
    expect(log.started).toEqual([{ recipeId: 'shop-reorder', opts: { mode: 'foreground' } }]);
    await click(byText(item('n1'), 'Mark as done'));
    const statuses = Object.fromEntries((await stored<InboxItem[]>('inbox')).map((x) => [x.id, x.status]));
    expect(statuses).toEqual({ h1: 'done', s1: 'open', q1: 'done', n1: 'done' });
  });

  it('reports a failed action and retries offline steps when the network is back', async () => {
    await chrome.storage.local.set({
      inbox: [inboxItem('q2', { kind: 'queued_step', title: 'Waiting for the network', runId: 'r7' })],
      queue: [{ runId: 'r7', recipeId: 'shop-reorder', stepId: 's', input: '', reason: 'offline', at: 1 }],
    });
    view = await renderPage('/inbox', { configurer: null });
    await act(async () => { dispatchEvent(new Event('online')); });
    await flush();
    const log = (view.services as unknown as { runLog: { started: unknown[] } }).runLog;
    expect(log.started).toEqual([{ recipeId: 'shop-reorder', opts: { mode: 'foreground' } }]);
    expect(await stored('queue')).toEqual([]);
    expect(view.services.toasts.list().map((t) => t.text)[0]).toMatch(/Back online/);
  });
});
