import { describe, expect, it, beforeEach } from 'vitest';
import { LocatorSchema } from '@once/spec';
import { isGeneratedId, isSemanticClass, makeLocator, queryLocator } from '../src/act/make-locator';
import { isVisible } from '../src/act/fingerprint';
import { SNAPSHOT_NAMES, snapshotHtml } from '../src/testing/dom-snapshots';

const $ = (css: string) => document.querySelector(css)!;
const html = (h: string) => { document.body.innerHTML = h; };
const loadSnapshot = (name: string) => html(/<body>([\s\S]*)<\/body>/.exec(snapshotHtml(name))![1]!);

/** The locator finds exactly `el` again. */
function roundTrips(el: Element) {
  const loc = makeLocator(el);
  expect(LocatorSchema.parse(loc)).toEqual(loc);
  expect(queryLocator(document, loc)).toEqual([el]);
  return loc;
}

beforeEach(() => html(''));

describe('isGeneratedId', () => {
  it.each(['btn-123456', 'a1b2c3d4e5f6', ':r1:', 'radix-:r3:', 'item42', 'el_x9f3a7', 'c-1a2b3c'])('flags %s', (id) => {
    expect(isGeneratedId(id)).toBe(true);
  });
  it.each(['search-input', 'add-to-cart', 'h2-title', 'step2', 'cart_link', 'v2-layout', 'order-12'])('keeps %s', (id) => {
    expect(isGeneratedId(id)).toBe(false);
  });
});

describe('isSemanticClass', () => {
  it('keeps word-like classes only', () => {
    expect(['btn', 'pdp__amount', 'cta--primary', 'css-1x2y3', 'p2', 'ab', 'col-6'].map(isSemanticClass))
      .toEqual([true, true, true, false, false, false, false]);
  });
});

describe('makeLocator priority', () => {
  it('1. prefers data-testid', () => {
    html('<button id="go" name="go" aria-label="Go" data-testid="go-btn">Go</button>');
    expect(roundTrips($('button'))).toEqual({ css: '[data-testid="go-btn"]', role: 'button', name: 'Go' });
  });

  it('2. uses #id when the testid is not unique', () => {
    html('<button id="go" data-testid="b">Go</button><button data-testid="b">Stop</button>');
    expect(roundTrips($('#go')).css).toBe('#go');
  });

  it('2. skips generated ids', () => {
    html('<input id="input-8812345" name="email"><input id=":r1:" name="phone">');
    expect(roundTrips($('[name=email]')).css).toBe('input[name="email"]');
    expect(roundTrips($('[name=phone]')).css).toBe('input[name="phone"]');
  });

  it('3–5. falls through name, aria-label and placeholder', () => {
    html(`<input name="q"><input name="q" aria-label="Quantity"><input name="q" placeholder="Coupon code">
      <button aria-label="Close">×</button>`);
    const [a, b, c] = Array.from(document.querySelectorAll('input'));
    expect(roundTrips(b!).css).toBe('input[aria-label="Quantity"]');
    expect(roundTrips(c!).css).toBe('input[placeholder="Coupon code"]');
    expect(roundTrips($('button')).css).toBe('button[aria-label="Close"]');
    expect(roundTrips(a!).css).not.toBe('input[name="q"]');
  });

  it('6. uses role + name with css "*"', () => {
    html('<div><button>Save</button></div><div><button>Cancel</button></div>');
    const loc = roundTrips($('div:nth-of-type(2) button'));
    expect(loc).toEqual({ css: '*', role: 'button', name: 'Cancel' });
  });

  it('7. builds a structural path of at most 5 ancestors, keeping semantic classes', () => {
    html(`<ul class="results"><li class="result r-12"><button class="btn css-9ab">Add</button></li>
      <li class="result r-13"><button class="btn css-9ab">Add</button></li></ul>`);
    const second = document.querySelectorAll('button')[1]!;
    const loc = roundTrips(second);
    expect(loc.css).toBe('li.result:nth-of-type(2) > button.btn:nth-of-type(1)');
    expect(loc).toMatchObject({ role: 'button', name: 'Add' });
  });

  it('7. stops after 5 ancestors and adds nth when still ambiguous', () => {
    const deep = '<div><div><div><div><div><div><span>x</span></div></div></div></div></div></div>';
    html(`<section>${deep}</section><section>${deep}</section>`);
    const span = document.querySelectorAll('span')[1]!;
    const loc = makeLocator(span);
    expect(loc.css.split(' > ').length).toBe(6);
    expect(loc.nth).toBe(1);
    expect(queryLocator(document, loc)).toEqual([span]);
  });

  it('checks uniqueness among visible elements only', () => {
    html('<button data-testid="buy" hidden>Old</button><button data-testid="buy">Buy</button>');
    const buy = document.querySelectorAll('button')[1]!;
    expect(roundTrips(buy).css).toBe('[data-testid="buy"]');
  });

  it('quotes attribute values safely', () => {
    html('<button data-testid=\'say "hi" \\ now\'>Hi</button>');
    roundTrips($('button'));
  });

  it('always stores role, and name when the element has one', () => {
    html('<div><span>a</span><span>b</span></div>');
    expect(makeLocator(document.querySelectorAll('span')[1]!)).toMatchObject({ role: 'generic', name: 'b' });
    html('<input><input>');
    const loc = makeLocator(document.querySelectorAll('input')[1]!);
    expect(loc.role).toBe('textbox');
    expect(loc.name).toBeUndefined();
  });
});

