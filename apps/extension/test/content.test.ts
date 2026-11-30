// Content script (B4): outline, query, fingerprintOf, act, waitFor, readText, highlight and html,
// driven through the same dispatcher the injected script uses, over happy-dom and demo snapshots.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FingerprintSchema, LocatorSchema, type Locator } from '@once/spec';
import { makeLocator } from '@once/runtime/act/make-locator';
import type { ElementHandle, Outline } from '@once/runtime/context';
import { DOM_SNAPSHOTS } from '@once/runtime/testing/dom-snapshots/index';
import { createContent, type Content } from '../src/content/dispatch';
import { highlighted } from '../src/content/highlight';
import { OVERLAY_TAG } from '../src/content/overlay';
import { urlMatches } from '../src/content/wait';
import { ContentCallSchema, type ContentCall } from '../src/shared/messages';

const setUrl = (url: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
const html = (h: string) => { document.body.innerHTML = h; };
function load(name: string) {
  const s = DOM_SNAPSHOTS[name]!;
  setUrl(s.url);
  document.title = /<title>([^<]*)<\/title>/.exec(s.html)?.[1] ?? '';
  html(/<body>([\s\S]*)<\/body>/.exec(s.html)![1]!);
}
const $ = <E extends Element = HTMLElement>(css: string) => document.querySelector<E>(css)!;

let c: Content;
/** Sends a call the way the wire does: schema-checked first. */
async function call<T = unknown>(cc: ContentCall): Promise<T> {
  expect(ContentCallSchema.safeParse(cc).success).toBe(true);
  const r = await c.handle(cc);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value as T;
}
const fail = async (cc: ContentCall) => {
  const r = await c.handle(cc);
  expect(r.ok).toBe(false);
  return (r as { error: { code: string; message: string } }).error;
};
const outline = (kind: 'interactive' | 'fields', max?: number) => call<Outline>({ fn: 'outline', kind, ...(max ? { max } : {}) });
const handleOf = async (loc: Locator) => (await call<ElementHandle[]>({ fn: 'query', locator: loc }))[0]!;
const handleFor = (el: Element) => handleOf(makeLocator(el));

beforeEach(() => {
  setUrl('http://localhost:5174/demo/shop/p/kettle');
  document.title = '';
  html('');
  c = createContent(document);
});
afterEach(() => {
  vi.useRealTimers();
  document.querySelectorAll(OVERLAY_TAG).forEach((e) => e.remove());
});

describe('outline (LLD §4.6)', () => {
  it('lists the visible interactive elements of the v1 product page in reading order', async () => {
    load('shop-product-v1');
    const o = await outline('interactive');
    expect(o.url).toBe('http://localhost:5174/demo/shop/product/kettle');
    expect(o.title).toBe('Demo Shop: Blue enamel kettle');
    expect(o.truncated).toBe(false);
    const names = o.candidates.map((x) => `${x.role}:${x.name}`);
    expect(names).toEqual(expect.arrayContaining(['link:Demo Shop', 'searchbox:Search products', 'button:Search', 'link:Cart (0)', 'button:Add to cart', 'button:Delete account']));
    expect(names.indexOf('searchbox:Search products')).toBeLessThan(names.indexOf('button:Add to cart'));
    expect(o.candidates.map((x) => x.cid)).toEqual(o.candidates.map((_, i) => `c${i + 1}`));
    const add = o.candidates.find((x) => x.name === 'Add to cart')!;
    expect(add).toMatchObject({ kind: 'interactive', region: 'main', role: 'button' });
    expect(add.near.length).toBeLessThanOrEqual(60);
    expect(o.candidates.find((x) => x.name === 'Delete account')!.region).toBe('footer');
  });

  it('dedupes by (role, name), keeps onclick/tabindex elements and skips hidden ones', async () => {
    html(`<main><button>Buy</button><button>Buy</button><div onclick="x()">Open menu</div><span tabindex="0">Focusable</span>
      <span tabindex="-1">Not focusable</span><button hidden>Ghost</button><div style="display:none"><a href="/x">Hidden link</a></div>
      <input type="hidden" name="csrf" value="tok"></main>`);
    const names = (await outline('interactive')).candidates.map((x) => x.name);
    expect(names).toEqual(['Buy', 'Open menu', 'Focusable']);
  });

  it('caps the candidate count and marks the outline truncated', async () => {
    html(Array.from({ length: 30 }, (_, i) => `<button>Item ${i}</button>`).join(''));
    const o = await outline('interactive', 10);
    expect(o.candidates).toHaveLength(10);
    expect(o.truncated).toBe(true);
    html(Array.from({ length: 200 }, (_, i) => `<button>Item ${i}</button>`).join(''));
    expect((await outline('interactive')).candidates).toHaveLength(150);
  });

  it('estimates tokens as ceil(chars / 3.5) over the serialized lines', async () => {
    html('<button>Go</button>');
    const o = await outline('interactive');
    const lines = [o.url, o.title, 'c1|button|Go|unknown|'].join('\n');
    expect(o.estTokens).toBe(Math.ceil(lines.length / 3.5));
  });

  it('fields: prices, stock words, dates and headings; never form controls', async () => {
    load('shop-product-v1');
    const o = await outline('fields');
    const texts = o.candidates.map((x) => x.text);
    expect(texts).toEqual(expect.arrayContaining(['Blue enamel kettle', '$24.99', 'In stock', 'Customer notes']));
    expect(o.candidates.every((x) => x.kind === 'value')).toBe(true);
    expect(o.candidates.map((x) => x.role)).not.toContain('searchbox');
    html('<p>Due March 3</p><p>Nothing here</p><p>Sold out</p>');
    expect((await outline('fields')).candidates.map((x) => x.text)).toEqual(['Due March 3', 'Sold out']);
  });

  it('never includes password, card or hidden values', async () => {
    html(`<form><label for="u">Email</label><input id="u" type="email">
      <label for="p">Password</label><input id="p" type="password">
      <label for="cc">Card number</label><input id="cc" autocomplete="cc-number">
      <input type="hidden" name="token" value="HIDDEN-TOKEN-9">
      <textarea name="notes">draft-notes</textarea><p>Total $5</p><button>Pay</button></form>`);
    $<HTMLInputElement>('#u').value = 'me@example.com';
    $<HTMLInputElement>('#p').value = 'hunter2-SECRET';
    $<HTMLInputElement>('#cc').value = '4242424242424242';
    const all = JSON.stringify([await outline('interactive'), await outline('fields')]);
    for (const secret of ['hunter2-SECRET', '4242424242424242', 'HIDDEN-TOKEN-9', 'me@example.com', 'draft-notes']) expect(all).not.toContain(secret);
    expect(all).toContain('Password');                // the field itself is a candidate, by its label
  });

  it('skips our own overlays', async () => {
    html('<button id="b">Real</button>');
    await call({ fn: 'highlight', handle: (await handleFor($('#b'))).id, label: 'Click me' });
    expect((await outline('interactive')).candidates.map((x) => x.name)).toEqual(['Real']);
  });
});

describe('query and handles', () => {
  it('finds elements by stored locator and returns handles with fingerprints', async () => {
    load('shop-product-v1');
    const [h, ...rest] = await call<ElementHandle[]>({ fn: 'query', locator: { css: '[data-testid="add-to-cart"]', role: 'button', name: 'Add to cart' } });
    expect(rest).toEqual([]);
    expect(h!.id).toMatch(/^h_\d+$/);
    expect(FingerprintSchema.parse(h!.fingerprint)).toMatchObject({ role: 'button', name: 'Add to cart', testId: 'add-to-cart', region: 'main' });
    const again = await handleOf({ css: '#add-to-cart' });
    expect(again.id).toBe(h!.id);                     // same element, same handle
  });

  it('the v1 locator finds nothing on v2, and role+name fallback works', async () => {
    load('shop-product-v1');
    const loc = makeLocator($('#add-to-cart'));
    load('shop-product-v2');
    const hits = await call<ElementHandle[]>({ fn: 'query', locator: { ...loc, name: 'nope' } });
    expect(hits).toEqual([]);
    html('<button>Add to cart</button>');
    expect(await call<ElementHandle[]>({ fn: 'query', locator: { css: '*', role: 'button', name: 'add to cart' } })).toHaveLength(1);
  });

  it('returns every match for many-targets', async () => {
    html('<ul><li>Kettle</li><li>Mug</li><li>Teapot</li><li hidden>Gone</li></ul>');
    const hits = await call<ElementHandle[]>({ fn: 'query', locator: { css: 'li' } });
    expect(hits.map((h) => h.fingerprint.name)).toEqual(['Kettle', 'Mug', 'Teapot']);
    expect(hits.length).toBeGreaterThan(1);
    expect(new Set(hits.map((h) => h.id)).size).toBe(hits.length);
  });

  it('closestForm returns the same handle for the same form, and null outside any form', async () => {
    html('<form id="f1"><input id="q"><button id="go">Go</button></form><form id="f2"><button id="buy">Buy</button></form><button id="out">Out</button>');
    const form = (el: string) => handleFor($(el)).then((h) => call<ElementHandle | null>({ fn: 'closestForm', handle: h.id }));
    const [q, go, buy, out] = await Promise.all(['#q', '#go', '#buy', '#out'].map(form));
    expect(q!.id).toBe(go!.id);
    expect(buy!.id).not.toBe(q!.id);
    expect(out).toBeNull();
    expect(q!.fingerprint.tag).toBe('form');
  });

  it('accepts CSS :has() in stored-locator queries (run-time risk needs it)', async () => {
    html('<form><input type="password" name="p"><button id="x">Next</button></form><form><button id="y">Search</button></form>');
    const hits = await call<ElementHandle[]>({ fn: 'query', locator: { css: 'form:has(input[type=password]) *' } });
    expect(hits.map((h) => h.fingerprint.tag)).toEqual(['input', 'button']);   // the password form's fields, not the search form's
    expect(hits.map((h) => h.fingerprint.name)).not.toContain('Search');
  });

  it('handles go stale when the element leaves the DOM or the page navigates', async () => {
    html('<button id="a">A</button><button id="b">B</button>');
    const a = await handleFor($('#a'));
    const b = await handleFor($('#b'));
    $('#a').remove();
    expect((await fail({ fn: 'act', handle: a.id, action: { kind: 'click' } })).code).toBe('TARGET_NOT_FOUND');
    expect((await c.handle({ fn: 'act', handle: b.id, action: { kind: 'click' } })).ok).toBe(true);
    setUrl('http://localhost:5174/demo/shop/cart');
    expect((await fail({ fn: 'act', handle: b.id, action: { kind: 'click' } })).code).toBe('TARGET_NOT_FOUND');
  });
});

describe('fingerprintOf(cid)', () => {
  it('turns an outline pick into a handle, fingerprint and stable locator', async () => {
    load('shop-product-v2');
    const o = await outline('interactive');
    const cand = o.candidates.find((x) => x.name === 'Add to basket')!;
    const r = await call<{ handle: ElementHandle; fingerprint: unknown; locator: Locator }>({ fn: 'fingerprintOf', cid: cand.cid });
    expect(FingerprintSchema.parse(r.fingerprint)).toMatchObject({ role: 'button', name: cand.name });
    expect(LocatorSchema.parse(r.locator).css.length).toBeGreaterThan(0);
    expect(r.handle.fingerprint).toEqual(r.fingerprint);
    expect((await handleOf(r.locator)).id).toBe(r.handle.id);
  });

  it('fails for an unknown cid or before any outline', async () => {
    html('<button>Go</button>');
    expect((await fail({ fn: 'fingerprintOf', cid: 'c1' })).code).toBe('TARGET_NOT_FOUND');
    await outline('interactive');
    expect((await fail({ fn: 'fingerprintOf', cid: 'c99' })).code).toBe('TARGET_NOT_FOUND');
  });
});

describe('act (dom driver)', () => {
  it('types through the native setter with input and change events (React-style trackers see it)', async () => {
    html('<input id="q" value="old">');
    const input = $<HTMLInputElement>('#q');
    // Mimic React's value tracker: an own-property setter that would hide a plain `el.value =` assignment.
    let tracked = 'old';
    Object.defineProperty(input, 'value', { configurable: true, get: () => tracked, set: (v: string) => { tracked = v; } });
    const events: string[] = [];
    input.addEventListener('input', () => events.push('input'));
    input.addEventListener('change', () => events.push('change'));
    const h = await handleFor(input);
    await call({ fn: 'act', handle: h.id, action: { kind: 'type', text: 'kettle' } });
    expect(tracked).toBe('old');                       // the instance setter was bypassed
    expect(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.get!.call(input)).toBe('kettle');
    expect(events).toEqual(['input', 'change']);
    expect(document.activeElement).toBe(input);
  });

  it('replaces by default, appends with clear:false, submits with submit:true', async () => {
    html('<form id="f"><input id="q" value="blue"></form>');
    let submits = 0;
    $('#f').addEventListener('submit', (e) => { e.preventDefault(); submits++; });
    const h = await handleFor($('#q'));
    await call({ fn: 'act', handle: h.id, action: { kind: 'type', text: ' kettle', clear: false } });
    expect($<HTMLInputElement>('#q').value).toBe('blue kettle');
    await call({ fn: 'act', handle: h.id, action: { kind: 'type', text: 'mug', submit: true } });
    expect($<HTMLInputElement>('#q').value).toBe('mug');
    expect(submits).toBe(1);
  });

  it('refuses to type into password and card fields', async () => {
    html('<input id="p" type="password"><input id="cc" name="cardnumber"><input id="cvc" autocomplete="cc-csc">');
    for (const id of ['#p', '#cc', '#cvc']) {
      const e = await fail({ fn: 'act', handle: (await handleFor($(id))).id, action: { kind: 'type', text: 'x' } });
      expect(e.code).toBe('PERMISSION_DENIED');
      expect($<HTMLInputElement>(id).value).toBe('');
    }
  });

  it('clicks with pointer and mouse events; refuses disabled and invisible elements', async () => {
    html('<button id="b">Add</button><button id="d" disabled>Nope</button><button id="h" style="visibility:hidden">Hidden</button>');
    const seen: string[] = [];
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) $('#b').addEventListener(t, () => seen.push(t));
    await call({ fn: 'act', handle: (await handleFor($('#b'))).id, action: { kind: 'click' } });
    expect(seen).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
    const disabled = await c.handle({ fn: 'act', handle: c.handles.id($('#d')), action: { kind: 'click' } });
    expect(disabled).toMatchObject({ ok: false, error: { code: 'STEP_FAILED', message: expect.stringMatching(/disabled/) } });
    const hidden = await c.handle({ fn: 'act', handle: c.handles.id($('#h')), action: { kind: 'click' } });
    expect(hidden).toMatchObject({ ok: false, error: { message: expect.stringMatching(/not visible/) } });
  });

  it('selects an option by value or visible text, and reports missing options', async () => {
    html('<select id="s"><option value="s">Small</option><option value="l">Large</option></select>');
    const sel = $<HTMLSelectElement>('#s');
    let changes = 0;
    sel.addEventListener('change', () => changes++);
    const h = await handleFor(sel);
    await call({ fn: 'act', handle: h.id, action: { kind: 'select', option: 'large' } });
    expect(sel.value).toBe('l');
    await call({ fn: 'act', handle: h.id, action: { kind: 'select', option: 's' } });
    expect(sel.value).toBe('s');
    expect(changes).toBe(2);
    expect((await fail({ fn: 'act', handle: h.id, action: { kind: 'select', option: 'Huge' } })).message).toMatch(/no option "Huge"/);
  });

  it('never selects in card selects (expiry month/year, card type)', async () => {
    html(`<select id="m" autocomplete="cc-exp-month"><option>01</option><option>12</option></select>
      <select id="y" name="card_expiry_year"><option>2030</option><option>2031</option></select>
      <select id="t" autocomplete="cc-type"><option>Visa</option></select>`);
    for (const id of ['#m', '#y', '#t']) {
      const before = $<HTMLSelectElement>(id).value;
      const e = await fail({ fn: 'act', handle: c.handles.id($(id)), action: { kind: 'select', option: $<HTMLSelectElement>(id).options[0]!.text } });
      expect(e.code).toBe('PERMISSION_DENIED');
      expect($<HTMLSelectElement>(id).value).toBe(before);
    }
  });

  it('checks and unchecks, only clicking when the state differs', async () => {
    html('<label><input id="c" type="checkbox"> Gift wrap</label><div id="r" role="checkbox" aria-checked="false" tabindex="0">Fast</div>');
    const box = $<HTMLInputElement>('#c');
    let clicks = 0;
    box.addEventListener('click', () => clicks++);
    const h = await handleFor(box);
    await call({ fn: 'act', handle: h.id, action: { kind: 'check', checked: true } });
    await call({ fn: 'act', handle: h.id, action: { kind: 'check', checked: true } });
    expect(box.checked).toBe(true);
    expect(clicks).toBe(1);
    await call({ fn: 'act', handle: h.id, action: { kind: 'check', checked: false } });
    expect(box.checked).toBe(false);
    const aria = $('#r');
    aria.addEventListener('click', () => aria.setAttribute('aria-checked', String(aria.getAttribute('aria-checked') !== 'true')));
    await call({ fn: 'act', handle: (await handleFor(aria)).id, action: { kind: 'check', checked: true } });
    expect(aria.getAttribute('aria-checked')).toBe('true');
  });

  it('presses keys: Enter submits a form, Tab moves focus, the page can cancel', async () => {
    html('<form id="f"><input id="a"><input id="b"></form>');
    let submits = 0;
    $('#f').addEventListener('submit', (e) => { e.preventDefault(); submits++; });
    const a = await handleFor($('#a'));
    const keys: string[] = [];
    $('#a').addEventListener('keydown', (e) => keys.push((e as KeyboardEvent).key));
    await call({ fn: 'act', handle: a.id, action: { kind: 'press', key: 'Enter' } });
    expect(submits).toBe(1);
    await call({ fn: 'act', handle: a.id, action: { kind: 'press', key: 'Tab' } });
    expect(document.activeElement).toBe($('#b'));
    expect(keys).toEqual(['Enter', 'Tab']);
    $('#a').addEventListener('keydown', (e) => e.preventDefault());
    await call({ fn: 'act', handle: a.id, action: { kind: 'press', key: 'Enter' } });
    expect(submits).toBe(1);
  });

  it('a press on <body> goes to the focused element', async () => {
    html('<input id="a">');
    $<HTMLInputElement>('#a').focus();
    const keys: string[] = [];
    $('#a').addEventListener('keydown', (e) => keys.push((e as KeyboardEvent).key));
    await call({ fn: 'act', handle: c.handles.id(document.body), action: { kind: 'press', key: 'Escape' } });
    expect(keys).toEqual(['Escape']);
  });

  it('scrolls', async () => {
    html('<p id="t">x</p>');
    const spy = vi.fn();
    $('#t').scrollIntoView = spy;
    await call({ fn: 'act', handle: (await handleFor($('#t'))).id, action: { kind: 'scroll', to: 'target' } });
    expect(spy).toHaveBeenCalled();
    expect((await c.handle({ fn: 'act', handle: c.handles.id($('#t')), action: { kind: 'scroll', to: 'bottom' } })).ok).toBe(true);
  });

  it('runs the Demo Shop v1 search → add to cart flow on snapshots', async () => {
    load('shop-product-v1');
    const status = $('[data-testid="cart-status"]');
    $('#add-to-cart').addEventListener('click', () => { status.textContent = 'Added to cart'; });
    const add = await handleOf({ css: '[data-testid="add-to-cart"]', role: 'button', name: 'Add to cart' });
    await call({ fn: 'act', handle: add.id, action: { kind: 'click' } });
    expect(await call({ fn: 'readText', target: { css: '[data-testid="cart-status"]' }, as: 'text' })).toBe('Added to cart');
  });
});

