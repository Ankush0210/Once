// B5/B6: the dom and cdp tab drivers through the service worker and the real content script, in a fake
// browser over the demo-shop snapshots. E2E-06 and E2E-07 in unit form: shop-reorder dry run on v1, every
// target at L0, "would click Place order", nothing ordered.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCdpDriver } from '../src/drivers/cdp-driver';
import { createDomDriver, wireAction, wireWait } from '../src/drivers/dom-driver';
import { runWindowHandlers } from '../src/drivers/run-window';
import { chooseDriver } from '../src/run/deps';
import { startRun } from '../src/run/start-run';
import { local, session } from '../src/shared/storage';
import { attachedTabs, cdpHandlers, initCdp } from '../src/sw/cdp';
import { startRouter } from '../src/sw/router';
import { initTabs } from '../src/sw/tabs';
import { fakeBrowser, type FakeBrowser } from './runtime-world';
import { install, SHOP, shopRecipe, testEnv, v1Binding } from './runtime-fixtures';

let b: FakeBrowser;
let stop: () => void;

function world(o: Parameters<typeof fakeBrowser>[0] = {}) {
  b = fakeBrowser(o);
  stop = startRouter({ ...runWindowHandlers, ...cdpHandlers });
  initTabs();
  initCdp();
}
afterEach(() => stop?.());

describe('wire mapping', () => {
  it('maps runtime actions and waits to the content wire shapes', () => {
    expect(wireAction({ type: 'type', text: 'kettle', submit: true })).toEqual({ kind: 'type', text: 'kettle', submit: true });
    expect(wireAction({ type: 'press', key: 'Enter' })).toEqual({ kind: 'press', key: 'Enter' });
    expect(wireWait({ state: 'visible', locator: { css: '#a', role: 'button', name: 'A' } })).toEqual({ state: 'visible', css: '#a' });
    expect(wireWait({ state: 'hidden', locator: { css: '*', role: 'button', name: 'A' } })).toBe('poll');
    expect(wireWait({ state: 'url', pattern: '/cart' })).toEqual({ state: 'url', value: '/cart' });
    expect(wireWait({ state: 'text', text: 'Added' })).toEqual({ state: 'text', value: 'Added' });
    expect(wireWait({ state: 'stable', quietMs: 300 })).toEqual({ state: 'stable' });
  });
});

describe('dom driver (B5)', () => {
  beforeEach(() => world());

  it('opens, outlines, queries, acts and re-injects after a navigation', async () => {
    const d = createDomDriver();
    const { tabId } = await d.open(`${SHOP}`, { background: false });
    expect(await d.url(tabId)).toBe(SHOP);
    const o = await d.outline(tabId, 'interactive');
    expect(o.candidates.map((c) => c.name)).toContain('Search products');
    const [search] = await d.query(tabId, { css: '[data-testid="search-input"]', role: 'searchbox', name: 'Search products' });
    expect(search!.fingerprint.role).toBe('searchbox');
    expect(await d.act(tabId, search!, { type: 'type', text: 'kettle', submit: true })).toEqual({ ok: true, value: undefined });
    await b.settle();
    expect(await d.url(tabId)).toBe(`${SHOP}/search?q=kettle`);
    const injectedBefore = b.injections;
    const [link] = await d.query(tabId, { css: '[data-testid="result-link"]', role: 'link', name: 'Blue enamel kettle' });
    expect(link).toBeDefined();
    expect(b.injections).toBe(injectedBefore + 1);       // the new page got a fresh content script
    expect(await d.readText(tabId, { css: 'main h1' }, 'text')).toBeTruthy();
    expect(await d.readText(tabId, { css: '.does-not-exist' }, 'text')).toBeNull();
    expect(await d.waitFor(tabId, { state: 'url', pattern: 'q=kettle' }, 500)).toEqual({ ok: true, value: undefined });
    const miss = await d.waitFor(tabId, { state: 'visible', locator: { css: '*', role: 'button', name: 'Nope' } }, 150);
    expect(!miss.ok && miss.error.code).toBe('TIMEOUT');
    expect(await d.screenshot(tabId)).toMatchObject({ mime: 'image/png' });
    await d.close(tabId);
    expect(b.m.tabsById.has(tabId)).toBe(false);
  });

  it('opens background tabs in the minimized run window and tags them with the run', async () => {
    const d = createDomDriver({ runId: 'run_bg' });
    const { tabId } = await d.open(SHOP, { background: true });
    const win = b.m.windowsById.get(b.m.tabsById.get(tabId)!.windowId)!;
    expect(win.state).toBe('minimized');
    expect((await session.get('runTabs'))?.run_bg).toEqual([tabId]);
    expect(await d.screenshot(tabId)).toBeNull();        // not visible and no debugger permission
  });

  it('never types into a password field', async () => {
    const d = createDomDriver();
    const { tabId } = await d.open('http://localhost:5174/demo/portal/signin', { background: false });
    const [pw] = await d.query(tabId, { css: '#signin-password', role: 'textbox', name: 'Password' });
    const r = await d.act(tabId, pw!, { type: 'type', text: 'hunter2' });
    expect(!r.ok && r.error.code).toBe('PERMISSION_DENIED');
    expect((b.page(tabId).doc.querySelector('#signin-password') as HTMLInputElement).value).toBe('');
  });

  it('closestForm: fields of one form share its handle (run-time risk scopes Enter to it)', async () => {
    const d = createDomDriver();
    const { tabId } = await d.open('http://localhost:5174/demo/portal/signin', { background: false });
    const [pw] = await d.query(tabId, { css: '#signin-password' });
    const [user] = await d.query(tabId, { css: 'form input:not([type=password])' });
    const f1 = await d.closestForm!(tabId, pw!);
    expect(f1?.fingerprint.tag).toBe('form');
    expect((await d.closestForm!(tabId, user!))?.id).toBe(f1!.id);
    const [h1] = await d.query(tabId, { css: 'h1, h2' });
    expect(await d.closestForm!(tabId, h1!)).toBeNull();
  });
});

