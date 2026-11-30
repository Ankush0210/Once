// @vitest-environment happy-dom
// Shop pages whose own scripts fill in the price: setup reads them again after the scripts ran (READ_PAGE render, in
// the person's Chrome), the rule remembers it, and the person's name, address and pincode on such a page never reach
// a pick prompt. Every page and host here is invented; the extension is a fake.
import { describe, expect, it, vi } from 'vitest';
import { buildCandidates, pricePickPrompt, redactPersonal } from '../src/hybrid/candidates';
import { PHASE_TEXT, RENDER_REASON, setupPrice, type PageSnapshot, type SetupDeps, type SetupPhase } from '../src/hybrid/configure-price';
import { snapshotSender } from '../src/hybrid/dev-snapshot';
import { blankPrivateRegions } from '../src/hybrid/private-regions';
import { runPriceCheck } from '../src/hybrid/runs';
import { createSiteBridge } from '../src/hybrid/site-bridge';
import type { Install } from '../src/hybrid/storage';
import { demoWorld, install } from '../src/hybrid/testing';
import type { ExternalRuntime } from '../src/extension';

const URL_ = 'https://shop.example/p/copper-kettle';
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const page = (body: string) => `<!doctype html><html><head><title>Copper kettle | Shop Example</title></head><body>${body}</body></html>`;
// What a fetch gets: a shell the page's scripts fill in later.
const SHELL = page('<div id="root"></div><noscript>Turn on JavaScript</noscript>');
// The same page after its scripts ran, signed in: a name, a 6-digit pincode and a cart beside the price.
const RENDERED = page(`
<header class="top"><a href="/">Shop Example</a><div class="acct">Hello, Asha Verma</div><a class="cart" href="/cart">Cart 2</a></header>
<main><h1>Copper kettle</h1>
  <div class="pdp">
    <div class="price-row"><span class="now">₹1,299</span> <span class="mrp">M.R.P.: <s>₹1,499</s></span></div>
    <div><span>Deliver to</span> <b>Asha Verma</b> <span>560001</span></div>
    <div class="userLocation">Asha · 560001 · 2 items</div>
    <form class="pin-check"><label>Check pincode 560001</label><button>Check</button></form>
    <p>In stock</p>
  </div>
</main>`);
const PRIVATE = ['Asha', 'Verma', '560001', 'Cart 2'];
// A signed-in, script-built page: build-hash class names and div headers, so no region name says what is private.
const HASHED = page(`
<div class="_x9"><div class="_d1">Namaste Asha Verma</div><div class="_d2">asha.v92@mail.example</div><div class="_d3">SuperCoins 120</div></div>
<div class="CxhGGd"><div class="VU-ZEz">Copper kettle</div>
  <div class="hZ3P6w"><div class="Nx9bqj">₹1,299</div></div>
  <div class="_k4">Delivery by Tue, 3 Dec 560001 Change</div>
  <div class="_q1">Your last order #40312 placed 2 Nov for ₹2,140</div>
  <div class="_p2">Need help? Call +91 98450 12345 or 98450-12346, ₹129999 plan</div>
  <div class="_s5">In stock</div>
</div>`);
const HASHED_PRIVATE = ['asha.v92@mail.example', '560001', '40312', '98450', '12345', '12346', 'SuperCoins 120'];

/** The candidate id of `name` on `html`; `blank`: as read in a tab (regions blanked, session rules). */
const cid = (html: string, name: string, blank: boolean) => {
  const doc = parse(html);
  if (blank) blankPrivateRegions(doc);
  return buildCandidates(doc, URL_, { session: blank }).outline.candidates.find((c) => c.name === name)?.cid ?? 'none';
};
const picks = (price: string) => ({ picks: [{ key: 'price', cid: price }, { key: 'stock', cid: 'none' }] });

/** demoWorld with the extension's readPage: a fetch gets `fetched`, a render gets `rendered`. */
function world(fetched: string, rendered = RENDERED, other = true) {
  const w = demoWorld();
  const snaps: PageSnapshot[] = [];
  const html = { fetched, rendered };
  const readPage = vi.fn(async (url: string, opts?: { render?: boolean }) =>
    opts?.render ? { html: html.rendered, finalUrl: url, rendered: true } : { html: html.fetched, finalUrl: url });
  const deps: SetupDeps = { ...w.deps, readPage, ...(other && { renders: () => true }), snapshot: (s) => snaps.push(s) };
  return { ...w, deps, readPage, snaps, html };
}

