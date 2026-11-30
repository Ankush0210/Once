import { describe, expect, it } from 'vitest';
import { DEMO_ORIGIN, PLACEHOLDER_PNG } from '../src/testing';
import { FakeTabDriver } from '../src/testing/fake-tab-driver';

const SHOP = `${DEMO_ORIGIN}/demo/shop`;

async function handleOf(d: FakeTabDriver, tabId: number, css: string) {
  const [h] = await d.query(tabId, { css });
  if (!h) throw new Error(`nothing matches ${css}`);
  return h;
}

describe('FakeTabDriver', () => {
  it('runs a scripted click → navigation → type sequence on the snapshots', async () => {
    const d = new FakeTabDriver();
    const { tabId } = await d.open(SHOP, { background: false });
    expect(d.doc(tabId).title).toBe('Demo Shop');

    // type + submit: the GET form carries the field into the results URL
    const search = await handleOf(d, tabId, '[data-testid=search-input]');
    expect(await d.act(tabId, search, { type: 'type', text: 'kettle', submit: true })).toEqual({ ok: true, value: undefined });
    expect(await d.url(tabId)).toBe(`${SHOP}/search?q=kettle`);

    // click a link: navigates by href
    await d.act(tabId, await handleOf(d, tabId, '[data-testid=result-link]'), { type: 'click' });
    expect(await d.url(tabId)).toBe(`${SHOP}/product/kettle`);

    // the demo behavior reacts to Add to cart
    await d.act(tabId, await handleOf(d, tabId, '[data-testid=add-to-cart]'), { type: 'click' });
    expect(await d.readText(tabId, { css: '[data-testid=cart-status]' }, 'text')).toBe('Added to cart: Blue enamel kettle');

    // type into a field that stays on the page
    const again = await handleOf(d, tabId, '[data-testid=search-input]');
    await d.act(tabId, again, { type: 'type', text: 'tea' });
    expect(await d.readText(tabId, again, 'value')).toBe('tea');
    expect(d.history.map((h) => new URL(h.url).pathname)).toEqual(['/demo/shop', '/demo/shop/search', '/demo/shop/product/kettle']);
  });

  it('fires DOM events for type, select and check', async () => {
    const d = new FakeTabDriver();
    const { tabId } = await d.open(`${DEMO_ORIGIN}/demo/portal/tickets`, { background: false });
    const doc = d.doc(tabId);
    const events: string[] = [];
    for (const t of ['input', 'change', 'click', 'mousedown']) doc.addEventListener(t, (e) => events.push(`${t}:${(e.target as Element).id}`));
    await d.act(tabId, await handleOf(d, tabId, '#ticket-title'), { type: 'type', text: 'Printer jams' });
    await d.act(tabId, await handleOf(d, tabId, '#ticket-priority'), { type: 'select', option: 'high' });
    expect(events).toEqual(['input:ticket-title', 'change:ticket-title', 'input:ticket-priority', 'change:ticket-priority']);
    expect((doc.querySelector('#ticket-priority') as HTMLSelectElement).value).toBe('High');
    expect(await d.act(tabId, await handleOf(d, tabId, '#ticket-priority'), { type: 'select', option: 'Never' })).toMatchObject({ ok: false });

    await d.act(tabId, await handleOf(d, tabId, '#submit-ticket'), { type: 'click' });
    expect(events).toContain('mousedown:submit-ticket');
    const u = new URL(await d.url(tabId));
    expect(u.pathname).toBe('/demo/portal/tickets');
    expect(u.searchParams.get('title')).toBe('Printer jams');
    expect(u.searchParams.get('priority')).toBe('High');

    const box = new FakeTabDriver({ pages: { [`${DEMO_ORIGIN}/x`]: '<html><body><label><input id="ok" type="checkbox"> Agree</label></body></html>' } });
    const t2 = (await box.open(`${DEMO_ORIGIN}/x`, { background: false })).tabId;
    await box.act(t2, await handleOf(box, t2, '#ok'), { type: 'check', checked: true });
    expect((box.doc(t2).querySelector('#ok') as HTMLInputElement).checked).toBe(true);
  });

  it('presses Enter to submit the focused form and follows a submit button', async () => {
    const d = new FakeTabDriver();
    const { tabId } = await d.open(SHOP, { background: false });
    const input = await handleOf(d, tabId, '#search-input');
    await d.act(tabId, input, { type: 'type', text: 'mug' });
    await d.act(tabId, input, { type: 'press', key: 'Enter' });
    expect(await d.url(tabId)).toBe(`${SHOP}/search?q=mug`);

    await d.navigate(tabId, '/demo/shop/checkout');
    await d.act(tabId, await handleOf(d, tabId, '[data-testid=place-order]'), { type: 'click' });
    expect(new URL(await d.url(tabId)).pathname).toBe('/demo/shop/order');
    expect(await d.readText(tabId, { css: 'h1' }, 'text')).toBe('Order O-1001 placed');
  });

  it('outlines interactive elements with cids that fingerprintOf resolves', async () => {
    const d = new FakeTabDriver({ layout: 'v2' });
    const { tabId } = await d.open(`${SHOP}/product/kettle`, { background: false });
    const o = await d.outline(tabId, 'interactive');
    expect(o.url).toBe(`${SHOP}/product/kettle`);
    expect(o.candidates.map((c) => `${c.role}|${c.name}`)).toEqual([
      'link|Cart (0)', 'link|Demo Shop', 'searchbox|Product search', 'button|Find products', 'button|Add to basket', 'button|Delete account',
    ]);
    expect(o.estTokens).toBeGreaterThan(0);
    const add = o.candidates.find((c) => c.name === 'Add to basket')!;
    const f = await d.fingerprintOf(tabId, add.cid);
    expect(f.fingerprint).toMatchObject({ role: 'button', name: 'Add to basket', tag: 'button' });
    expect((await d.query(tabId, f.locator)).map((h) => h.id)).toEqual([f.handle.id]);
    await expect(d.fingerprintOf(tabId, 'c99')).rejects.toThrow();

    const fields = await d.outline(tabId, 'fields');
    expect(fields.candidates.some((c) => c.text === '$24.99')).toBe(true);
  });

  it('keeps one handle per element, and handles go stale on navigation', async () => {
    const d = new FakeTabDriver();
    const { tabId } = await d.open(SHOP, { background: false });
    const a = await handleOf(d, tabId, '#cart-link');
    const b = await handleOf(d, tabId, '[data-testid=cart-link]');
    expect(a.id).toBe(b.id);
    await d.act(tabId, a, { type: 'click' });
    expect(new URL(await d.url(tabId)).pathname).toBe('/demo/shop/cart');
    expect(await d.act(tabId, a, { type: 'click' })).toMatchObject({ ok: false, error: { code: 'TARGET_NOT_FOUND' } });
  });

  it('never types into or reads password fields', async () => {
    const d = new FakeTabDriver();
    const { tabId } = await d.open(`${DEMO_ORIGIN}/demo/portal/signin`, { background: false });
    const pw = await handleOf(d, tabId, '#signin-password');
    expect(await d.act(tabId, pw, { type: 'type', text: 'hunter2' })).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    (d.doc(tabId).querySelector('#signin-password') as HTMLInputElement).value = 'secret';
    expect(await d.readText(tabId, pw, 'value')).toBe('');
  });

  it('waits, reads lists, serves extra pages and unknown URLs, screenshots and closes', async () => {
    const d = new FakeTabDriver({ pages: { [`${DEMO_ORIGIN}/hostile`]: '<html><head><title>H</title></head><body><ul id="l"><li>a</li><li>b</li></ul></body></html>' } });
    const { tabId } = await d.open(`${DEMO_ORIGIN}/hostile?x=1`, { background: true });
    expect(d.opened[0]).toMatchObject({ background: true });
    expect(await d.readText(tabId, { css: '#l' }, 'list')).toEqual(['a', 'b']);
    expect(await d.waitFor(tabId, { state: 'text', text: 'A' }, 100)).toEqual({ ok: true, value: undefined });
    expect(await d.waitFor(tabId, { state: 'url', pattern: '/hostile' }, 100)).toMatchObject({ ok: true });
    expect(await d.waitFor(tabId, { state: 'visible', locator: { css: '#nope' } }, 100)).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
    expect(await d.waitFor(tabId, { state: 'hidden', locator: { css: '#nope' } }, 100)).toMatchObject({ ok: true });
    expect(await d.screenshot(tabId)).toEqual(PLACEHOLDER_PNG);
    expect(await d.html(tabId)).toContain('<li>a</li>');

    await d.navigate(tabId, 'https://elsewhere.example/page');
    expect(await d.url(tabId)).toBe('https://elsewhere.example/page');
    expect(d.doc(tabId).title).toBe('Not found');

    const reused = await d.open(SHOP, { background: false, reuseTabId: tabId });
    expect(reused.tabId).toBe(tabId);
    await d.close(tabId);
    expect(d.closed).toEqual([tabId]);
    await expect(d.url(tabId)).rejects.toThrow();
  });

  it('loads the layout it is set to', async () => {
    const d = new FakeTabDriver({ layout: 'v2' });
    const { tabId } = await d.open(`${SHOP}/product/kettle`, { background: false });
    expect(d.doc(tabId).querySelector('[data-testid]')).toBeNull();
    d.layout = 'v1';
    await d.navigate(tabId, `${SHOP}/product/kettle`);
    expect(d.doc(tabId).querySelector('[data-testid=add-to-cart]')).not.toBeNull();
    const hidden = new FakeTabDriver({ visible: false });
    const t = (await hidden.open(SHOP, { background: false })).tabId;
    expect(await hidden.screenshot(t)).toBeNull();
  });
});
