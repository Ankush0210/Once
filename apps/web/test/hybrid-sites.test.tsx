// @vitest-environment happy-dom
// Reading pages on other sites through the Once extension (READ_PAGE), with the person's OK per site (ASK_SITE,
// HAS_SITE). Invented hosts and pages only; the extension is a fake runtime.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeDemoPageState } from '../../demo-apps/server/pages';
import { App } from '../src/hybrid/App';
import type { AppDeps } from '../src/hybrid/app-deps';
import { createSiteBridge, DEV_EXTENSION_ID, extensionIdFrom, type SiteAccess } from '../src/hybrid/site-bridge';
import { demoWorld, memoryStorage, picksFor } from '../src/hybrid/testing';
import type { ExternalRuntime } from '../src/extension';

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const PAGE_ORIGIN = 'http://localhost:5173';
const OTHER = 'https://shop.example/item/42';
const SITE = 'https://shop.example/*';

/** A fake extension behind chrome.runtime.sendMessage: answers like sw/read-page.ts. */
function fakeExtension(opts: { granted?: boolean; html?: string; status?: number; reply?: (m: { t: string }) => unknown } = {}) {
  const sent: { id: string; msg: { t: string; url?: string; origin?: string } }[] = [];
  let granted = opts.granted ?? true;
  const rt: ExternalRuntime = {
    sendMessage(id, msg, cb) {
      const m = msg as { t: string; url?: string; origin?: string };
      sent.push({ id, msg: m });
      const custom = opts.reply?.(m);
      setTimeout(() => {
        if (custom !== undefined) return cb(custom);
        if (m.t === 'HAS_SITE') return cb({ ok: true, granted });
        if (m.t === 'ASK_SITE') return cb(granted ? { ok: true, granted: true } : { ok: true, granted: false, opened: true });
        if (!granted) return cb({ ok: false, error: 'needs-permission', message: 'Once needs your OK to read shop.example.', origin: SITE });
        cb({ ok: true, status: opts.status ?? 200, finalUrl: m.url, html: opts.html ?? '<html><body>₹1,299</body></html>' });
      }, 0);
    },
  };
  return { rt, sent, grant: () => { granted = true; } };
}

function bridge(ext: ReturnType<typeof fakeExtension> | undefined) {
  const same = vi.fn(async (url: string) => `same:${url}`);
  const b = createSiteBridge({ extensionId: EXT, pageOrigin: PAGE_ORIGIN, fetchSame: same, runtime: () => ext?.rt, pollMs: 5, askTimeoutMs: 200, readTimeoutMs: 100 });
  return { ...b, same };
}

describe('extensionIdFrom', () => {
  it('prefers VITE_EXTENSION_ID; in dev takes ?ext=<id>, else the dev build\'s fixed id', () => {
    expect(extensionIdFrom(EXT, false, '')).toBe(EXT);
    expect(extensionIdFrom(undefined, false, `?ext=${EXT}`)).toBeUndefined(); // release builds ignore the query
    expect(extensionIdFrom(undefined, true, `?ext=${EXT}`)).toBe(EXT);
    expect(extensionIdFrom(undefined, true, '')).toBe(DEV_EXTENSION_ID);
    expect(extensionIdFrom(undefined, true, '?ext=not-an-id')).toBe(DEV_EXTENSION_ID);
    expect(extensionIdFrom('bad', true, '')).toBeUndefined();
  });

  it('the fixed dev id is the one Chrome derives from the dev build\'s public key', async () => {
    const { DEV_EXTENSION_KEY, DEV_EXTENSION_ID: fromKey } = await import('../../extension/dev-key');
    const der = Uint8Array.from(atob(DEV_EXTENSION_KEY), (c) => c.charCodeAt(0));
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', der)), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    const id = [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
    expect(id).toBe(fromKey);
    expect(DEV_EXTENSION_ID).toBe(fromKey);
  });
});

