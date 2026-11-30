// @vitest-environment node
// READ_PAGE / ASK_SITE / HAS_SITE from the web store: the page is read in the person's own browser, only after they
// allowed that one site. Invented hosts and pages only; no real site is contacted (fetch is stubbed).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleExternal } from '../src/sw/external';
import { ASK_INTERVAL_MS, botWall, MAX_PAGE_BYTES, READ_TIMEOUT_MS } from '../src/sw/read-page';
import { onPageVisit } from '../src/sw/page-visit';
import { requestPermissions } from '../src/sidepanel/pages/install/permissions';
import { grantedOnlyForReading, hostOf, MAX_PAGES_PER_SITE, pageAllowed, readTarget, rememberPage, sitePattern } from '../src/shared/site-access';
import { chromeMock } from './chrome-mock';

const STORE = 'http://localhost:5173';
const ORIGINS = [STORE];
const sender = { origin: STORE, url: `${STORE}/hybrid.html#/app` } as chrome.runtime.MessageSender;
const PAGE = 'https://shop.example/item/42';
const SITE = 'https://shop.example/*';
const HTML = '<!doctype html><html><head><title>Blue kettle</title></head><body><h1>Blue kettle</h1><p class="price">₹1,299</p></body></html>';

let granted: Set<string>;
let fetchMock: ReturnType<typeof vi.fn>;
const permissions = () => (chrome as unknown as { permissions: { contains: ReturnType<typeof vi.fn>; request: ReturnType<typeof vi.fn> } }).permissions;

function respond(body: string, init: ResponseInit & { url?: string } = {}) {
  const res = new Response(body, { status: init.status ?? 200, headers: init.headers ?? { 'content-type': 'text/html; charset=utf-8' } });
  Object.defineProperty(res, 'url', { value: init.url ?? PAGE });
  return res;
}

const ask = (m: unknown, local = true) => handleExternal(m, sender, ORIGINS, local);