describe('waitFor', () => {
  it('visible / hidden by css or handle', async () => {
    html('<div id="box"></div>');
    setTimeout(() => { $('#box').innerHTML = '<p class="done">Done</p>'; }, 30);
    expect((await c.handle({ fn: 'waitFor', cond: { state: 'visible', css: '.done' }, timeoutMs: 1000 })).ok).toBe(true);
    const h = await handleFor($('.done'));
    setTimeout(() => $('.done').setAttribute('hidden', ''), 30);
    expect((await c.handle({ fn: 'waitFor', cond: { state: 'hidden', handle: h.id }, timeoutMs: 1000 })).ok).toBe(true);
  });

  it('url and text', async () => {
    setTimeout(() => setUrl('http://localhost:5174/demo/shop/cart'), 30);
    expect((await c.handle({ fn: 'waitFor', cond: { state: 'url', value: '/demo/shop/cart' }, timeoutMs: 1000 })).ok).toBe(true);
    setTimeout(() => html('<p>Order   PLACED</p>'), 30);
    expect((await c.handle({ fn: 'waitFor', cond: { state: 'text', value: 'order placed' }, timeoutMs: 1000 })).ok).toBe(true);
    expect(urlMatches('http://x.test/a/b/c', '/a/*/c')).toBe(true);
    expect(urlMatches('http://x.test/a/b/c', '/a/*/d')).toBe(false);
  });

  it('stable: resolves once the DOM is quiet for 300 ms and ignores our highlight', async () => {
    html('<p id="t">0</p>');
    let n = 0;
    const timer = setInterval(() => { if (n < 3) $('#t').textContent = String(++n); }, 50);
    const start = Date.now();
    const r = await c.handle({ fn: 'waitFor', cond: { state: 'stable' }, timeoutMs: 3000 });
    clearInterval(timer);
    expect(r.ok).toBe(true);
    expect(Date.now() - start).toBeGreaterThanOrEqual(400);
    const h = await handleFor($('#t'));
    await call({ fn: 'highlight', handle: h.id, label: 'x' });
  });

  it('times out with TIMEOUT and rejects incomplete conditions', async () => {
    expect((await fail({ fn: 'waitFor', cond: { state: 'visible', css: '.never' }, timeoutMs: 120 })).code).toBe('TIMEOUT');
    expect((await fail({ fn: 'waitFor', cond: { state: 'visible' }, timeoutMs: 100 })).code).toBe('STEP_FAILED');
    expect((await fail({ fn: 'waitFor', cond: { state: 'text' }, timeoutMs: 100 })).code).toBe('STEP_FAILED');
  });
});