describe('setup on a page its scripts fill in', () => {
  it('reads it again in a background tab, sets up on that, and the rule remembers to read it that way', async () => {
    const w = world(SHELL);
    w.cloud.setScript([{ json: picks(cid(RENDERED, '₹1,299', true)) }]);
    const phases: SetupPhase[] = [];
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: URL_ }, (p) => phases.push(p));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.values.price).toBe(1299);
    expect(r.binding.read).toBe('render');
    expect(w.readPage.mock.calls).toEqual([[URL_, undefined], [URL_, { render: true }]]);
    expect(phases).toEqual(['fetch', 'read', 'render', 'read', 'consent', 'cloud', 'done']);
    expect(PHASE_TEXT.render).toBe('Letting the page load in a background tab of your Chrome');
    expect(r.entry.reason).toMatch(/^0 candidate lines → read in a background tab of your Chrome → \d+ candidate lines → cloud picked c\d+ → code built the rule → live test passed$/);
    // The fetched shell where no price was found is kept for fixing the reader (dev only).
    expect(w.snaps).toHaveLength(1);
    expect(w.snaps[0]).toMatchObject({ url: URL_, mode: 'fetch', reason: 'Setup failed: no prices were found on this page.' });
  });

  it('the person\'s name, pincode, cart and forms on the rendered page never reach the prompt', async () => {
    const w = world(SHELL);
    w.cloud.setScript([{ json: picks(cid(RENDERED, '₹1,299', true)) }]);
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: URL_ });
    expect(r.ok).toBe(true);
    expect(w.consents).toHaveLength(1);
    expect(w.consents[0]).toContain('₹1,299');
    for (const s of PRIVATE) expect(w.consents[0], s).not.toContain(s);
    expect(w.cloud.calls[0]!.prompt.userText).toBe(w.consents[0]);
    expect(r.entry.sent).toBe(w.consents[0]);
  });

  it('a fetched page with numbers but no price: the cloud says so, and the rendered page gets a second, separate OK', async () => {
    const w = world(page('<main><h1>Copper kettle</h1><p>4.3 stars, 1,203 ratings</p></main>'));
    w.cloud.setScript([{ json: picks('none'), times: 1 }, { json: picks(cid(RENDERED, '₹1,299', true)) }]);
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: URL_ });
    expect(r.ok ? r.binding.read : r.entry.reason).toBe('render');
    expect(w.consents).toHaveLength(2);
    expect(w.device.calls).toHaveLength(0); // the static page is not worth a Nano try
    expect(r.entry.calls).toEqual({ L1: 0, L2: 2 });
    expect(r.entry.sent).toBe(`${w.consents[0]}\n---\n${w.consents[1]}`);
  });

  it('a page on this site is never rendered: no price fails as before', async () => {
    const w = world(SHELL, RENDERED, false);
    const phases: SetupPhase[] = [];
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: URL_ }, (p) => phases.push(p));
    expect(r).toMatchObject({ ok: false, error: 'Setup failed: no prices were found on this page.' });
    expect(phases).not.toContain('render');
    expect(w.readPage).toHaveBeenCalledTimes(1);
  });

  it('a rendered page with no price either fails clearly and is kept in both modes', async () => {
    const w = world(SHELL, SHELL);
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: URL_ });
    expect(r).toMatchObject({ ok: false, error: 'Setup failed: no prices were found on this page.' });
    expect(r.entry.reason).toBe(`0 candidate lines → ${RENDER_REASON} → 0 candidate lines`);
    expect(w.snaps.map((s) => s.mode)).toEqual(['fetch', 'render']);
    expect(w.cloud.calls).toHaveLength(0);
  });

  it('a failed render says why', async () => {
    const w = world(SHELL);
    w.readPage.mockImplementation(async (url: string, opts?: { render?: boolean }) => {
      if (opts?.render) throw new Error('shop.example did not finish loading in the background tab');
      return { html: SHELL, finalUrl: url };
    });
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: URL_ });
    expect(r).toMatchObject({ ok: false, error: 'Setup failed: could not load the page in a background tab (shop.example did not finish loading in the background tab).' });
  });
});

