// READ_PAGE with render: true. A shop page whose own scripts fill in the price after load is read in the person's own
// Chrome: always a fresh muted background tab opened for it and closed after. Invented hosts only; chrome.tabs and
// chrome.scripting are mocks, and the "page" is this test's own document.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleExternal } from '../src/sw/external';
import { MAX_PAGE_BYTES } from '../src/sw/read-page';
import { probePage, RENDER_HARD_MS, RENDER_POLL_MS, RENDER_SETTLE_MS, RENDER_TIMEOUT_MS, serializePage } from '../src/sw/render-page';
import { chromeMock } from './chrome-mock';

const STORE = 'http://localhost:5173';
const sender = { origin: STORE, url: `${STORE}/hybrid.html#/app` } as chrome.runtime.MessageSender;
const PAGE = 'https://shop.example/item/42';
const SITE = 'https://shop.example/*';
const SHELL = '<h1>Blue kettle</h1><div id="price"></div>';
const PRICED = '<h1>Blue kettle</h1><div id="price">₹1,299</div>';
const ORDERS = '<h1>Your orders</h1><p>Asha Verma, 12 Lake Road, 560001</p><p>Order total ₹2,140</p>';

interface Tab { id: number; url?: string; pendingUrl?: string; status: string; active: boolean; muted?: boolean; discarded?: boolean }
let tabs: Map<number, Tab>;
let nextId: number;
let granted: Set<string>;
/** What the page shows at each executeScript call; the last one stays. */
let frames: string[];
let probes: number;
/** The address serializePage reports, when the page moved after the last look. */
let hrefAtRead: string | undefined;

const ask = (m: unknown) => handleExternal(m, sender, [STORE], true);
const render = (url = PAGE) => ask({ t: 'READ_PAGE', url, render: true });
const m = () => chromeMock() as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
const scriptTabs = () => m().scripting!.executeScript!.mock.calls.map((c) => (c[0] as { target: { tabId: number } }).target.tabId);

/** tabs.create for a tab that `then` changes a moment after it opens. */
function opens(then: (t: Tab) => void, at = 600) {
  m().tabs!.create!.mockImplementationOnce(async (p: { url: string }) => {
    const t: Tab = { id: nextId++, url: p.url, status: 'loading', active: false };
    tabs.set(t.id, t);
    setTimeout(() => then(t), at);
    return { ...t };
  });
}

beforeEach(async () => {
  vi.useFakeTimers();
  tabs = new Map();
  nextId = 1;
  granted = new Set([SITE]);
  frames = [PRICED];
  probes = 0;
  hrefAtRead = undefined;
  document.head.innerHTML = '<title>Blue kettle</title>';
  document.body.innerHTML = '';
  await chromeMock().storage.local.set({ readSites: { [SITE]: { urls: [PAGE], onlyHere: true } } });
  Object.assign(chromeMock(), {
    permissions: { contains: vi.fn(async (p: { origins: string[] }) => p.origins.every((o) => granted.has(o))), request: vi.fn() },
  });
  Object.assign(chromeMock().tabs, {
    query: vi.fn(async (q: { url?: string }) => [...tabs.values()].filter((t) => !q.url || t.url?.startsWith(q.url.slice(0, -1)))),
    create: vi.fn(async (p: { url: string; active?: boolean }) => {
      const t: Tab = { id: nextId++, url: p.url, status: 'loading', active: p.active ?? true };
      tabs.set(t.id, t);
      // The page finishes loading a moment later.
      setTimeout(() => { if (tabs.has(t.id)) t.status = 'complete'; }, 700);
      return { ...t };
    }),
    get: vi.fn(async (id: number) => {
      const t = tabs.get(id);
      if (!t) throw new Error(`No tab with id: ${id}.`);
      return { ...t };
    }),
    update: vi.fn(async (id: number, p: { muted?: boolean }) => { const t = tabs.get(id)!; t.muted = p.muted; return { ...t }; }),
    remove: vi.fn(async (id: number) => { tabs.delete(id); }),
  });
  Object.assign(chromeMock().scripting, {
    executeScript: vi.fn(async (p: { target: { tabId: number }; func: () => unknown }) => {
      const tab = tabs.get(p.target.tabId);
      if (!tab) throw new Error('No tab');
      document.body.innerHTML = frames[Math.min(probes++, frames.length - 1)]!;
      const result = p.func();
      // The page's own address, as location.href would say in that tab.
      const out = result && typeof result === 'object' && 'href' in result ? { ...result, href: hrefAtRead ?? tab.url } : result;
      return [{ frameId: 0, result: out }];
    }),
  });
});
afterEach(() => { vi.useRealTimers(); });