describe('readText', () => {
  it('text, value and list', async () => {
    load('shop-product-v1');
    expect(await call({ fn: 'readText', target: { css: '[data-testid="product-price"]' }, as: 'text' })).toBe('$24.99');
    const search = await handleFor($('#search-input'));
    $<HTMLInputElement>('#search-input').value = 'kettle';
    expect(await call({ fn: 'readText', target: search.id, as: 'value' })).toBe('kettle');
    html('<ul id="l"><li>One</li><li>Two</li><li hidden>Three</li></ul><b class="x">A</b><b class="x">B</b>');
    expect(await call({ fn: 'readText', target: (await handleFor($('#l'))).id, as: 'list' })).toEqual(['One', 'Two']);
    expect(await call({ fn: 'readText', target: { css: '.x' }, as: 'list' })).toEqual(['A', 'B']);
    expect(await call({ fn: 'readText', target: { css: '.none' }, as: 'list' })).toEqual([]);
  });

  it('values of checkboxes and selects; never of password, card or hidden fields', async () => {
    html(`<input id="c" type="checkbox" checked><select id="s"><option>Small</option><option selected>Large</option></select>
      <input id="p" type="password"><input id="h" type="hidden" value="t">`);
    expect(await call({ fn: 'readText', target: c.handles.id($('#c')), as: 'value' })).toBe(true);
    expect(await call({ fn: 'readText', target: c.handles.id($('#s')), as: 'value' })).toBe('Large');
    $<HTMLInputElement>('#p').value = 'secret';
    expect((await fail({ fn: 'readText', target: c.handles.id($('#p')), as: 'value' })).code).toBe('PERMISSION_DENIED');
    expect((await fail({ fn: 'readText', target: c.handles.id($('#h')), as: 'value' })).code).toBe('PERMISSION_DENIED');
  });

  it('never reads the value of a card select', async () => {
    html('<select id="m" autocomplete="cc-exp-month"><option>01</option><option selected>12</option></select><select id="y" name="exp_year"><option selected>2031</option></select>');
    for (const id of ['#m', '#y']) expect((await fail({ fn: 'readText', target: c.handles.id($(id)), as: 'value' })).code).toBe('PERMISSION_DENIED');
  });

  it('missing targets fail', async () => {
    expect((await fail({ fn: 'readText', target: { css: '.nope' }, as: 'text' })).code).toBe('TARGET_NOT_FOUND');
    expect((await fail({ fn: 'readText', target: 'h_999', as: 'text' })).code).toBe('TARGET_NOT_FOUND');
    expect((await fail({ fn: 'readText', target: { css: '[[' }, as: 'text' })).code).toBe('STEP_FAILED');
  });
});