beforeEach(async () => {
  granted = new Set([SITE]);
  await chromeMock().storage.local.set({ readSites: { [SITE]: { urls: [PAGE], onlyHere: true } } });
  Object.assign(chromeMock(), {
    permissions: {
      contains: vi.fn(async (p: { origins: string[] }) => p.origins.every((o) => granted.has(o))),
      request: vi.fn(async () => true),
    },
  });
  fetchMock = vi.fn(async () => respond(HTML));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('site-access validators', () => {
  it('reads https pages and, in dev builds only, this machine over http', () => {
    expect(readTarget(PAGE, false)).toEqual({ ok: true, url: PAGE, origin: SITE });
    expect(readTarget('http://localhost:5174/p', true)).toMatchObject({ ok: true, origin: 'http://localhost:5174/*' });
    expect(readTarget('http://localhost:5174/p', false).ok).toBe(false);
    expect(readTarget('http://shop.example/p', true).ok).toBe(false);
    // Other local services stay out of reach, and the fragment is not part of the page.
    expect(readTarget('http://localhost:8080/admin', true).ok).toBe(false);
    expect(readTarget('http://localhost/', true).ok).toBe(false);
    expect(readTarget(`${PAGE}#reviews`, false)).toMatchObject({ ok: true, url: PAGE });
  });

  it('refuses credentials, wildcards, other schemes, junk and long addresses', () => {
    expect(readTarget('https://me:pw@shop.example/p', false).ok).toBe(false);
    expect(readTarget('https://*.shop.example/p', false).ok).toBe(false);
    expect(readTarget('file:///etc/hosts', true).ok).toBe(false);
    expect(readTarget('javascript:alert(1)', true).ok).toBe(false);
    expect(readTarget('not a url', true).ok).toBe(false);
    expect(readTarget(`https://shop.example/${'a'.repeat(2100)}`, false).ok).toBe(false);
  });

  it('accepts one exact site pattern and nothing broader', () => {
    expect(sitePattern(SITE, false)).toBe(SITE);
    expect(sitePattern('http://localhost:5174/*', true)).toBe('http://localhost:5174/*');
    for (const bad of ['https://*/*', '<all_urls>', 'https://*.shop.example/*', 'https://shop.example/a/*', 'https://shop.example', 'http://shop.example/*', 'https://SHOP.example/*']) {
      expect(sitePattern(bad, true), bad).toBeUndefined();
    }
    expect(hostOf(SITE)).toBe('shop.example');
  });
});

describe('READ_PAGE', () => {
  it('fetches an allowed page without the session and returns it', async () => {
    const r = await ask({ t: 'READ_PAGE', url: PAGE });
    expect(r).toEqual({ ok: true, status: 200, finalUrl: PAGE, html: HTML });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(PAGE, expect.objectContaining({ credentials: 'omit', redirect: 'follow', cache: 'no-store' }));
    expect(permissions().contains).toHaveBeenCalledWith({ origins: [SITE] });
  });

  it('is not a read proxy for the site: other pages on an allowed site need their own OK', async () => {
    for (const url of ['https://shop.example/account/orders', 'https://shop.example/checkout', 'https://shop.example/item/43']) {
      expect(await ask({ t: 'READ_PAGE', url }), url).toMatchObject({ ok: false, error: 'needs-permission', origin: SITE });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads with the session only after a robot check, and only once', async () => {
    const wall = '<html><head><title>Robot Check</title></head><body>Type the characters</body></html>';
    fetchMock.mockResolvedValueOnce(respond(wall));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: true, html: HTML });
    expect(fetchMock.mock.calls.map((c) => (c[1] as RequestInit).credentials)).toEqual(['omit', 'include']);
  });

  it('asks for permission and fetches nothing when the site is not allowed', async () => {
    granted.clear();
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'needs-permission', origin: SITE });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(permissions().request).not.toHaveBeenCalled();
  });

  it('refuses bad addresses before touching permissions or the network', async () => {
    for (const url of ['http://shop.example/p', 'https://u:p@shop.example/', 'https://*.shop.example/', 42, `https://shop.example/${'x'.repeat(2100)}`]) {
      expect(await ask({ t: 'READ_PAGE', url }), String(url)).toMatchObject({ ok: false });
    }
    expect(await ask({ t: 'READ_PAGE', url: 'http://localhost:5174/p' }, false)).toMatchObject({ ok: false, error: 'bad-url' });
    expect(await ask({ t: 'READ_PAGE', url: PAGE, extra: 1 })).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a page that redirected to a site that is not allowed', async () => {
    fetchMock.mockResolvedValueOnce(respond(HTML, { url: 'https://elsewhere.example/landing' }));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'redirected', origin: 'https://elsewhere.example/*' });
  });

  it('follows a redirect on the same site and reports the final address', async () => {
    fetchMock.mockResolvedValueOnce(respond(HTML, { url: 'https://shop.example/en/kettle/item/42' }));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: true, finalUrl: 'https://shop.example/en/kettle/item/42' });
  });

  it('refuses a redirect to another site even when that site is allowed too', async () => {
    granted.add('https://m.shop.example/*');
    fetchMock.mockResolvedValueOnce(respond(HTML, { url: 'https://m.shop.example/item/42' }));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'redirected' });
  });

  it('stops reading past the size cap', async () => {
    fetchMock.mockResolvedValueOnce(respond('a'.repeat(MAX_PAGE_BYTES + 1)));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'too-large' });
    fetchMock.mockResolvedValueOnce(respond('small', { headers: { 'content-type': 'text/html', 'content-length': String(MAX_PAGE_BYTES * 2) } }));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'too-large' });
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce((_u: string, init: RequestInit) => new Promise((_res, rej) => {
      init.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    }));
    const p = ask({ t: 'READ_PAGE', url: PAGE });
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS + 1);
    expect(await p).toMatchObject({ ok: false, error: 'timeout' });
  });

  it('says so when the network fails or the answer is not a web page', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'network' });
    fetchMock.mockResolvedValueOnce(respond('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } }));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'not-html' });
    fetchMock.mockResolvedValueOnce(respond('{"a":1}', { headers: {} }));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'not-html' }); // no content-type
  });

  it('reads a page sent with no content-type when the body is HTML (some shops omit the header)', async () => {
    // A typeless Blob body gives a Response with no content-type header at all (a string body would add text/plain).
    const untyped = (body: string) => { const r = new Response(new Blob([body])); Object.defineProperty(r, 'url', { value: PAGE }); return r; };
    const page = '<!doctype html><html><head><title>Butter</title></head><body><p>₹66</p></body></html>';
    fetchMock.mockResolvedValueOnce(untyped(page));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: true, html: page });
    fetchMock.mockResolvedValueOnce(untyped('<!-- built --> <HTML lang="en"><body>x</body></HTML>'));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: true });
    fetchMock.mockResolvedValueOnce(untyped('{"price":66}'));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: false, error: 'not-html' });
  });

  it('replies with a readable error for a robot check instead of returning it as the page', async () => {
    const wall = '<html><head><title>Robot Check</title></head><body><p>Type the characters you see.</p></body></html>';
    fetchMock.mockResolvedValueOnce(respond(wall, { status: 200 })).mockResolvedValueOnce(respond(wall, { status: 200 }));
    const r = await ask({ t: 'READ_PAGE', url: PAGE });
    expect(r).toMatchObject({ ok: false, error: 'blocked' });
    expect((r as { message: string }).message).toMatch(/shop\.example/);
    expect(r).not.toHaveProperty('html');
  });

  it('passes non-2xx pages through with their status for the page to judge', async () => {
    fetchMock.mockResolvedValueOnce(respond('<html><title>Not found</title><body>No such item</body></html>', { status: 404 }));
    expect(await ask({ t: 'READ_PAGE', url: PAGE })).toMatchObject({ ok: true, status: 404 });
  });

  it('only the store origins may ask', async () => {
    const r = await handleExternal({ t: 'READ_PAGE', url: PAGE }, { origin: 'https://evil.example' }, ORIGINS, true);
    expect(r).toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await handleExternal({ t: 'READ_PAGE', url: PAGE }, { url: 'https://evil.example/x' }, ORIGINS, true)).toMatchObject({ ok: false });
  });

  it('in dev builds only the Once page on the Vite dev server may read; other local pages may still PING', async () => {
    const dev = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5000', 'http://127.0.0.1:5000'];
    Object.assign(chromeMock().runtime, { getManifest: () => ({ version: '0.1.0' }) });
    for (const s of [
      { origin: 'http://localhost:5173', url: 'http://localhost:5173/other-app.html' },
      { origin: 'http://localhost:5173' },
      { origin: 'http://localhost:5000', url: 'http://localhost:5000/hybrid.html' },
      { origin: 'http://127.0.0.1:5173', url: 'http://127.0.0.1:5173/hybrid.html' },
    ]) {
      for (const m of [{ t: 'READ_PAGE', url: PAGE }, { t: 'HAS_SITE', url: PAGE }, { t: 'ASK_SITE', url: PAGE }]) {
        expect(await handleExternal(m, s, dev, true), `${m.t} ${JSON.stringify(s)}`).toMatchObject({ ok: false, error: expect.stringMatching(/Only the Once page/) });
      }
      expect(await handleExternal({ t: 'PING' }, s, dev, true)).toMatchObject({ ok: true });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await handleExternal({ t: 'READ_PAGE', url: PAGE }, sender, dev, true)).toMatchObject({ ok: true });
  });
});

