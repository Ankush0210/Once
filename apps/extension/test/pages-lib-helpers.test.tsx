// Install, Library, Activity and Inbox helpers (E6–E9): permissions and their diff, versions, the inputs form,
// saving and turning on an install, uninstall cleanup, ledger grouping, inbox actions and the toolbar badge.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecipeSchema, type Binding, type Recipe } from '@once/spec';
import priceJson from '../../../recipes/price-stock-alert/recipe.json';
import shopJson from '../../../recipes/shop-reorder/recipe.json';
import { chromeMock } from './chrome-mock';
import {
  canUnattended, compareSemver, finishInstall, initialValues, inputDefs, installMode, parseInputs, saveInstalled, scheduleText,
} from '../src/sidepanel/pages/install/install-flow';
import {
  apisFor, askFor, originPattern, originsFor, permissionDiff, permissionText, releasePermissions, requestPermissions,
} from '../src/sidepanel/pages/install/permissions';
import { highestLevel, lastRuns, patchInstalled, uninstall } from '../src/sidepanel/pages/library/installed';
import { groupRuns, leftDeviceOnly } from '../src/sidepanel/pages/activity/run-watch';
import { actionsFor, badgeText, healWith, inboxDeps, syncActionBadge } from '../src/sidepanel/pages/activity/inbox-ui';
import { err, ok } from '@once/spec';
import type { InboxItem } from '../src/shared/inbox';
import type { LedgerEntry } from '../src/shared/messages';

const ledgerEntry = (runId: string, stepId: string, over: Partial<LedgerEntry> = {}): LedgerEntry => ({
  runId, recipeId: 'price-stock-alert', recipeVersion: '1.0.0', stepId, at: 1, kind: 'code.fetch_page', level: 'code', attempt: 1,
  reason: 'ok', ms: 3, leftDevice: false, ...over,
});
const inboxItemFor = (id: string, recipeId: string): InboxItem => ({ id, recipeId, kind: 'info', title: 'Note', at: 1, status: 'open' });

const price = (): Recipe => RecipeSchema.parse(priceJson);
const shop = (): Recipe => RecipeSchema.parse(shopJson);

export function chromePerms() {
  const perms = { request: vi.fn(async (_p: unknown) => true), contains: vi.fn(async () => true), remove: vi.fn(async (_p: unknown) => true) };
  const action = { setBadgeText: vi.fn(async (_o: { text: string }) => undefined) };
  Object.assign(chromeMock(), { permissions: perms, action });
  return { perms, action };
}

const sentToSw = () => chromeMock().runtime.sendMessage.mock.calls.map((c) => c[0] as { to: string; msg: { t: string } })
  .filter((e) => e.to === 'sw').map((e) => e.msg.t);

let perms: ReturnType<typeof chromePerms>['perms'];
beforeEach(() => { perms = chromePerms().perms; });