describe('E2E-06 (unit): shop-reorder dry run on Demo Shop v1 with the dom driver', () => {
  beforeEach(() => world());

  it('resolves every target at L0 and only records "would click Place order"', async () => {
    await install(shopRecipe(), { shopUrl: SHOP, items: ['kettle'] }, {}, { shop: await v1Binding() });
    const env = testEnv();
    const r = await startRun({ recipeId: 'shop-reorder', mode: 'foreground', dryRun: true }, env);
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('ok');
    expect(r.calls).toEqual({ L1: 0, L2: 0 });
    const ledger = (await local.get('ledger')) ?? [];
    const located = ledger.filter((e) => e.located).map((e) => e.located!.level);
    // One entry per step: the sequence item (its last target), cart and place order.
    expect(located.length).toBeGreaterThanOrEqual(3);
    expect(ledger.find((e) => e.stepId === 'find')).toMatchObject({ level: 'L0' });
    expect(new Set(located)).toEqual(new Set(['L0']));
    const order = ledger.find((e) => e.stepId === 'order')!;
    expect(order).toMatchObject({ dryRun: true, risk: 'commit' });
    expect(order.reason).toMatch(/would click.*Place order/i);
    expect(env.confirms).toEqual([]);
    expect(env.device.calls).toHaveLength(0);
    const tab = [...b.pages.values()].at(-1)!;
    expect(tab.url).toBe(`${SHOP}/checkout`);
    expect(tab.doc.body.textContent).not.toMatch(/order placed/i);
  });
});