describe('botWall', () => {
  const big = (s: string) => `<html><head><title>Blue kettle</title><script>${'x'.repeat(200_000)}</script></head><body>${s}</body></html>`;
  it.each([
    [429, '<html><body>Slow down</body></html>'],
    [200, '<html><head><title>Are you a robot?</title></head></html>'],
    [200, '<html><body><h1>Verify you are human</h1></body></html>'],
    [503, '<html><body>Please complete the captcha to continue</body></html>'],
    [403, '<html><body>Access denied</body></html>'],
    [200, '<html><body>Press &amp; hold to confirm you are not a robot</body></html>'.replace('&amp;', '&')],
  ])('flags %i %s', (status, html) => { expect(botWall(status, html)).toBe(true); });

  it.each([
    [200, HTML],
    [200, big('<p>₹1,299</p><script>grecaptcha.render("login-captcha")</script>')],
    [404, '<html><title>Not found</title><body>No such item</body></html>'],
  ])('lets a real page through (%i)', (status, html) => { expect(botWall(status, html)).toBe(false); });
});

describe('HAS_SITE and ASK_SITE', () => {
  it('HAS_SITE reports whether one exact page is allowed', async () => {
    expect(await ask({ t: 'HAS_SITE', url: PAGE })).toEqual({ ok: true, granted: true });
    expect(await ask({ t: 'HAS_SITE', url: 'https://shop.example/account' })).toEqual({ ok: true, granted: false });
    expect(await ask({ t: 'HAS_SITE', url: 'https://other.example/item/1' })).toEqual({ ok: true, granted: false });
    expect(await ask({ t: 'HAS_SITE', url: 'https://*/*' })).toMatchObject({ ok: false, error: 'bad-site' });
    expect(await ask({ t: 'HAS_SITE', origin: SITE })).toMatchObject({ ok: false }); // the old shape
  });

  it('ASK_SITE opens the extension page for that one page, and requests nothing itself', async () => {
    granted.clear();
    const r = await ask({ t: 'ASK_SITE', url: PAGE });
    expect(r).toEqual({ ok: true, granted: false, opened: true });
    const win = chromeMock().windows.create.mock.calls[0]![0] as { url: string; type: string };
    expect(win.type).toBe('popup');
    expect(win.url).toBe(`chrome-extension://once-test-extension/site-access.html?url=${encodeURIComponent(PAGE)}`);
    expect(permissions().request).not.toHaveBeenCalled();
  });

  it('ASK_SITE falls back to a tab when no popup window opens', async () => {
    granted.clear();
    chromeMock().windows.create.mockRejectedValueOnce(new Error('no windows'));
    expect(await ask({ t: 'ASK_SITE', url: PAGE })).toEqual({ ok: true, granted: false, opened: true });
    expect(chromeMock().tabs.create).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringContaining('site-access.html?url=') }));
  });

  it('ASK_SITE opens nothing when the page is already allowed or the address is not one https page', async () => {
    expect(await ask({ t: 'ASK_SITE', url: PAGE })).toEqual({ ok: true, granted: true });
    expect(await ask({ t: 'ASK_SITE', url: 'https://*/*' })).toMatchObject({ ok: false, error: 'bad-site' });
    expect(await ask({ t: 'ASK_SITE', url: '<all_urls>' })).toMatchObject({ ok: false });
    expect(await ask({ t: 'ASK_SITE', url: 'http://localhost:8080/' })).toMatchObject({ ok: false });
    expect(chromeMock().windows.create).not.toHaveBeenCalled();
  });

  it('ASK_SITE keeps one window and asks for each site at most once per interval', async () => {
    granted.clear();
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
    const m = chromeMock() as unknown as { tabs: Record<string, unknown>; windows: Record<string, unknown> };
    const query = vi.fn(async ({ windowId }: { windowId: number }) => [...chromeMock().tabsById.values()].filter((t) => t.windowId === windowId));
    const focus = vi.fn(async () => ({}));
    Object.assign(m.tabs, { query });
    Object.assign(m.windows, { update: focus });
    const flood = await Promise.all([1, 2, 3, 4, 5].map(async () => ask({ t: 'ASK_SITE', url: 'https://bank.example/' })));
    expect(flood.filter((r) => (r as { opened?: boolean }).opened)).toHaveLength(1);
    expect(flood.at(-1)).toEqual({ ok: true, granted: false, opened: false });
    // Another site reuses the open window instead of opening a second one.
    expect(await ask({ t: 'ASK_SITE', url: PAGE })).toEqual({ ok: true, granted: false, opened: true });
    expect(chromeMock().windows.create).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith(expect.any(Number), { focused: true });
    expect(chromeMock().tabs.update).toHaveBeenCalledWith(expect.any(Number), { url: expect.stringContaining(encodeURIComponent(PAGE)) });
    // After the interval the same site may be asked for again; a closed window is opened afresh.
    vi.setSystemTime(1_000_000 + ASK_INTERVAL_MS + 1);
    query.mockResolvedValueOnce([]);
    expect(await ask({ t: 'ASK_SITE', url: 'https://bank.example/' })).toEqual({ ok: true, granted: false, opened: true });
    expect(chromeMock().windows.create).toHaveBeenCalledTimes(2);
  });
});