describe('runs', () => {
  async function setUp(w: ReturnType<typeof world>): Promise<Install> {
    w.cloud.setScript([{ json: picks(cid(w.html.fetched === SHELL ? RENDERED : w.html.fetched, '₹1,299', w.html.fetched === SHELL)) }]);
    const r = await setupPrice(w.deps, { id: 'i-price-drop', title: 'Price drop alert', url: URL_ });
    if (!r.ok) throw new Error(r.error);
    return install('price-drop', { url: URL_, target: 1000, every: 2 }, { state: { binding: r.binding } });
  }

  it('a rule saved for rendering reads in a background tab every run, with no model', async () => {
    const w = world(SHELL);
    const inst = await setUp(w);
    w.readPage.mockClear();
    w.snaps.length = 0;
    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ ok: true, level: 'L0', calls: { L1: 0, L2: 0 }, result: '₹1,299: not below 1000.00' });
    expect(r.entry.reason).toBe(`${RENDER_REASON} → price rule passed`);
    expect(w.readPage.mock.calls).toEqual([[URL_, { render: true }]]);
    expect(r.state.binding?.read).toBe('render');
    expect(w.snaps).toHaveLength(0);
  });

  it('a fetched rule that misses tries one render before healing, and keeps rendering after', async () => {
    const w = world(RENDERED); // set up while the price was in the fetched page
    const inst = await setUp(w);
    expect(inst.state.binding?.read).toBeUndefined();
    w.html.fetched = SHELL; // the shop now fills it in with scripts
    const calls = w.cloud.calls.length;
    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ ok: true, level: 'L0', calls: { L1: 0, L2: 0 } });
    expect(r.entry.reason).toBe(`price rule failed (price rule found 0 elements) → ${RENDER_REASON} → price rule passed`);
    expect(r.state.binding?.read).toBe('render');
    expect(w.device.calls).toHaveLength(0);
    expect(w.cloud.calls).toHaveLength(calls);
    expect(w.snaps.map((s) => s.mode)).toEqual(['fetch']);
  });

  it('a rendered rule that misses heals on the rendered page and stays a rendered rule', async () => {
    const w = world(SHELL);
    const inst = await setUp(w);
    w.html.rendered = RENDERED.replace('<span class="now">', '<span class="sell-price">');
    w.device.setScript([{ json: picks(cid(w.html.rendered, '₹1,299', true)) }]);
    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', step: 'heal' });
    expect(r.state.binding?.read).toBe('render');
    expect(w.readPage).toHaveBeenLastCalledWith(URL_, { render: true });
    for (const s of PRIVATE) expect(w.device.calls[0]!.prompt.userText, s).not.toContain(s);
  });
});

describe('blankPrivateRegions', () => {
  it('blanks the site header, nav, forms, address and account or location regions, and keeps the product', () => {
    const doc = parse(RENDERED);
    blankPrivateRegions(doc);
    const text = doc.body.textContent ?? '';
    for (const s of PRIVATE) expect(text, s).not.toContain(s);
    expect(text).toContain('Copper kettle');
    expect(text).toContain('₹1,299');
    expect(text).toContain('M.R.P.');
    expect(text).toContain('In stock');
    expect(doc.querySelectorAll('header, form, .userLocation').length).toBe(3); // elements stay, so rules still match
  });

  it('a page wrapper named like the person (user-logged-in) and an article header are not blanked', () => {
    const doc = parse(page(`<header><h1 class="logo">Shop Example</h1><span>Hi, Asha</span></header>
      <div class="user-logged-in"><article><header><h1>Copper kettle</h1><span class="now">₹1,299</span></header></article></div>`));
    blankPrivateRegions(doc);
    const text = doc.body.textContent ?? '';
    expect(text).toContain('Copper kettle');
    expect(text).toContain('₹1,299');
    expect(text).not.toContain('Asha');
    expect(text).not.toContain('Shop Example');
  });

  it('a greeting beside the price blanks only the greeting', () => {
    const doc = parse(page('<main><h1>Kettle</h1><div><span class="now">₹1,299</span><div><span>Delivering to</span> <b>Asha</b> 110001</div></div></main>'));
    blankPrivateRegions(doc);
    expect(doc.body.textContent).toContain('₹1,299');
    expect(doc.body.textContent).not.toMatch(/Asha|110001/);
  });

  it('alt and label text in blanked regions goes too', () => {
    const doc = parse(page('<header><img alt="Asha Verma" src="data:,"><button aria-label="Account of Asha">A</button></header><main><h1>Kettle</h1></main>'));
    blankPrivateRegions(doc);
    expect(doc.body.innerHTML).not.toContain('Asha');
  });
});