describe('permissions', () => {
  it('turns sites and URLs into host origins', () => {
    expect(originPattern('http://localhost:5174/demo/shop*')).toBe('http://localhost:5174/*');
    expect(originPattern('https://Shop.Example/p?x=1')).toBe('https://shop.example/*');
    expect(originPattern('https://*.example.com/*')).toBe('https://*.example.com/*');
    expect(originPattern('javascript:alert(1)')).toBeUndefined();
  });

  it('asks for sites (act.sites), URL inputs (net.fetch) and optional APIs only', () => {
    expect(askFor(shop())).toEqual({ permissions: ['tabs'], origins: ['http://localhost:5174/*'] });
    expect(askFor(price())).toEqual({ permissions: [], origins: [] });
    expect(originsFor(price(), { url: 'https://shop.example/p/1', target: 30 })).toEqual(['https://shop.example/*']);
    const r = RecipeSchema.parse({ ...priceJson, permissions: ['page.read', 'download', 'tabs.manage', 'act.driver.cdp'], trigger: { type: 'page_visit', urlPatterns: ['https://news.example/*'] } });
    expect(apisFor(r)).toEqual(['downloads', 'tabs']);                    // never 'debugger' at install
    expect(originsFor(r)).toEqual(['https://news.example/*']);
    // A literal fetch host is named on the install screen and asked for as a host permission.
    const lit = RecipeSchema.parse({ ...priceJson, steps: [{ id: 'page', kind: 'code.fetch_page', with: { url: 'https://feeds.example/latest' } }, ...priceJson.steps.slice(1)] });
    expect(originsFor(lit, { url: 'https://shop.example/p/1' })).toEqual(['https://feeds.example/*', 'https://shop.example/*']);
    expect(permissionText('net.fetch', lit)).toBe('Check these sites: feeds.example');
  });

  it('requests only when something is needed and reports a refusal', async () => {
    expect(await requestPermissions({ permissions: [], origins: [] })).toBe(true);
    expect(perms.request).not.toHaveBeenCalled();
    perms.request.mockResolvedValueOnce(false);
    expect(await requestPermissions({ permissions: ['tabs'], origins: [] })).toBe(false);
    perms.request.mockRejectedValueOnce(new Error('needs a user gesture'));
    expect(await requestPermissions({ permissions: [], origins: ['https://a.example/*'] })).toBe(false);
    expect(perms.request).toHaveBeenLastCalledWith({ origins: ['https://a.example/*'] });
  });

  it('diffs two versions: added permissions or sites need approval', () => {
    const v1 = price();
    const v2 = RecipeSchema.parse({ ...priceJson, version: '1.1.0', permissions: [...v1.permissions, 'download'] });
    expect(permissionDiff(v1, v2)).toEqual({ added: ['download'], removed: [], addedSites: [], removedSites: [], needsApproval: true });
    expect(permissionDiff(v2, v1).needsApproval).toBe(false);
    const s2 = RecipeSchema.parse({ ...shopJson, sites: ['https://shop.example/*'] });
    expect(permissionDiff(shop(), s2)).toMatchObject({ addedSites: ['https://shop.example/*'], removedSites: ['http://localhost:5174/demo/shop*'], needsApproval: true });
  });

  it('releases only what no other install uses; refused removals are skipped', async () => {
    perms.remove.mockImplementation(async (p: unknown) => {
      if ((p as { origins?: string[] }).origins?.[0] === 'http://localhost:5174/*') throw new Error('required permission');
      return true;
    });
    const out = await releasePermissions(
      { permissions: ['tabs', 'downloads'], origins: ['https://a.example/*', 'https://b.example/*', 'http://localhost:5174/*'] },
      [{ permissions: ['tabs'], origins: ['https://b.example/*'] }],
    );
    expect(out).toEqual({ permissions: ['downloads'], origins: ['https://a.example/*'] });
  });
});