describe('per-page grants', () => {
  it('remembers each page, keeps at most MAX_PAGES_PER_SITE, and keeps who granted the site first', async () => {
    await chromeMock().storage.local.clear();
    await rememberPage(SITE, PAGE, false);
    expect(await pageAllowed(SITE, PAGE)).toBe(true);
    expect(await grantedOnlyForReading(SITE)).toBe(true);
    await rememberPage(SITE, 'https://shop.example/item/43', true); // the existing record decides
    expect(await grantedOnlyForReading(SITE)).toBe(true);
    for (let i = 0; i < MAX_PAGES_PER_SITE; i++) await rememberPage(SITE, `https://shop.example/p/${i}`, false);
    expect(await pageAllowed(SITE, PAGE)).toBe(false);
    await rememberPage('https://other.example/*', 'https://other.example/p', true);
    expect(await grantedOnlyForReading('https://other.example/*')).toBe(false);
  });

  it('a page read on every check stays allowed however many other pages on the site are allowed after it', async () => {
    // The watched list was allowed first; then the person allows MAX_PAGES_PER_SITE posts, one between each check.
    for (let i = 0; i < MAX_PAGES_PER_SITE; i++) {
      expect(await ask({ t: 'READ_PAGE', url: PAGE }), `check ${i}`).toMatchObject({ ok: true });
      await rememberPage(SITE, `https://shop.example/post/${i}`, true);
    }
    expect(await pageAllowed(SITE, PAGE)).toBe(true);
    // A page never read again is the one the cap drops.
    expect(await pageAllowed(SITE, 'https://shop.example/post/0')).toBe(false);
    // Reading never adds a page that was not allowed.
    expect(await ask({ t: 'READ_PAGE', url: 'https://shop.example/post/0' })).toMatchObject({ ok: false, error: 'needs-permission' });
    expect(await pageAllowed(SITE, 'https://shop.example/post/0')).toBe(false);
  });

  it('a site allowed only for reading prices does not start page_visit recipes until an install approves it', async () => {
    await chromeMock().storage.local.set({
      installed: { visit: { enabled: true, unattended: false, recipe: { id: 'visit', kind: 'watch', permissions: [], trigger: { type: 'page_visit', urlPatterns: ['https://shop.example/*'] } } } },
    });
    expect(await onPageVisit(7, PAGE)).toEqual([]);
    expect(await requestPermissions({ permissions: [], origins: [SITE] })).toBe(true);
    expect(await grantedOnlyForReading(SITE)).toBe(false);
  });
});
