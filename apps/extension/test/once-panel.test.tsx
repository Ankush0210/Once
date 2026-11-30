// The Once app in the side panel: what the cloud may get (gates, the consent dialog, "Review what will be sent"),
// moving automations in from the web page, schedules through the service worker, site access from the panel's
// click, and its deps (page reads through the service worker, notifications, the dev log).
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAIClient, type BuiltPrompt } from '@once/ai';
import { ok } from '@once/spec';
import type { AppDeps } from '@hybrid/app-deps';
import { catalogItem } from '@hybrid/catalog';
import { loadInstalls, loadLedger, saveInstalls } from '@hybrid/storage';
import { askWhere } from '@hybrid/site-bridge';
import { picksFor, PRODUCT_URL } from '@hybrid/testing';
import { on } from '../src/shared/messages';
import { local, session } from '../src/shared/storage';
import { createConsentLayer } from '../src/once/ConsentLayer';
import { extensionDeps, panelSites } from '../src/once/deps';
import { consentedCloud, unattendedCloud, watchedDevice } from '../src/once/gates';
import { acceptImports, checkImport } from '../src/once/import';
import { ImportConfirm } from '../src/once/ImportConfirm';
import { NeedsYou, onlySent, usePendingFlags, type PanelCtx } from '../src/once/NeedsYou';
import { IMPORT_TTL_MS } from '../src/once/import-schema';
import { addPending, loadPending } from '../src/once/pending';
import { extensionSchedules } from '../src/once/schedules';
import { onceHandlers } from '../src/sw/once';
import { chromeMock } from './chrome-mock';
import { changeEvents, memoryKV, pricedWorld, resetHybrid } from './once-fixtures';
import { byText, click, flush, mount, type Mounted } from './studio-b-fixtures';

let view: Mounted | undefined;
const stops: (() => void)[] = [];
beforeEach(() => { memoryKV(); });
afterEach(() => { view?.unmount(); view = undefined; stops.splice(0).forEach((s) => s()); document.body.innerHTML = ''; resetHybrid(); });

const prompt = (userText: string): BuiltPrompt => ({ text: `Task\n${userText}`, userText, estTokens: 1 });
const SCHEMA = { type: 'object', properties: {} } as never;

describe('gates', () => {
  it('the unattended cloud is never available, never sends, and says a run wanted it', async () => {
    const c = unattendedCloud();
    expect(c.wanted).toBe(false);
    expect(await c.available()).toBe(false);
    expect(c.wanted).toBe(true);
    expect(await c.generate(prompt('x'), SCHEMA)).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE' } });
  });

  it('the watched device notes when Nano was not there', async () => {
    const fake = new FakeAIClient('L1', []);
    const d = watchedDevice(fake);
    expect(await d.available()).toBe(true);
    expect(d.askedUnavailable).toBe(false);
    fake.setAvailable(false);
    await d.available();
    expect(d.askedUnavailable).toBe(true);
  });

  it('the consented cloud sends only text the person OK\'d, once, and says what was declined', async () => {
    const fake = new FakeAIClient('L2', [{ json: { a: 1 } }]);
    const asked: string[] = [];
    let yes = true;
    const g = consentedCloud(fake, async ({ preview }) => { asked.push(preview); return yes; });
    // OK'd through the run's own confirmCloud: sent without asking twice.
    expect(await g.confirm({ preview: 'page lines', reason: 'r' })).toBe(true);
    await g.cloud.generate(prompt('page lines'), SCHEMA);
    expect(asked).toEqual(['page lines']);
    // Not asked yet: shown first, exactly.
    yes = false;
    expect(await g.cloud.generate(prompt('other lines'), SCHEMA)).toMatchObject({ ok: false, error: { code: 'CONSENT_DECLINED' } });
    expect(asked).toEqual(['page lines', 'other lines']);
    expect(fake.calls.map((c) => c.prompt.userText)).toEqual(['page lines']);
    expect(g.sent).toEqual(['page lines']);
    expect(g.declined).toBe(1);
  });

  it('the ledger keeps only what was sent', () => {
    const e = { id: 'run-1', at: 1, installId: 'i', automation: 'a', step: 'heal', level: 'L2' as const, ms: 1, ok: false, result: 'r', reason: 'x', calls: { L1: 1, L2: 1 }, sent: 'declined text' };
    expect(onlySent(e, [], 0)).toBe(e);
    const fixed = onlySent(e, [], 1);
    expect(fixed).toMatchObject({ level: 'L1', calls: { L1: 1, L2: 0 } });
    expect(fixed.sent).toBeUndefined();
  });
});