describe('site bridge render option', () => {
  const EXT = 'abcdefghijklmnopabcdefghijklmnop';
  function bridge() {
    const sent: unknown[] = [];
    const rt: ExternalRuntime = {
      sendMessage(_id, msg, cb) {
        sent.push(msg);
        const m = msg as { url: string; render?: boolean };
        setTimeout(() => cb({ ok: true, status: 200, finalUrl: m.url, html: '<p>₹1</p>', ...(m.render && { rendered: true }) }), 0);
      },
    };
    const same = vi.fn(async (url: string) => `same:${url}`);
    return { sent, same, b: createSiteBridge({ extensionId: EXT, pageOrigin: 'http://localhost:5173', fetchSame: same, runtime: () => rt }) };
  }

  it('asks the extension to render other sites only when told, and says it rendered', async () => {
    const { b, sent } = bridge();
    expect(await b.readPage(URL_)).toEqual({ html: '<p>₹1</p>', finalUrl: URL_ });
    expect(await b.readPage(URL_, { render: true })).toEqual({ html: '<p>₹1</p>', finalUrl: URL_, rendered: true });
    expect(sent).toEqual([{ t: 'READ_PAGE', url: URL_ }, { t: 'READ_PAGE', url: URL_, render: true }]);
    expect(b.renders(URL_)).toBe(true);
  });

  it('pages on this site are fetched as they are, render or not', async () => {
    const { b, sent, same } = bridge();
    const demo = 'http://localhost:5173/demo-pages/product';
    expect(await b.readPage(demo, { render: true })).toEqual({ html: `same:${demo}`, finalUrl: demo });
    expect(b.renders(demo)).toBe(false);
    expect(b.renders('not a url')).toBe(false);
    expect(sent).toEqual([]);
    expect(same).toHaveBeenCalledTimes(1);
  });
});

describe('dev snapshots', () => {
  it('are sent only on the dev server, capped, to /__page-snapshot', async () => {
    const post = vi.fn(async () => new Response(null, { status: 204 }));
    expect(snapshotSender(false, post)).toBeUndefined();
    snapshotSender(true, post)!({ url: URL_, mode: 'render', reason: 'no price', html: 'x'.repeat(5_000_000) });
    expect(post).toHaveBeenCalledTimes(1);
    const [path, init] = post.mock.calls[0]! as unknown as [string, RequestInit];
    expect(path).toBe('/__page-snapshot');
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
    const body = JSON.parse(String(init.body)) as PageSnapshot;
    expect(body).toMatchObject({ url: URL_, mode: 'render', reason: 'no price' });
    expect(body.html.length).toBeLessThan(3_000_000);
  });

  it('leave out token metas and data attributes, and keep the product metas', async () => {
    const shell = SHELL.replace('<title>', '<meta name="csrf-token" content="tok-abc123"><meta property="og:title" content="Copper kettle"><title>')
      .replace('<div id="root">', '<div id="root" data-user-email="asha@mail.example" data-testid="root">');
    const w = world(shell, shell);
    await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: URL_ });
    expect(w.snaps).toHaveLength(2);
    for (const s of w.snaps) {
      expect(s.html).not.toMatch(/tok-abc123|csrf-token|asha@mail\.example|data-user-email/);
      expect(s.html).toContain('og:title');
      expect(s.html).toContain('data-testid="root"');
    }
  });

  it('a failed post never breaks setup', async () => {
    const post = vi.fn(async () => { throw new Error('offline'); });
    expect(() => snapshotSender(true, post)!({ url: URL_, mode: 'fetch', reason: '', html: '' })).not.toThrow();
  });
});