describe('fetchPage routing', () => {
  it('reads same-origin pages directly and never asks the extension', async () => {
    const ext = fakeExtension();
    const b = bridge(ext);
    expect(await b.fetchPage(`${PAGE_ORIGIN}/demo-pages/product`)).toBe(`same:${PAGE_ORIGIN}/demo-pages/product`);
    expect(ext.sent).toEqual([]);
  });

  it('reads other sites through the extension with READ_PAGE and returns the HTML and final address', async () => {
    const ext = fakeExtension();
    const b = bridge(ext);
    expect(await b.fetchPage(OTHER)).toBe('<html><body>₹1,299</body></html>');
    expect(ext.sent).toEqual([{ id: EXT, msg: { t: 'READ_PAGE', url: OTHER } }]);
    expect(await b.readPage(OTHER)).toMatchObject({ finalUrl: OTHER });
    expect(b.same).not.toHaveBeenCalled();
  });

  it('without the extension says how to install it', async () => {
    await expect(bridge(undefined).fetchPage(OTHER)).rejects.toThrow(/not letting this page talk to the Once extension/);
    const noId = createSiteBridge({ extensionId: undefined, pageOrigin: PAGE_ORIGIN, fetchSame: async () => '', runtime: () => fakeExtension().rt });
    await expect(noId.fetchPage(OTHER)).rejects.toThrow(/does not know the Once extension's id yet.*\?ext=<id>/);
    const missing: ExternalRuntime = { sendMessage(_i, _m, cb) { missing.lastError = { message: 'Could not establish connection.' }; cb(undefined); } };
    const b = createSiteBridge({ extensionId: EXT, pageOrigin: PAGE_ORIGIN, fetchSame: async () => '', runtime: () => missing });
    await expect(b.fetchPage(OTHER)).rejects.toThrow(/did not answer \(Could not establish connection\.\).*id matches/);
  });

  it('names the site when the person has not allowed it yet', async () => {
    await expect(bridge(fakeExtension({ granted: false })).fetchPage(OTHER)).rejects.toThrow('Once needs your OK to read shop.example');
  });

  it('passes the extension’s readable errors on and judges the status', async () => {
    const blocked = fakeExtension({ reply: (m) => (m.t === 'READ_PAGE' ? { ok: false, error: 'blocked', message: 'shop.example showed a check for robots instead of the page.' } : undefined) });
    await expect(bridge(blocked).fetchPage(OTHER)).rejects.toThrow('shop.example showed a check for robots instead of the page');
    await expect(bridge(fakeExtension({ status: 503 })).fetchPage(OTHER)).rejects.toThrow('the server answered 503');
    const junk = fakeExtension({ reply: () => ({ ok: true, html: 42 }) });
    await expect(bridge(junk).fetchPage(OTHER)).rejects.toThrow(/unexpected answer/);
    const silent: ExternalRuntime = { sendMessage() {} };
    const b = createSiteBridge({ extensionId: EXT, pageOrigin: PAGE_ORIGIN, fetchSame: async () => '', runtime: () => silent, readTimeoutMs: 20 });
    await expect(b.fetchPage(OTHER)).rejects.toThrow(/did not answer/);
  });

  it('refuses addresses that are not web pages', async () => {
    await expect(bridge(fakeExtension()).fetchPage('not a url')).rejects.toThrow(/not a web address/);
  });
});

describe('sites.check and sites.ask', () => {
  it('check: same origin is fine; another site is fine once allowed, else names it', async () => {
    expect(await bridge(fakeExtension({ granted: false })).sites.check(`${PAGE_ORIGIN}/demo-pages/product`)).toEqual({ kind: 'ok' });
    expect(await bridge(fakeExtension()).sites.check(OTHER)).toEqual({ kind: 'ok' });
    expect(await bridge(fakeExtension({ granted: false })).sites.check(OTHER)).toEqual({ kind: 'needs', url: OTHER, host: 'shop.example' });
    expect(await bridge(undefined).sites.check(OTHER)).toMatchObject({ kind: 'no-extension' });
  });

  it('ask: ASK_SITE opens the Once window for that page, then HAS_SITE is polled until the person allows it', async () => {
    const ext = fakeExtension({ granted: false });
    const b = bridge(ext);
    const answer = b.sites.ask(OTHER);
    setTimeout(ext.grant, 20);
    expect(await answer).toBe(true);
    expect(ext.sent[0]).toEqual({ id: EXT, msg: { t: 'ASK_SITE', url: OTHER } });
    expect(ext.sent.slice(1).every((s) => s.msg.t === 'HAS_SITE' && s.msg.url === OTHER)).toBe(true);
  });

  it('check asks about the exact page, not the whole site', async () => {
    const ext = fakeExtension();
    await bridge(ext).sites.check(OTHER);
    expect(ext.sent).toEqual([{ id: EXT, msg: { t: 'HAS_SITE', url: OTHER } }]);
  });

  it('ask: still polls when the extension reused a window it opened a moment ago (opened: false)', async () => {
    const ext = fakeExtension({ granted: false, reply: (m) => (m.t === 'ASK_SITE' ? { ok: true, granted: false, opened: false } : undefined) });
    const answer = bridge(ext).sites.ask(OTHER);
    setTimeout(ext.grant, 20);
    expect(await answer).toBe(true);
  });

  it('ask: gives up after the timeout or when cancelled', async () => {
    expect(await bridge(fakeExtension({ granted: false })).sites.ask(OTHER)).toBe(false);
    const ac = new AbortController();
    const p = bridge(fakeExtension({ granted: false })).sites.ask(OTHER, ac.signal);
    ac.abort();
    expect(await p).toBe(false);
  });
});

// ---- the permission UI in the app ----

let root: Root | undefined;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { act(() => root?.unmount()); root = undefined; vi.unstubAllGlobals(); });