async function settle<T>(p: Promise<T>, ms = RENDER_HARD_MS + 5000): Promise<T> {
  await vi.advanceTimersByTimeAsync(ms);
  return p;
}

describe('READ_PAGE render', () => {
  it('opens an inactive, muted background tab, waits for the price to settle, returns the page and closes the tab', async () => {
    frames = [SHELL, SHELL, PRICED, PRICED];
    const r = await settle(render());
    expect(r).toMatchObject({ ok: true, status: 200, finalUrl: PAGE, rendered: true });
    expect((r as { html: string }).html).toContain('₹1,299');
    expect(m().tabs!.create).toHaveBeenCalledWith({ url: PAGE, active: false });
    expect(m().tabs!.update).toHaveBeenCalledWith(1, { muted: true });
    expect(m().tabs!.remove).toHaveBeenCalledWith(1);
    expect(tabs.size).toBe(0);
    expect('update' in chromeMock().windows).toBe(false); // nothing here may focus a window
  });

  it('waits until the price shows and the prices read the same for a while', async () => {
    frames = [SHELL, SHELL, PRICED, '<h1>Blue kettle</h1><div id="price">₹1,199</div>'];
    const p = render();
    // Probes at 0, 0.5 s (shell), 1 s (₹1,299), 1.5 s (₹1,199), then ₹1,199 holds until 3 s.
    await vi.advanceTimersByTimeAsync(3 * RENDER_POLL_MS + RENDER_SETTLE_MS - 100);
    expect(m().tabs!.remove).not.toHaveBeenCalled();
    const r = await settle(p);
    expect((r as { html: string }).html).toContain('₹1,199');
    expect(probes).toBe(8); // 7 probes, then one read of the page
  });

  it('a countdown elsewhere on the page does not hold the read to the full time limit', async () => {
    frames = Array.from({ length: 60 }, (_, i) => `${PRICED}<p>Deal ends in 00:${String(59 - i).padStart(2, '0')}</p>`);
    const p = render();
    await vi.advanceTimersByTimeAsync(RENDER_SETTLE_MS + 2 * RENDER_POLL_MS);
    expect(m().tabs!.remove).toHaveBeenCalledWith(1);
    expect(await p).toMatchObject({ ok: true });
  });

  it('a delivery banner in the site header is not taken for the price', async () => {
    const BANNER = '<header><a>Shop</a> Free delivery above ₹499</header>';
    frames = [...Array<string>(8).fill(`${BANNER}${SHELL}`), `${BANNER}${PRICED}`];
    const r = await settle(render());
    expect((r as { html: string }).html).toContain('₹1,299');
    expect(probes).toBeGreaterThan(9);
  });

  it('never reads a tab the person has open on that page (it may be stale or discarded), and leaves it alone', async () => {
    tabs.set(9, { id: 9, url: `${PAGE}#reviews`, status: 'complete', active: true });
    tabs.set(10, { id: 10, url: PAGE, status: 'unloaded', active: false, discarded: true });
    nextId = 11;
    const r = await settle(render());
    expect(r).toMatchObject({ ok: true, rendered: true, finalUrl: PAGE });
    expect(m().tabs!.create).toHaveBeenCalledTimes(1);
    expect(new Set(scriptTabs())).toEqual(new Set([11]));
    expect(m().tabs!.remove).toHaveBeenCalledWith(11);
    expect([...tabs.keys()]).toEqual([9, 10]);
  });

  it('after the time limit returns what the page shows and closes the tab', async () => {
    frames = [SHELL];
    const r = await settle(render());
    expect(r).toMatchObject({ ok: true, rendered: true });
    expect((r as { html: string }).html).not.toContain('₹');
    expect(tabs.size).toBe(0);
  });

  it('a priced page whose load event never comes (a slow tracker) is still read', async () => {
    opens(() => {}); // stays 'loading'
    frames = [SHELL, PRICED];
    const p = render();
    await vi.advanceTimersByTimeAsync(RENDER_POLL_MS + RENDER_SETTLE_MS + 100);
    expect(await p).toMatchObject({ ok: true, rendered: true, finalUrl: PAGE });
    expect(tabs.size).toBe(0);
  });

  it('a page that never shows anything times out and its tab is closed', async () => {
    opens(() => {});
    m().scripting!.executeScript!.mockImplementation(async () => { throw new Error('Frame with ID 0 is showing error page'); });
    const r = await settle(render());
    expect(r).toMatchObject({ ok: false, error: 'timeout' });
    expect(m().tabs!.remove).toHaveBeenCalledWith(1);
    expect(tabs.size).toBe(0);
  });

  it('refuses a page that moved to another page of the same site (an account page, with the session) and returns none of it', async () => {
    frames = [ORDERS];
    opens((t) => { t.url = 'https://shop.example/account/orders'; t.status = 'complete'; }, 0);
    const r = await settle(render());
    expect(r).toMatchObject({ ok: false, error: 'navigated' });
    expect(JSON.stringify(r)).not.toMatch(/Asha|560001|2,140|account/);
    expect(tabs.size).toBe(0);
  });

  it('refuses when the page moves on between the last look and the read', async () => {
    frames = [PRICED, PRICED, PRICED, PRICED, ORDERS];
    hrefAtRead = 'https://shop.example/account/addresses';
    const r = await settle(render());
    expect(r).toMatchObject({ ok: false, error: 'navigated' });
    expect(JSON.stringify(r)).not.toContain('Asha');
  });

  it('a page whose scripts only add query parameters is still the page', async () => {
    opens((t) => { t.url = `${PAGE}?pid=7&src=search`; t.status = 'complete'; }, 100);
    const r = await settle(render());
    expect(r).toMatchObject({ ok: true, finalUrl: `${PAGE}?pid=7&src=search` });
  });

  it('a changed query parameter is another page', async () => {
    const page = 'https://shop.example/index?route=product&id=42';
    await chromeMock().storage.local.set({ readSites: { [SITE]: { urls: [page], onlyHere: true } } });
    opens((t) => { t.url = 'https://shop.example/index?route=account&id=42'; t.status = 'complete'; }, 0);
    frames = [ORDERS];
    expect(await settle(render(page))).toMatchObject({ ok: false, error: 'navigated' });
  });

  it('refuses like a redirect when the tab ends up on another site, and closes the tab', async () => {
    opens((t) => { t.url = 'https://elsewhere.example/landing'; t.status = 'complete'; });
    const r = await settle(render());
    expect(r).toMatchObject({ ok: false, error: 'redirected', origin: 'https://elsewhere.example/*' });
    expect(tabs.size).toBe(0);
  });

  it('a tab that lands on a site Once has no access to (no url visible) is refused too, with nothing run there', async () => {
    m().tabs!.create!.mockImplementationOnce(async (p: { url: string }) => {
      const t: Tab = { id: nextId++, pendingUrl: p.url, status: 'loading', active: false };
      tabs.set(t.id, t);
      setTimeout(() => { delete t.pendingUrl; t.status = 'complete'; }, 600);
      return { ...t };
    });
    expect(await settle(render())).toMatchObject({ ok: false, error: 'redirected' });
    expect(tabs.size).toBe(0);
    expect(probes).toBe(0);
  });

  it('says so when the person closes the background tab', async () => {
    frames = [SHELL];
    const p = render();
    await vi.advanceTimersByTimeAsync(1500);
    tabs.delete(1);
    expect(await settle(p)).toMatchObject({ ok: false, error: 'network' });
  });

  it('a renderer that never answers cannot hold up the queue: each read ends, its tab is closed, the next one runs', async () => {
    m().scripting!.executeScript!.mockImplementation(() => new Promise(() => {}));
    const a = render();
    const b = render();
    await vi.advanceTimersByTimeAsync(2 * RENDER_HARD_MS + 1000);
    expect(await a).toMatchObject({ ok: false, error: 'timeout' });
    expect(await b).toMatchObject({ ok: false, error: 'timeout' });
    expect(m().tabs!.create).toHaveBeenCalledTimes(2);
    expect(tabs.size).toBe(0);
  });

  it('a hung tab lookup is cut off by the hard deadline too', async () => {
    m().tabs!.get!.mockImplementation(() => new Promise(() => {}));
    const p = render();
    await vi.advanceTimersByTimeAsync(RENDER_HARD_MS + 1000);
    expect(await p).toMatchObject({ ok: false, error: 'timeout' });
    expect(tabs.size).toBe(0);
  });

  it('refuses more than two reads waiting behind the running one, instead of piling them up', async () => {
    const all = [render(), render(), render(), render()];
    const r = await settle(Promise.all(all), 4 * RENDER_HARD_MS);
    expect(r.map((x) => (x.ok ? 'ok' : x.error))).toEqual(['ok', 'ok', 'ok', 'busy']);
    expect(m().tabs!.create).toHaveBeenCalledTimes(3);
    // Once the queue drains, reads are taken again.
    expect(await settle(render())).toMatchObject({ ok: true });
  });

  it('renders one page at a time', async () => {
    granted.add('https://other.example/*');
    await chromeMock().storage.local.set({
      readSites: { [SITE]: { urls: [PAGE], onlyHere: true }, 'https://other.example/*': { urls: ['https://other.example/p'], onlyHere: true } },
    });
    let open = 0;
    let most = 0;
    const create = m().tabs!.create!.getMockImplementation()!;
    m().tabs!.create!.mockImplementation(async (p: { url: string; active?: boolean }) => { most = Math.max(most, ++open); return create(p); });
    m().tabs!.remove!.mockImplementation(async (id: number) => { open--; tabs.delete(id); });
    const [a, b] = await settle(Promise.all([render(), render('https://other.example/p')]), 2 * RENDER_TIMEOUT_MS);
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: true, finalUrl: 'https://other.example/p' });
    expect(most).toBe(1);
  });

  it('checks the same permissions as a fetch and opens nothing without them', async () => {
    granted.clear();
    expect(await render()).toMatchObject({ ok: false, error: 'needs-permission', origin: SITE });
    granted.add(SITE);
    expect(await render('https://shop.example/account')).toMatchObject({ ok: false, error: 'needs-permission' });
    expect(await ask({ t: 'READ_PAGE', url: PAGE, render: false })).toMatchObject({ ok: false }); // strict schema
    expect(await ask({ t: 'READ_PAGE', url: PAGE, render: 'yes' })).toMatchObject({ ok: false });
    expect(m().tabs!.create).not.toHaveBeenCalled();
    expect(m().tabs!.query).not.toHaveBeenCalled();
  });

  it('returns a robot check as blocked, not as the page', async () => {
    document.head.innerHTML = '<title>Are you a robot?</title>';
    frames = ['<p>Press and hold ₹ 1</p>'];
    expect(await settle(render())).toMatchObject({ ok: false, error: 'blocked' });
    expect(tabs.size).toBe(0);
  });

  it('refuses a rendered page over the size cap', async () => {
    frames = [`${PRICED}<p>${'a'.repeat(MAX_PAGE_BYTES)}</p>`];
    expect(await settle(render())).toMatchObject({ ok: false, error: 'too-large' });
    expect(tabs.size).toBe(0);
  });
});