describe('ConsentLayer', () => {
  it('shows exactly what will be sent, one question at a time, and a question nobody answers is a no', async () => {
    const layer = createConsentLayer(300);
    view = await mount(<layer.Layer />);
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    await act(async () => {
      first = layer.ask({ preview: 'Page: Kettle\nc1: $24.99', reason: 'Find the price again.' });
      second = layer.ask({ preview: 'second', reason: 'r2' });
    });
    expect(document.body.textContent).toContain('Find the price again.');
    expect(document.body.textContent).toContain('$24.99');
    expect(document.body.textContent).not.toContain('r2');
    await click(byText(document.body, 'Send'));
    expect(await first).toBe(true);
    expect(document.body.textContent).toContain('r2');
    expect(await second).toBe(false);
    await flush();
    expect(document.body.textContent).not.toContain('r2');
  });

  it('says how long the question stays open', async () => {
    let t = 1_000_000;
    const layer = createConsentLayer(120_000, () => t);
    view = await mount(<layer.Layer />);
    await act(async () => { void layer.ask({ preview: 'p', reason: 'r' }); });
    expect(document.body.textContent).toContain('Closes in 2:00 if you don\'t answer, and then nothing is sent.');
    t += 61_000;
    await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
    expect(document.body.textContent).toContain('Closes in 0:59');
    layer.declineAll();
  });

  it('declineAll answers every open question no (the panel closed)', async () => {
    const layer = createConsentLayer();
    const q = layer.ask({ preview: 'p', reason: 'r' });
    layer.declineAll();
    expect(await q).toBe(false);
  });
});