async function settle(times = 6) {
  for (let i = 0; i < times; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const buttons = () => [...document.querySelectorAll('button')].filter((b) => !b.closest('[hidden]'));
const button = (text: string) => {
  const b = buttons().find((x) => x.textContent?.trim() === text || x.getAttribute('aria-label') === text);
  if (!b) throw new Error(`no button ${text}; have: ${buttons().map((x) => x.textContent).join(' | ')}`);
  return b;
};
const click = async (text: string) => { await act(async () => { button(text).click(); }); await settle(); };
function type(label: string, value: string) {
  const lab = [...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))!;
  const input = document.getElementById(lab.htmlFor) as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The demo world, but the product page lives on another site that needs the person's OK. */
function mountWithSite() {
  const w = demoWorld();
  let granted = false;
  const asks: string[] = [];
  const sites: SiteAccess = {
    check: async (url) => (new URL(url).origin === 'https://shop.example' && !granted ? { kind: 'needs', url, host: 'shop.example' } : { kind: 'ok' }),
    ask: async (url) => { asks.push(url); return granted; },
  };
  const fetched: string[] = [];
  const log = vi.fn();
  const deps: AppDeps = {
    ...w.deps,
    fetchPage: async (url) => {
      fetched.push(url);
      if (new URL(url).origin === 'https://shop.example' && !granted) throw new Error('Once needs your OK to read shop.example');
      return w.page('product');
    },
    sites,
    log,
    nano: { status: async () => ({ state: 'available' }), prepare: async () => {} },
    cloudStatus: async () => ({ ok: true }),
    demo: {
      get: async () => ({ ...w.state }),
      set: async (patch) => { const m = mergeDemoPageState(w.state, patch); if (!m.ok) throw new Error(m.error); Object.assign(w.state, m.state); return { ...w.state }; },
    },
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  act(() => root!.render(<App deps={deps} />));
  return { w, el, asks, fetched, log, grant: (v = true) => { granted = v; } };
}

describe('permission UI', () => {
  it('setup on another site asks first with "Allow Once to read <host>", then continues once allowed', async () => {
    const { w, asks, fetched, grant, log } = mountWithSite();
    await settle();
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'In stock') }]);
    await click('Install Price drop alert');
    type('Product page URL', OTHER);
    type('Alert me below', '30');
    await click('Install and set up');
    expect(document.body.textContent).toContain('Allow Once to read shop.example');
    expect(document.activeElement?.textContent).toBe('Allow Once to read shop.example'); // focus moves to the ask
    expect(fetched).toEqual([]); // nothing read before the OK

    await click('Allow Once to read shop.example'); // the person says Not now in the Once window
    expect(asks).toEqual([OTHER]);
    expect(document.body.textContent).toContain('Once still cannot read shop.example');

    grant();
    await click('Allow Once to read shop.example');
    expect(fetched).toEqual([OTHER]);
    await click('Allow'); // cloud consent
    expect(document.body.textContent).toContain('Found the price: $24.99');
    const setupLog = log.mock.calls.map((c) => c[0] as Record<string, unknown>).find((e) => e.step === 'setup')!;
    expect(setupLog).toMatchObject({ type: 'ledger', ok: true, url: OTHER, target: 30, price: 24.99, priceText: '$24.99', level: 'L2' });
    expect(JSON.stringify(setupLog)).not.toContain('<html');
  });

  it('a run that fails for want of the OK shows "Allow Once to read <host>" on the card, and runs again once allowed', async () => {
    const { w, el, grant, log } = mountWithSite();
    await settle();
    grant();
    w.cloud.setScript([{ json: picksFor(w.page('product'), '$24.99', 'In stock') }]);
    await click('Install Price drop alert');
    type('Product page URL', OTHER);
    type('Alert me below', '30');
    await click('Install and set up');
    await click('Allow');
    await click('Done');

    grant(false); // the person removed the site in chrome://extensions
    await click('Run now');
    await settle();
    expect(el.textContent).toContain('Once needs your OK to read shop.example before it can check this page.');
    grant();
    await click('Allow Once to read shop.example');
    await settle();
    expect(el.textContent).not.toContain('before it can check this page');
    expect(el.textContent).toContain('$24.99, in stock: below 30.00');
    const runs = log.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((e) => e.step === 'check');
    expect(runs.at(-1)).toMatchObject({ ok: true, url: OTHER, target: 30, price: 24.99, priceText: '$24.99', alerted: true });
    expect(runs[0]).toMatchObject({ ok: false, alerted: false });
  });
});