describe('cdp driver (B6)', () => {
  it('falls back to dom without the debugger permission or the recipe permission', async () => {
    world();
    const recipe = shopRecipe({ permissions: ['act.sites', 'cloud.ai', 'act.driver.cdp'] });
    const inst = { recipe, hash: 'h', version: '1', inputs: {}, installedAt: 1, enabled: true, unattended: false, driver: 'cdp' as const };
    expect(await chooseDriver(inst)).toBe('dom');
    expect(await chooseDriver({ ...inst, recipe: shopRecipe() })).toBe('dom');
  });

  it('clicks with mouse events at the element, types with insertText and refuses password fields', async () => {
    world({ granted: ['debugger'] });
    const d = createCdpDriver();
    const { tabId } = await d.open(SHOP, { background: false });
    const [search] = await d.query(tabId, { css: '[data-testid="search-input"]', role: 'searchbox', name: 'Search products' });
    expect((await d.act(tabId, search!, { type: 'type', text: 'kettle', submit: true })).ok).toBe(true);
    const methods = b.cdp.map((c) => `${c.method}:${String(c.params.type ?? '')}`);
    expect(methods).toEqual(expect.arrayContaining(['Input.dispatchMouseEvent:mousePressed', 'Input.insertText:', 'Input.dispatchKeyEvent:keyDown']));
    await b.settle();
    expect(await d.url(tabId)).toBe(`${SHOP}/search?q=kettle`);
    expect(attachedTabs()).toEqual([tabId]);
    expect(await d.screenshot(tabId)).toMatchObject({ mime: 'image/png' });
    await d.release();
    expect(attachedTabs()).toEqual([]);

    const signin = await d.open('http://localhost:5174/demo/portal/signin', { background: false });
    const [pw] = await d.query(signin.tabId, { css: '#signin-password', role: 'textbox', name: 'Password' });
    const r = await d.act(signin.tabId, pw!, { type: 'type', text: 'hunter2' });
    expect(!r.ok && r.error.code).toBe('PERMISSION_DENIED');
    expect(b.cdp.some((c) => c.method === 'Input.insertText' && c.tabId === signin.tabId)).toBe(false);
  });

  const OVERLAY = 'http://localhost:5174/demo/overlay';
  const overlayPage = `<html><head><title>Overlay</title></head><body><main>
    <button id="ok"><span id="icon">+</span> Add</button>
    <div id="modal"><button id="buy">Place order</button></div>
    <form><label for="q">Note</label><input id="q" name="q"><label for="pw">Password</label><input id="pw" type="password"></form>
  </main></body></html>`;
  const mouseEvents = () => b.cdp.filter((c) => c.method === 'Input.dispatchMouseEvent');

  it('hit-tests before a real click: an element on top fails the step and nothing is clicked', async () => {
    world({ granted: ['debugger'], pages: { [OVERLAY]: overlayPage } });
    const d = createCdpDriver();
    const { tabId } = await d.open(OVERLAY, { background: false });
    const doc = b.page(tabId).doc;
    let bought = 0;
    doc.querySelector('#buy')!.addEventListener('click', () => bought++);
    b.hitTest = (p) => p.doc.querySelector('#buy');              // a transparent "Place order" sits over "Add"
    const [add] = await d.query(tabId, { css: '#ok', role: 'button', name: '+ Add' });
    const r = await d.act(tabId, add!, { type: 'click' });
    expect(r).toMatchObject({ ok: false, error: { code: 'STEP_FAILED', message: expect.stringMatching(/Place order.*on top/) } });
    expect(mouseEvents()).toEqual([]);
    expect(bought).toBe(0);

    b.hitTest = () => null;                                       // nothing at that point (off screen)
    expect(await d.act(tabId, add!, { type: 'click' })).toMatchObject({ ok: false, error: { code: 'STEP_FAILED' } });
    expect(mouseEvents()).toEqual([]);

    let added = 0;
    doc.querySelector('#ok')!.addEventListener('click', () => added++);
    b.hitTest = (p) => p.doc.querySelector('#icon');             // a child of the target is fine
    expect((await d.act(tabId, add!, { type: 'click' })).ok).toBe(true);
    expect(added).toBe(1);
    expect(mouseEvents().length).toBeGreaterThan(0);
    await d.release();
  });

  it('inserts text only while the target holds the focus, never into a secret field it moved to', async () => {
    world({ granted: ['debugger'], pages: { [OVERLAY]: overlayPage } });
    const d = createCdpDriver();
    const { tabId } = await d.open(OVERLAY, { background: false });
    const doc = b.page(tabId).doc;
    const pw = doc.querySelector<HTMLInputElement>('#pw')!;
    doc.querySelector('#q')!.addEventListener('focus', () => pw.focus());   // the page moves the focus to the password
    const [q] = await d.query(tabId, { css: '#q', role: 'textbox', name: 'Note' });
    for (const clear of [false, true]) {
      const r = await d.act(tabId, q!, { type: 'type', text: 'hunter2', clear });
      expect(r).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    }
    expect(b.cdp.some((c) => c.method === 'Input.insertText')).toBe(false);
    expect(pw.value).toBe('');

    const other = doc.querySelector<HTMLInputElement>('#ok')!;
    const q2 = doc.querySelector<HTMLInputElement>('#q')!;
    const fresh = q2.cloneNode() as HTMLInputElement;              // drop the focus thief
    q2.replaceWith(fresh);
    fresh.addEventListener('focus', () => other.focus());         // focus moves to a non-secret element
    const [q3] = await d.query(tabId, { css: '#q', role: 'textbox', name: 'Note' });
    const r = await d.act(tabId, q3!, { type: 'type', text: 'hello', clear: false });
    expect(r).toMatchObject({ ok: false, error: { code: 'STEP_FAILED', message: expect.stringMatching(/focus/) } });
    expect(b.cdp.some((c) => c.method === 'Input.insertText')).toBe(false);
    await d.release();
  });

  it('E2E-07 (unit): the same dry run with driver cdp, all at L0, detached at the end', async () => {
    world({ granted: ['debugger'] });
    const recipe = shopRecipe({ permissions: ['act.sites', 'cloud.ai', 'act.driver.cdp'] });
    await install(recipe, { shopUrl: SHOP, items: ['kettle'] }, { driver: 'cdp' }, { shop: await v1Binding() });
    const r = await startRun({ recipeId: 'shop-reorder', mode: 'foreground', dryRun: true }, testEnv());
    expect(r.error).toBeUndefined();
    expect(r.status).toBe('ok');
    const ledger = (await local.get('ledger')) ?? [];
    expect(new Set(ledger.filter((e) => e.located).map((e) => e.located!.level))).toEqual(new Set(['L0']));
    expect(ledger.find((e) => e.stepId === 'order')!.reason).toMatch(/would click/i);
    expect(b.cdp.some((c) => c.method === 'Input.dispatchMouseEvent')).toBe(true);
    expect(attachedTabs()).toEqual([]);
  });
});