describe('NeedsYou: "Review what will be sent"', () => {
  async function waiting(answer: boolean) {
    const { w, inst } = await pricedWorld({ allowCloud: true, paused: true });
    w.state.layout = 'v2';
    w.device.setAvailable(false);
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'Available now') }]);
    const before = w.cloud.calls.length;
    saveInstalls([inst]);
    addPending({ id: inst.id, kind: 'cloud', at: 1, reason: 'needs cloud help', pausedByOnce: true });
    const asked: string[] = [];
    const patch = vi.fn();
    const toast = vi.fn();
    const panel: PanelCtx = {
      deps: w.deps as unknown as AppDeps, notify: vi.fn(),
      ask: async ({ preview }) => { asked.push(preview); return answer; },
      env: { ctx: 'panel', deps: { ...w.deps, notify: vi.fn() }, kv: { refresh: async () => {}, flushed: async () => {} }, lock: async () => true, unlock: async () => {} },
    };
    view = await mount(<NeedsYou installs={[inst]} patch={patch} toast={toast} runNow={() => {}} panel={panel} />);
    await click(byText(view.el, 'Review what will be sent for Price drop alert'));
    await flush();
    return { w, inst, asked, patch, toast, sentCalls: () => w.cloud.calls.slice(before) };
  }

  it('on yes: shows the exact text first, sends that, logs it, and resumes the install', async () => {
    const r = await waiting(true);
    expect(r.asked).toHaveLength(1);
    expect(r.sentCalls().map((c) => c.prompt.userText)).toEqual(r.asked);
    const entry = loadLedger().at(-1)!;
    expect(entry).toMatchObject({ ok: true, level: 'L2', calls: { L2: 1 }, sent: r.asked[0] });
    expect(loadPending()).toEqual([]);
    expect(r.patch).toHaveBeenCalledWith(r.inst.id, { paused: false });
    expect(loadInstalls()[0]!.state.binding?.healedAt).toBeDefined();
  });

  it('on no: nothing is sent, the ledger says so, and it stays paused and waiting', async () => {
    const r = await waiting(false);
    expect(r.asked).toHaveLength(1);
    expect(r.sentCalls()).toEqual([]);
    const entry = loadLedger().at(-1)!;
    expect(entry).toMatchObject({ ok: false, calls: { L2: 0 } });
    expect(entry.sent).toBeUndefined();
    expect(loadPending()).toHaveLength(1);
    expect(r.patch).not.toHaveBeenCalled();
    expect(r.toast).toHaveBeenCalledWith('warn', expect.stringMatching(/nothing was sent/));
  });

  const quietPanel = () => ({ deps: {}, notify: vi.fn(), ask: vi.fn(), env: {} } as unknown as PanelCtx);

  it('says why it waits, looks like a warning, and names the automation on each button', async () => {
    const { inst } = await pricedWorld({ allowCloud: true, paused: true });
    addPending({ id: inst.id, kind: 'cloud', at: 1, reason: 'Gemini Nano is not available → cloud AI is not available', pausedByOnce: true });
    view = await mount(<NeedsYou installs={[inst]} patch={vi.fn()} toast={vi.fn()} runNow={() => {}} panel={quietPanel()} />);
    expect(view.el.querySelector('section')!.className).toBe('o-strip o-strip--warn');
    expect(view.el.textContent).toContain('Why: Gemini Nano is not available → cloud AI is not available');
    expect(view.el.textContent).not.toContain('Gemini Nano could not do it');
    expect(byText(view.el, 'Review what will be sent for Price drop alert')).toBeDefined();
  });

  it('resuming it from its card ends the wait; so does a run of it that worked, which also lifts Once\'s pause', async () => {
    const { inst } = await pricedWorld({ allowCloud: true, paused: true });
    addPending({ id: inst.id, kind: 'cloud', at: 100, reason: 'r', pausedByOnce: true });
    const patch = vi.fn();
    const ui = (i: typeof inst) => <NeedsYou installs={[i]} patch={patch} toast={vi.fn()} runNow={() => {}} panel={quietPanel()} />;
    view = await mount(ui(inst));
    expect(loadPending()).toHaveLength(1); // still paused: still waiting
    await act(async () => { view!.root.render(ui({ ...inst, paused: false })); });
    expect(loadPending()).toEqual([]);
    expect(view.el.textContent).toBe('');
    expect(patch).not.toHaveBeenCalled();

    addPending({ id: inst.id, kind: 'cloud', at: 100, reason: 'r', pausedByOnce: true });
    await act(async () => { view!.root.render(ui({ ...inst, state: { ...inst.state, last: { at: 200, ok: true, level: 'L2', result: '$24.99: below $30' } } })); });
    expect(loadPending()).toEqual([]);
    expect(patch).toHaveBeenCalledWith(inst.id, { paused: false });
  });

  it('shows installs waiting for Gemini Nano, runs them on open, and their cards say so', async () => {
    const { inst } = await pricedWorld();
    addPending({ id: inst.id, kind: 'nano', at: 1, reason: 'no Nano offscreen' });
    addPending({ id: 'inst-other', kind: 'cloud', at: 1, reason: 'r', pausedByOnce: true });
    let release!: () => void;
    const lock = vi.fn(() => new Promise<boolean>((r) => { release = () => r(false); }));
    const panel = { ...quietPanel(), env: { lock } } as unknown as PanelCtx;
    view = await mount(<NeedsYou installs={[inst]} patch={vi.fn()} toast={vi.fn()} runNow={() => {}} panel={panel} />);
    expect(view.el.querySelector('section')!.className).toBe('o-strip');
    expect(view.el.textContent).toContain('Waiting for Gemini Nano');
    expect(view.el.textContent).toContain('runs while this panel is open');
    expect(view.el.textContent).toContain('Running…');
    expect(lock).toHaveBeenCalledWith(inst.id);
    await act(async () => { release(); });
    await flush();
    expect(view.el.textContent).not.toContain('Running…');

    let flags: ReturnType<typeof usePendingFlags> = {};
    const Probe = () => { flags = usePendingFlags(); return null; };
    const probe = await mount(<Probe />);
    expect(flags).toEqual({
      [inst.id]: { text: 'Waits for Gemini Nano', tone: 'neutral' },
      'inst-other': { text: 'Needs your OK', tone: 'warn', needsYou: true },
    });
    probe.unmount();
  });

  it('"Turn off cloud help" resumes it without the cloud', async () => {
    const { inst } = await pricedWorld({ allowCloud: true, paused: true });
    addPending({ id: inst.id, kind: 'cloud', at: 1, reason: 'r', pausedByOnce: true });
    const patch = vi.fn();
    const panel = { deps: {}, notify: vi.fn(), ask: vi.fn(), env: {} } as unknown as PanelCtx;
    view = await mount(<NeedsYou installs={[inst]} patch={patch} toast={vi.fn()} runNow={() => {}} panel={panel} />);
    await click(byText(view.el, 'Turn off cloud help for Price drop alert'));
    expect(patch).toHaveBeenCalledWith(inst.id, { allowCloud: false, paused: false });
    expect(loadPending()).toEqual([]);
    expect(view.el.textContent).toBe('');
  });
});