describe('install flow', () => {
  it('orders versions and picks new, update or already installed', () => {
    expect(compareSemver('1.10.0', '1.9.3')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-beta', '1.0.0')).toBeLessThan(0);
    expect(compareSemver('2.0.0', '2.0.0')).toBe(0);
    expect(installMode(undefined, '1.0.0')).toBe('new');
    expect(installMode({ version: '1.0.0' }, '1.1.0')).toBe('update');
    expect(installMode({ version: '1.1.0' }, '1.1.0')).toBe('same');
    expect(installMode({ version: '2.0.0' }, '1.1.0')).toBe('newer_installed');
  });

  it('fills the form from saved inputs or defaults and parses typed values', () => {
    const defs = inputDefs(shop(), 'install');
    expect(initialValues(defs)).toEqual({ shopUrl: 'http://localhost:5174/demo/shop', items: '' });
    expect(initialValues(defs, { items: ['kettle', 'tea'] })).toEqual({ shopUrl: 'http://localhost:5174/demo/shop', items: 'kettle\ntea' });
    expect(parseInputs(defs, { shopUrl: 'http://localhost:5174/demo/shop', items: ' kettle \n\n tea ' }))
      .toEqual({ ok: true, value: { shopUrl: 'http://localhost:5174/demo/shop', items: ['kettle', 'tea'] } });
    const bad = parseInputs(defs, { shopUrl: 'javascript:alert(1)', items: '' });
    expect(bad.ok ? null : Object.keys(bad.error)).toEqual(['shopUrl', 'items']);
    const p = parseInputs(inputDefs(price(), 'install'), { url: 'https://shop.example/p', target: 'abc' });
    expect(p.ok ? null : p.error).toEqual({ target: 'Enter a number.' });
    expect(parseInputs(inputDefs(price(), 'install'), { url: 'https://shop.example/p', target: '24.5' })).toEqual({ ok: true, value: { url: 'https://shop.example/p', target: 24.5 } });
  });

  it('describes schedules and allows unattended only for scheduled act recipes that declare it', () => {
    expect(scheduleText(price().trigger)).toBe('Every hour');
    expect(scheduleText({ type: 'schedule', every: { minutes: 15 } })).toBe('Every 15 minutes');
    expect(scheduleText({ type: 'schedule', weekly: { day: 1, at: '09:00' } })).toBe('Every Monday at 09:00');
    expect(scheduleText({ type: 'manual' })).toBe('When you start it');
    expect(canUnattended(shop())).toBe(false);
    expect(canUnattended({ kind: 'act', permissions: ['act.sites', 'act.unattended'], trigger: { type: 'schedule', dailyAt: '08:00' } })).toBe(true);
  });

  it('saves a new install off, keeps an update\'s choices, and turns it on with SCHEDULES_CHANGED', async () => {
    const b = { bindingId: 'product' } as Binding;
    const rec = await saveInstalled({ recipe: price(), hash: 'h1', inputs: { url: 'https://shop.example/p', target: 30 }, bindings: { product: b }, now: 5 });
    expect(rec).toMatchObject({ version: '1.0.0', hash: 'h1', installedAt: 5, enabled: false, unattended: false, driver: 'dom' });
    expect((await chrome.storage.local.get('bindings:price-stock-alert'))['bindings:price-stock-alert']).toEqual({ product: b });
    expect(sentToSw()).toEqual([]);
    await finishInstall('price-stock-alert', { enabled: true, unattended: true });
    const after = (await chrome.storage.local.get('installed')).installed as Record<string, { enabled: boolean; unattended: boolean }>;
    expect(after['price-stock-alert']).toMatchObject({ enabled: true, unattended: false });   // a watch recipe never runs "unattended"
    expect(sentToSw()).toEqual(['SCHEDULES_CHANGED']);
    const v2 = RecipeSchema.parse({ ...priceJson, version: '1.1.0' });
    const up = await saveInstalled({ recipe: v2, hash: 'h2', inputs: {}, bindings: {}, now: 99 });
    expect(up).toMatchObject({ version: '1.1.0', installedAt: 5, enabled: true });
    expect(await patchInstalled('nope', { enabled: true })).toBeUndefined();
  });
});

describe('uninstall', () => {
  it('removes the record, bindings, snapshots, store, pending, schedule, consent, queue, alarm and unused permissions', async () => {
    const pInst = { recipe: price(), hash: 'h', version: '1.0.0', inputs: { url: 'https://shop.example/p', target: 30 }, installedAt: 1, enabled: true, unattended: false, driver: 'dom' };
    const sInst = { ...pInst, recipe: shop(), inputs: { shopUrl: 'http://localhost:5174/demo/shop', items: ['kettle'] } };
    await chrome.storage.local.set({
      installed: { 'price-stock-alert': pInst, 'shop-reorder': sInst },
      'bindings:price-stock-alert': { product: {} }, 'snap:price-stock-alert:page': { hash: 'x', text: 't', at: 1 },
      'store:price-stock-alert:last': 3, 'pending:price-stock-alert': { locators: {} }, 'bindings:shop-reorder': { shop: {} },
      'snap:price-stock-alert-2:page': { hash: 'y', text: 'other recipe', at: 1 },
      schedules: { 'price-stock-alert': { nextAt: 10 }, 'shop-reorder': { nextAt: 20 } },
      consent: { 'price-stock-alert': { run: 'always' }, 'shop-reorder': { run: 'never' } },
      queue: [{ runId: 'r1', recipeId: 'price-stock-alert', stepId: 's', input: '', reason: 'offline', at: 1 }],
      inbox: [inboxItemFor('i1', 'price-stock-alert'), inboxItemFor('i2', 'shop-reorder')],
      ledger: [ledgerEntry('r0', 'page')],
    });
    const report = await uninstall('price-stock-alert');
    const all = await chrome.storage.local.get(null);
    expect(Object.keys(all.installed as object)).toEqual(['shop-reorder']);
    expect(Object.keys(all).filter((k) => k.includes('price-stock-alert'))).toEqual(['snap:price-stock-alert-2:page']);
    expect(all.schedules).toEqual({ 'shop-reorder': { nextAt: 20 } });
    expect(all.consent).toEqual({ 'shop-reorder': { run: 'never' } });
    expect(all.queue).toEqual([]);
    expect((all.inbox as { id: string; status: string }[]).map((x) => [x.id, x.status])).toEqual([['i1', 'dismissed'], ['i2', 'open']]);
    expect(all.ledger).toHaveLength(1);                                    // history stays
    expect(chromeMock().alarms.clear).toHaveBeenCalledWith('recipe:price-stock-alert');
    expect(sentToSw()).toContain('SCHEDULES_CHANGED');
    expect(report.released).toEqual({ permissions: [], origins: ['https://shop.example/*'] });
    expect(report.removedKeys.sort()).toEqual(['bindings:price-stock-alert', 'pending:price-stock-alert', 'snap:price-stock-alert:page', 'store:price-stock-alert:last']);
  });
});

describe('ledger views', () => {
  const entries = [
    ledgerEntry('r1', 'page', { at: 1, level: 'code' }),
    ledgerEntry('r1', 'facts', { at: 2, level: 'L2', leftDevice: true, sentPreview: 'exact text' }),
    ledgerEntry('r2', 'page', { at: 5, level: 'L0' }),
    ledgerEntry('r3', 'order', { at: 3, level: 'L1', recipeId: 'shop-reorder', dryRun: true, verdict: 'fail' }),
  ];

  it('groups by run, newest first, and filters to what left the device', () => {
    const g = groupRuns(entries);
    expect(g.map((x) => [x.runId, x.entries.length, x.leftDevice, x.dryRun])).toEqual([['r2', 1, false, false], ['r3', 1, false, true], ['r1', 2, true, false]]);
    const left = leftDeviceOnly(g);
    expect(left.map((x) => x.runId)).toEqual(['r1']);
    expect(left[0]!.entries.map((e) => e.sentPreview)).toEqual(['exact text']);
  });

  it('summarizes the last run per recipe with its highest level', () => {
    expect(highestLevel([{ level: 'code' }, { level: 'L1' }, { level: 'skipped' }])).toBe('L1');
    expect(highestLevel([{ level: 'skipped' }])).toBeUndefined();
    expect(lastRuns(entries)).toEqual({
      'price-stock-alert': { runId: 'r2', at: 5, level: 'L0', failed: false, dryRun: false },
      'shop-reorder': { runId: 'r3', at: 3, level: 'L1', failed: true, dryRun: true },
    });
  });
});

describe('inbox helpers', () => {
  it('offers actions per kind', () => {
    expect(actionsFor({ kind: 'approval' }).map((a) => a.decision)).toEqual(['approve', 'reject']);
    expect(actionsFor({ kind: 'sign_in' }).map((a) => a.decision)).toEqual(['approve', 'retry', 'dismiss']);
    expect(actionsFor({ kind: 'pending_ai' }).map((a) => a.decision)).toEqual(['retry', 'reject']);
    expect(actionsFor({ kind: 'info' }).map((a) => a.label)).toEqual(['Mark as done']);
  });

  it('shows the open count on the toolbar icon', async () => {
    expect([badgeText(0), badgeText(3), badgeText(120)]).toEqual(['', '3', '99+']);
    await syncActionBadge(2);
    expect((chromeMock() as unknown as { action: { setBadgeText: ReturnType<typeof vi.fn> } }).action.setBadgeText).toHaveBeenCalledWith({ text: '2' });
  });

  it('heals through the configurer and saves the new binding', async () => {
    const old = { bindingId: 'product', status: 'stale' } as Binding;
    await chrome.storage.local.set({ installed: { 'price-stock-alert': { recipe: price() } }, 'bindings:price-stock-alert': { product: old } });
    const fresh = { ...old, status: 'ok' } as Binding;
    const heal = vi.fn(async () => ok(fresh));
    const configurer = { configure: vi.fn(), heal };
    expect(await healWith({ configurer }, 'price-stock-alert', 'product')).toEqual({ ok: true, message: 'Repaired' });
    expect((await chrome.storage.local.get('bindings:price-stock-alert'))['bindings:price-stock-alert']).toEqual({ product: fresh });
    heal.mockResolvedValueOnce(err({ code: 'TARGET_NOT_FOUND', message: 'still not found' }) as never);
    expect(await healWith({ configurer }, 'price-stock-alert', 'product')).toEqual({ ok: false, message: 'still not found' });
    expect((await healWith({ configurer: null, configurerReason: 'no AI here' }, 'x', 'y')).message).toBe('no AI here');
    expect((await healWith({ configurer }, 'gone', 'product')).ok).toBe(false);
  });

  it("Repair now uses the app's full heal (install inputs and pending re-locates) when it is wired", async () => {
    const runs = { start: vi.fn(), resume: vi.fn() };
    const configurer = { configure: vi.fn(), heal: vi.fn() };
    const heal = vi.fn(async () => ({ ok: true, via: 'pending', message: 'Repaired from recent runs' }));
    expect(await inboxDeps({ runs, configurer, heal }).heal('price-stock-alert', 'product')).toMatchObject({ ok: true, via: 'pending' });
    expect(heal).toHaveBeenCalledWith('price-stock-alert', 'product');
    expect(configurer.heal).not.toHaveBeenCalled();
    expect((await inboxDeps({ runs, configurer: null, configurerReason: 'no AI here' }).heal('x', 'y')).message).toBe('no AI here');
  });
});