describe('in the page', () => {
  it('probePage sees prices in text, microdata or page data, and fingerprints only the prices', () => {
    document.body.innerHTML = SHELL;
    const a = probePage();
    expect(a.priced).toBe(false);
    for (const html of [PRICED, '<p>Rs. 499</p>', '<p>24,99 €</p>', '<p>$5</p>', '<p>INR 1,29,999</p>', '<div>₹</div>\n\n<div>1,299</div>',
      '<meta itemprop="price" content="12">', '<script type="application/ld+json">{"@type":"Product","offers":{"price":"12"}}</script>']) {
      document.body.innerHTML = html;
      expect(probePage().priced, html).toBe(true);
    }
    document.body.innerHTML = `${SHELL}<p>Deal ends in 00:41</p>`;
    expect(probePage().sig).toBe(a.sig);
    document.body.innerHTML = PRICED;
    const b = probePage().sig;
    document.body.innerHTML = `${PRICED}<p>Deal ends in 00:40</p>`;
    expect(probePage().sig).toBe(b);
  });

  it('probePage leaves out the site header, nav and scripts, but not a header inside the content', () => {
    for (const html of ['<header>Free delivery above ₹499</header>', '<nav>Under ₹999</nav>', '<div role="banner">Save ₹200</div>',
      '<script>var p = "₹1,299"</script>', '<template><b>₹1,299</b></template>']) {
      document.body.innerHTML = `${SHELL}${html}`;
      expect(probePage().priced, html).toBe(false);
    }
    document.body.innerHTML = '<main><article><header><h1>Kettle</h1><b>₹1,299</b></header></article></main>';
    expect(probePage().priced).toBe(true);
  });

  it('serializePage drops scripts but keeps page data, and leaves out every form field and password box', () => {
    document.body.innerHTML = `${PRICED}
      <script>window.secret = "token-123"</script><script type="text/x-template">app-template</script>
      <script type="application/ld+json">{"@type":"Product","name":"Blue kettle"}</script>
      <form><label>Pincode <input name="pin" value="560001"></label><input type="password" value="hunter2">
        <textarea>my note</textarea><select><option selected>Asha</option></select></form>
      <input type="password" id="loose"><input type="email" value="asha@mail.example">`;
    (document.querySelector('input[name="pin"]') as HTMLInputElement).value = '110001'; // typed, not an attribute
    const { html, href } = serializePage();
    expect(href).toBe(location.href);
    expect(html).toMatch(/^<!doctype html>|^<html/i);
    expect(html).toContain('₹1,299');
    expect(html).toContain('application/ld+json');
    for (const gone of ['token-123', 'app-template', '560001', '110001', 'hunter2', 'my note', 'Asha', 'asha@mail.example', '<input', '<textarea', '<select']) {
      expect(html, gone).not.toContain(gone);
    }
    // The live page itself is not changed.
    expect(document.querySelectorAll('script').length).toBe(3);
  });

  it('serializePage leaves out editable text, datalists, token metas and data attributes, and keeps the product metas', () => {
    document.head.innerHTML = `<title>Blue kettle</title><meta name="csrf-token" content="tok-abc123"><meta name="session" content="sess-9">
      <meta property="og:title" content="Blue kettle"><meta property="product:price:amount" content="1299"><meta charset="utf-8">`;
    document.body.innerHTML = `${PRICED}
      <div contenteditable="true">my draft review, call me on 98450 12345</div><div contenteditable>second draft</div>
      <div contenteditable="false">Rated 4.5</div>
      <datalist id="recent"><option value="kettle for asha">recent search</option></datalist>
      <div data-user-email="asha@mail.example" data-pincode="560001" data-testid="buy-box"><span itemprop="price" content="1299">₹1,299</span></div>`;
    (document.querySelector('[contenteditable="true"]') as HTMLElement).append(' typed later');
    const { html } = serializePage();
    for (const gone of ['tok-abc123', 'sess-9', 'csrf-token', 'my draft', '98450', 'typed later', 'second draft', 'recent search', 'kettle for asha', '<datalist',
      'asha@mail.example', '560001', 'data-user-email', 'data-pincode']) {
      expect(html, gone).not.toContain(gone);
    }
    for (const kept of ['og:title', 'product:price:amount', 'data-testid="buy-box"', 'itemprop="price"', 'Rated 4.5', '₹1,299']) expect(html, kept).toContain(kept);
    expect(document.querySelector('[data-pincode]')).not.toBeNull(); // the live page is untouched
  });

  it('serializePage keeps rules a page added through the CSS object model, so hidden text stays hidden', () => {
    const style = document.createElement('style');
    document.head.append(style);
    style.sheet!.insertRule('.was { display: none }');
    const { html } = serializePage();
    expect(html).toMatch(/\.was\s*\{\s*display:\s*none;?\s*\}/);
    style.remove();
  });
});