describe('moving automations in from the web page', () => {
  const PAGE = 'http://localhost:5173';
  const raw = (over: Record<string, unknown> = {}) => ({
    id: 'inst-a', catalogId: 'price-drop', title: 'Price drop alert', fields: { url: `${PAGE}/demo-pages/product`, target: 30, every: 2 },
    allowCloud: false, paused: false, createdAt: 1, state: {}, ...over,
  });

  it('checks each against the catalog, its form, the locator schema and the recipe validator', () => {
    const good = checkImport(raw({ fields: { url: `${PAGE}/demo-pages/product`, target: '30', every: 2, extra: 'dropped' } }), true);
    expect(good.ok && good.inst.fields).toEqual({ url: `${PAGE}/demo-pages/product`, target: 30, every: 2 });
    expect(checkImport(raw({ catalogId: 'no-such-item' }), true)).toMatchObject({ ok: false, why: expect.stringMatching(/does not have/) });
    expect(checkImport(raw({ fields: { url: 'ftp://x', target: 30, every: 2 } }), true)).toMatchObject({ ok: false });
    expect(checkImport(raw({ state: { binding: { url: 'u', priceLocator: { css: '' }, sampleText: 's', sampleNear: '', createdBy: 'L2', at: 1 } } }), true))
      .toMatchObject({ ok: false, why: 'its saved price rule is not valid' });
    expect(checkImport(raw({ catalogId: 'custom', recipe: { id: 'x' } }), true)).toMatchObject({ ok: false, why: 'its recipe did not pass the checks' });
    expect(checkImport({ title: 'Odd' }, true)).toMatchObject({ ok: false, title: 'Odd' });
  });

  it('keeps the store listing a custom install came from, so it keeps its tag and its run receipts', () => {
    const listing = { id: 'bill-due-date', version: '1.0.0', authorName: 'Demo Creator One', price: { amount: 0, currency: 'USD' } };
    const recipe = catalogItem('bill-reminder')!.recipe;
    const got = checkImport(raw({ catalogId: 'custom', title: 'Bill to reminder', fields: {}, recipe, listing }), true);
    expect(got).toMatchObject({ ok: true, inst: { catalogId: 'custom', listing } });
    expect(checkImport(raw(), true)).not.toHaveProperty('inst.listing');
    expect(checkImport(raw({ listing: { ...listing, id: 'Not An Id' } }), true)).toMatchObject({ ok: false });
  });

  it('adds new ones and replaces existing ones as a new config revision', () => {
    const first = checkImport(raw(), true);
    if (!first.ok) throw new Error(first.why);
    saveInstalls([{ ...first.inst, configRev: 2, allowCloud: true }]);
    const a = checkImport(raw({ paused: true }), true);
    const b = checkImport(raw({ id: 'inst-b' }), true);
    acceptImports([a, b].flatMap((c) => (c.ok ? [c.inst] : [])));
    expect(loadInstalls().map((i) => [i.id, i.configRev, i.paused, i.allowCloud])).toEqual([['inst-a', 3, true, false], ['inst-b', undefined, false, false]]);
  });

  it('the panel asks first; yes saves and tells the web page, cancel saves nothing', async () => {
    changeEvents();
    await session.set('hyImport', { id: 'x', origin: PAGE, installs: [raw(), raw({ id: 'inst-bad', catalogId: 'nope', title: 'Mystery' })], at: Date.now(), state: 'waiting' });
    const flushed = vi.fn(async () => {});
    view = await mount(<ImportConfirm flushed={flushed} />);
    await flush();
    expect(document.body.textContent).toContain('Add 1 automation to Once?');
    expect(document.body.textContent).toContain('Mystery: this extension does not have that automation.');
    expect(loadInstalls()).toEqual([]);
    await click(byText(document.body, 'Add 1 to Once'));
    expect(loadInstalls().map((i) => i.id)).toEqual(['inst-a']);
    expect(flushed).toHaveBeenCalled();
    expect((await session.get('hyImport'))?.state).toBe('done');
    expect(document.body.textContent).not.toContain('Add 1 automation');

    await session.set('hyImport', { id: 'y', origin: PAGE, installs: [raw({ id: 'inst-c' })], at: Date.now(), state: 'waiting' });
    await flush();
    await click(byText(document.body, 'Cancel'));
    expect(loadInstalls().map((i) => i.id)).toEqual(['inst-a']);
    expect((await session.get('hyImport'))?.state).toBe('cancelled');
  });
});