describe('pages read in a tab: script-built and signed in', () => {
  it('keeps only priced and stock lines, and redacts email, phone, order number and pincode before any prompt', async () => {
    const w = world(SHELL, HASHED);
    w.cloud.setScript([{ json: picks(cid(HASHED, '₹1,299', true)) }]);
    const r = await setupPrice(w.deps, { id: 'i1', title: 'Price drop alert', url: URL_ });
    expect(r.ok ? r.binding.read : r.error).toBe('render');
    const sent = w.consents[0]!;
    expect(sent).toContain('₹1,299');
    expect(sent).toContain('In stock');
    for (const s of HASHED_PRIVATE) expect(sent, s).not.toContain(s);
    expect(r.entry.sent).toBe(sent);
    // The rule keys on page structure, not on build hashes that change with the shop's next deploy.
    if (r.ok) for (const h of ['CxhGGd', 'hZ3P6w', 'Nx9bqj', '_x9']) expect(r.binding.priceLocator?.css, h).not.toContain(h);
  });

  it('the same page fetched without the session keeps its digit lines as before', () => {
    const doc = parse(HASHED);
    expect(buildCandidates(doc, URL_).outline.candidates.some((c) => c.name === 'SuperCoins 120')).toBe(true);
    expect(buildCandidates(doc, URL_, { session: true }).outline.candidates.some((c) => c.name === 'SuperCoins 120')).toBe(false);
  });

  it('redactPersonal takes out contact and order details and leaves prices', () => {
    expect(redactPersonal('Mail asha@mail.example, call +91 98450 12345 or 080-2345-6789, order #40312, pin 560001'))
      .toBe('Mail [email], call [phone] or [phone], order #[number], pin [pincode]');
    for (const price of ['₹1,29,999', '₹129999', 'Rs. 560001', '1 299,00 €', '$24.99', 'INR 1,299']) expect(redactPersonal(price)).toBe(price);
  });

  it('a heal prompt on a tab-read page redacts the saved sample and earlier failures too', () => {
    const doc = parse(HASHED);
    blankPrivateRegions(doc);
    const c = buildCandidates(doc, URL_, { session: true });
    const p = pricePickPrompt(c, { text: '₹1,299', near: 'Deliver to 560001, asha@mail.example' }, ['the picked text "order #40312" is not a price']);
    expect(p.userText).not.toMatch(/560001|asha@mail|40312/);
    expect(p.text).not.toMatch(/560001|asha@mail|40312/);
  });
});

describe('runs on pages read in a tab', () => {
  const V2 = RENDERED.replace('<span class="now">', '<span class="sell-price">');

  it('a fetched rule that misses on the fetch and on the tab read heals on the fetched page and stays a fetched rule', async () => {
    const w = world(RENDERED);
    w.cloud.setScript([{ json: picks(cid(RENDERED, '₹1,299', false)) }]);
    const set = await setupPrice(w.deps, { id: 'i-price-drop', title: 'Price drop alert', url: URL_ });
    if (!set.ok) throw new Error(set.error);
    expect(set.binding.read).toBeUndefined();
    const inst = install('price-drop', { url: URL_, target: 1000, every: 2 }, { state: { binding: set.binding } });
    w.html.fetched = V2; // a new layout, the same in a fetch and in a tab
    w.html.rendered = V2;
    w.device.setScript([{ json: picks(cid(V2, '₹1,299', false)) }]);
    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1', step: 'heal' });
    expect(r.entry.reason).toBe(`price rule failed (price rule found 0 elements) → ${RENDER_REASON} → price rule failed (price rule found 0 elements) → Nano re-located the price → healed`);
    expect(r.state.binding?.read).toBeUndefined();
    expect(w.device.calls).toHaveLength(1);
  });

  it('heals on the tab read when the fetched page has nothing to pick from, and then reads in a tab', async () => {
    const w = world(RENDERED);
    w.cloud.setScript([{ json: picks(cid(RENDERED, '₹1,299', false)) }]);
    const set = await setupPrice(w.deps, { id: 'i-price-drop', title: 'Price drop alert', url: URL_ });
    if (!set.ok) throw new Error(set.error);
    const inst = install('price-drop', { url: URL_, target: 1000, every: 2 }, { state: { binding: set.binding } });
    w.html.fetched = SHELL;
    w.html.rendered = V2;
    w.device.setScript([{ json: picks(cid(V2, '₹1,299', true)) }]);
    const r = await runPriceCheck(w.deps, inst);
    expect(r.entry).toMatchObject({ ok: true, level: 'L1' });
    expect(r.state.binding?.read).toBe('render');
    for (const s of PRIVATE) expect(w.device.calls[0]!.prompt.userText, s).not.toContain(s);
  });

  async function renderRule(w: ReturnType<typeof world>): Promise<Install> {
    w.cloud.setScript([{ json: picks(cid(RENDERED, '₹1,299', true)) }]);
    const set = await setupPrice(w.deps, { id: 'i-price-drop', title: 'Price drop alert', url: URL_ });
    if (!set.ok) throw new Error(set.error);
    w.html.rendered = V2;
    w.device.setAvailable(false);
    return install('price-drop', { url: URL_, target: 1000, every: 2 }, { allowCloud: true, state: { binding: set.binding } });
  }

  it('a scheduled run never sends a tab-read page to the cloud, even with cloud help on', async () => {
    const w = world(SHELL);
    const inst = await renderRule(w);
    const { confirmCloud: _gone, ...unattended } = w.deps;
    const calls = w.cloud.calls.length;
    const r = await runPriceCheck(unattended, inst);
    expect(r.entry.ok).toBe(false);
    expect(r.entry.calls.L2).toBe(0);
    expect(r.entry.sent).toBeUndefined();
    expect(r.entry.reason).toContain('nothing is sent without your OK');
    expect(w.cloud.calls).toHaveLength(calls);
  });

  it('a run someone is watching shows the exact list first, and sends nothing on No', async () => {
    const w = world(SHELL);
    const inst = await renderRule(w);
    const calls = w.cloud.calls.length;
    const consents = w.consents.length;
    w.setConsent(false);
    const no = await runPriceCheck(w.deps, inst);
    expect(w.consents).toHaveLength(consents + 1);
    expect(no.entry).toMatchObject({ ok: false, calls: { L1: 0, L2: 0 } });
    expect(no.entry.reason).toContain('you chose not to send');
    expect(w.cloud.calls).toHaveLength(calls);
    w.setConsent(true);
    w.cloud.setScript([{ json: picks(cid(V2, '₹1,299', true)) }]);
    const yes = await runPriceCheck(w.deps, inst);
    expect(yes.entry).toMatchObject({ ok: true, level: 'L2', calls: { L2: 1 } });
    expect(yes.entry.sent).toBe(w.consents[w.consents.length - 1]);
    expect(yes.state.binding?.read).toBe('render');
  });
});