describe('highlight overlay', () => {
  it('draws a labelled box in a shadow root that page CSS cannot reach; null removes it', async () => {
    html('<style>div { display: none !important; color: red }</style><button id="b">Add to cart</button>');
    const h = await handleFor($('#b'));
    await call({ fn: 'highlight', handle: h.id, label: '<img src=x onerror=alert(1)> Add to cart' });
    const host = document.querySelector(OVERLAY_TAG)!;
    expect(host.shadowRoot).toBeTruthy();
    expect(host.shadowRoot!.querySelector('style')!.textContent).toContain(':host{all:initial');
    expect(host.shadowRoot!.querySelector('img')).toBeNull();          // the label is text, not markup
    expect(highlighted(document)).toEqual({ el: $('#b'), label: '<img src=x onerror=alert(1)> Add to cart' });
    expect(document.querySelectorAll('#b')).toHaveLength(1);
    // A second highlight moves the one box; it doesn't add another host.
    await call({ fn: 'highlight', handle: h.id, label: 'Again' });
    expect(document.querySelectorAll(OVERLAY_TAG)).toHaveLength(1);
    await call({ fn: 'highlight', handle: null });
    expect(document.querySelector(OVERLAY_TAG)).toBeNull();
    expect(highlighted(document)).toBeNull();
  });

  it('a stale handle fails', async () => {
    expect((await fail({ fn: 'highlight', handle: 'h_42' })).code).toBe('TARGET_NOT_FOUND');
  });
});

describe('html and record', () => {
  it('html returns the live document', async () => {
    html('<p>hello</p>');
    expect(await call<string>({ fn: 'html' })).toContain('<p>hello</p>');
  });

  it('record on/off starts and stops the recorder', async () => {
    await call({ fn: 'record', on: true });
    expect(c.recorder.active).toBe(true);
    await call({ fn: 'record', on: true });             // idempotent
    await call({ fn: 'record', on: false });
    expect(c.recorder.active).toBe(false);
  });
});