describe('the "Add to Once?" question expires with the web page\'s wait', () => {
  const PAGE = 'http://localhost:5173';
  const one = { id: 'inst-a', catalogId: 'price-drop', title: 'Price drop alert', fields: { url: `${PAGE}/demo-pages/product`, target: 30, every: 2 }, allowCloud: false, paused: false, createdAt: 1, state: {} };

  it('closes by itself at the TTL, saying so', async () => {
    changeEvents();
    await session.set('hyImport', { id: 'x', origin: PAGE, installs: [one], at: Date.now() - IMPORT_TTL_MS + 50, state: 'waiting' });
    view = await mount(<ImportConfirm flushed={async () => {}} />);
    await flush();
    expect(document.body.textContent).toContain('Add 1 automation to Once?');
    await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
    expect(document.body.textContent).not.toContain('Add 1 automation to Once?');
    expect(document.body.textContent).toContain('This request expired');
    await click(byText(document.body, 'Close'));
    expect(document.body.textContent).not.toContain('This request expired');
    expect(loadInstalls()).toEqual([]);
  });

  it('a yes after the TTL saves nothing', async () => {
    changeEvents();
    let t = Date.now();
    await session.set('hyImport', { id: 'x', origin: PAGE, installs: [one], at: t, state: 'waiting' });
    const flushed = vi.fn(async () => {});
    view = await mount(<ImportConfirm flushed={flushed} now={() => t} />);
    await flush();
    t += IMPORT_TTL_MS + 1;
    await click(byText(document.body, 'Add 1 to Once'));
    expect(loadInstalls()).toEqual([]);
    expect(flushed).not.toHaveBeenCalled();
    expect((await session.get('hyImport'))?.state).toBe('waiting');
    expect(document.body.textContent).toContain('This request expired');
  });

  it('a yes to a request that was replaced meanwhile saves nothing', async () => {
    changeEvents();
    await session.set('hyImport', { id: 'x', origin: PAGE, installs: [one], at: Date.now(), state: 'waiting' });
    view = await mount(<ImportConfirm flushed={async () => {}} />);
    await flush();
    // Another context saw it end (not through this page's change events).
    chromeMock().storage.session.data.hyImport = { id: 'y', origin: PAGE, installs: [], at: Date.now(), state: 'waiting' };
    await click(byText(document.body, 'Add 1 to Once'));
    expect(loadInstalls()).toEqual([]);
  });
});