describe('blankPrivateRegions keeps the product on unusual page shapes', () => {
  it('a form that wraps the whole page is content, and the form inside it is still blanked', () => {
    const doc = parse(page('<form id="pageForm"><h1>Copper kettle</h1><div class="pdp"><span class="now">₹1,299</span></div><form class="pin-check">Pincode 560001</form></form>'));
    blankPrivateRegions(doc);
    expect(doc.body.textContent).toContain('₹1,299');
    expect(doc.body.textContent).not.toContain('560001');
  });

  it('a page wrapper named like an account region, on a page with no h1, keeps the price and blanks the parts inside', () => {
    const doc = parse(page(`<div id="app" class="account-page"><div class="title">Copper kettle, 1.7 litre, brushed copper finish with a wooden handle</div>
      <span class="now">₹1,299</span><p>Free returns within 10 days of delivery, no questions asked, on every order.</p>
      <div class="address-box">Asha Verma, 12 Lake Road, 560001</div></div>`));
    blankPrivateRegions(doc);
    expect(doc.body.textContent).toContain('₹1,299');
    expect(doc.body.textContent).not.toMatch(/Asha|560001/);
    expect(buildCandidates(doc, URL_, { session: true }).outline.candidates.map((c) => c.name)).toContain('₹1,299');
  });

  it('utility classes (user-select-none) and the add-to-cart box do not blank the price', () => {
    const doc = parse(page(`<main><h1>Copper kettle</h1><span class="price user-select-none">₹1,299</span>
      <div class="add-to-cart-box"><span class="buy">₹1,249 with coupon</span><button>Add to cart</button></div>
      <div class="mini-cart">2 items</div></main>`));
    blankPrivateRegions(doc);
    const text = doc.body.textContent ?? '';
    expect(text).toContain('₹1,299');
    expect(text).toContain('₹1,249');
    expect(text).not.toContain('2 items');
  });
});

describe('tab reads from the page go one at a time', () => {
  it('three automations due together each get the whole timeout for their own read', async () => {
    vi.useFakeTimers();
    try {
      const sent: number[] = [];
      let busy = false;
      let overlap = false;
      const rt: ExternalRuntime = {
        sendMessage(_id, msg, cb) {
          if (busy) overlap = true;
          busy = true;
          sent.push(Date.now());
          const m = msg as { url: string };
          setTimeout(() => { busy = false; cb({ ok: true, status: 200, finalUrl: m.url, html: '<p>₹1</p>', rendered: true }); }, 25_000);
        },
      };
      const b = createSiteBridge({ extensionId: 'abcdefghijklmnopabcdefghijklmnop', pageOrigin: 'http://localhost:5173', fetchSame: async () => '', runtime: () => rt, renderTimeoutMs: 30_000 });
      const all = Promise.all([1, 2, 3].map((n) => b.readPage(`https://shop.example/p/${n}`, { render: true })));
      await vi.advanceTimersByTimeAsync(80_000);
      expect((await all).map((r) => r.rendered)).toEqual([true, true, true]);
      expect(overlap).toBe(false);
      expect(sent[2]! - sent[0]!).toBeGreaterThanOrEqual(50_000);
    } finally {
      vi.useRealTimers();
    }
  });
});