describe('queryLocator', () => {
  it('returns only visible matches', () => {
    html('<li class="r">a</li><li class="r" style="display:none">b</li><li class="r">c</li>');
    expect(queryLocator(document, { css: 'li.r' }).map((e) => e.textContent)).toEqual(['a', 'c']);
  });

  it('applies nth to css matches', () => {
    html('<li class="r">a</li><li class="r">b</li>');
    expect(queryLocator(document, { css: 'li.r', nth: 1 }).map((e) => e.textContent)).toEqual(['b']);
  });

  it('falls back to role + name when css misses, case- and whitespace-insensitively', () => {
    html('<button>Place   order</button>');
    expect(queryLocator(document, { css: '#gone', role: 'button', name: 'place order' })).toEqual([$('button')]);
    expect(queryLocator(document, { css: '#gone', role: 'link', name: 'Place order' })).toEqual([]);
    expect(queryLocator(document, { css: '#gone' })).toEqual([]);
  });

  it('treats an invalid selector as no match', () => {
    html('<button>Go</button>');
    expect(queryLocator(document, { css: '[' })).toEqual([]);
    expect(queryLocator(document, { css: '[', role: 'button', name: 'Go' })).toEqual([$('button')]);
  });

  it('returns nothing for a missing frame', () => {
    html('<button>Go</button>');
    expect(queryLocator(document, { css: 'button', frame: 0 })).toEqual([]);
  });
});

describe('demo snapshots', () => {
  // Controls, plus headings, list items and cells so the data-only demo pages are covered too.
  const TARGETS = 'a[href], button, input, select, textarea, [role=button], [role=tab], [role=checkbox], h1, h2, h3, li, td';

  it.each(SNAPSHOT_NAMES)('every visible control and value in %s round-trips', (name) => {
    loadSnapshot(name);
    const controls = Array.from(document.querySelectorAll(TARGETS)).filter(isVisible);
    expect(controls.length).toBeGreaterThan(0);
    for (const el of controls) roundTrips(el);
  });

  it('a v1 locator does not match the changed v2 control', () => {
    loadSnapshot('shop-product-v1');
    const loc = makeLocator($('#add-to-cart'));
    expect(loc).toEqual({ css: '[data-testid="add-to-cart"]', role: 'button', name: 'Add to cart' });
    loadSnapshot('shop-product-v2');
    expect(queryLocator(document, loc)).toEqual([]);
  });
});