describe('extensionSchedules', () => {
  it('sends what is wanted once, shows the service worker\'s countdowns, and runs now under the lock', async () => {
    changeEvents();
    stops.push(on('sw', onceHandlers));
    let release!: () => void;
    const task = vi.fn(() => new Promise<void>((r) => { release = r; }));
    const s = extensionSchedules(task);
    const seen = vi.fn();
    s.subscribe(seen);
    s.sync([{ id: 'inst-a', everyMs: 120_000, paused: false }]);
    s.sync([{ id: 'inst-a', everyMs: 120_000, paused: false }]);
    await vi.waitFor(async () => expect(await local.get('hySchedules')).toBeDefined());
    expect(chromeMock().alarms.create).toHaveBeenCalledTimes(1);
    expect(s.info()['inst-a']).toMatchObject({ nextAt: expect.any(Number), running: false });
    expect(seen).toHaveBeenCalled();
    const first = s.runNow('inst-a');
    await vi.waitFor(() => expect(task).toHaveBeenCalledOnce());
    expect(s.info()['inst-a']!.running).toBe(true);
    await s.runNow('inst-a'); // already running: ignored
    expect(task).toHaveBeenCalledOnce();
    release();
    await first;
    await vi.waitFor(async () => expect((await local.get('hySchedules'))!['inst-a']!.lastRunAt).toBeDefined());
    s.stop();
  });
});

describe('panelSites', () => {
  it('asks Chrome from the click itself, then remembers the page as allowed', async () => {
    const perms = { contains: vi.fn(async () => false), request: vi.fn(async () => true) };
    const sites = panelSites(async (url) => ({ kind: 'needs', url, host: 'shop.example' }), false, () => perms as never);
    expect(await sites.check('https://shop.example/p/1')).toMatchObject({ kind: 'needs' });
    const asked = sites.ask('https://shop.example/p/1');
    expect(perms.request).toHaveBeenCalledWith({ origins: ['https://shop.example/*'] }); // before any await
    expect(await asked).toBe(true);
    expect((await local.get('readSites'))?.['https://shop.example/*']).toEqual({ urls: ['https://shop.example/p/1'], onlyHere: true });
    expect(await sites.ask('http://shop.example/p/1')).toBe(false);
    // Shared copy says where the person answers: Chrome's own prompt here, not a Once window.
    expect(sites.prompt).toBe('chrome');
    expect(askWhere(sites)).toBe("in Chrome's prompt");
    expect(askWhere(undefined)).toBe('in the Once window');
  });
});

describe('extensionDeps', () => {
  it('reads other sites through the service worker, with the same per-page OK', async () => {
    stops.push(on('sw', onceHandlers));
    (chrome as unknown as { permissions: unknown }).permissions = { contains: vi.fn(async () => false) };
    const deps = extensionDeps('offscreen', undefined, { dev: false });
    await expect(deps.readPage!('https://shop.example/p/1')).rejects.toThrow('Once needs your OK to read shop.example');
    expect(deps.sites).toBeUndefined(); // only the panel can ask
    expect(await deps.cloud.available()).toBe(false);
  });

  it('dev builds read the local demo pages directly and post each run to the dev log; release builds do neither', async () => {
    const http = vi.fn(async () => new Response('<html><body>$24.99</body></html>', { status: 200 }));
    const dev = extensionDeps('panel', undefined, { dev: true, fetch: http as never });
    dev.log!({ type: 'ledger', id: 'run-1', at: 5 });
    expect(http).toHaveBeenCalledWith('http://localhost:5173/__hybrid-log', expect.objectContaining({ method: 'POST' }));
    const body = JSON.parse((http.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ type: 'ledger', id: 'run-1', at: 5, source: 'extension-panel' });
    expect(dev.renders!(PRODUCT_URL)).toBe(false); // the demo page is "same site" here
    const rel = extensionDeps('panel', undefined, { dev: false, fetch: http as never });
    expect(rel.log).toBeUndefined();
    expect(rel.snapshot).toBeUndefined();
    expect(rel.demo).toBeUndefined(); // no demo controls in a release build
  });

  it('notifications go to the service worker, with only an http(s) link', async () => {
    const got = vi.fn(() => ok(undefined));
    stops.push(on('sw', { NOTIFY: got }));
    const deps = extensionDeps('panel', undefined, { dev: false });
    expect(deps.notifications!.permission()).toBe('granted');
    deps.notifications!.show('Price dropped', 'now $19', 'javascript:alert(1)');
    await vi.waitFor(() => expect(got).toHaveBeenCalled());
    expect((got.mock.calls[0] as unknown as [Record<string, unknown>])[0]).toEqual({ t: 'NOTIFY', title: 'Price dropped', body: 'now $19' });
  });
});
