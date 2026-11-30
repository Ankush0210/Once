import { describe, expect, it, beforeEach } from 'vitest';
import { FingerprintSchema, type Fingerprint } from '@once/spec';
import {
  accessibleName, fingerprintOf, fromDescription, isVisible, nearText, regionOf, roleCompatible, roleOf, score,
} from '../src/act/fingerprint';
import { snapshotHtml } from '../src/testing/dom-snapshots';

const $ = (css: string) => document.querySelector(css)!;
const html = (h: string) => { document.body.innerHTML = h; };

function loadSnapshot(name: string) {
  const body = /<body>([\s\S]*)<\/body>/.exec(snapshotHtml(name))![1]!;
  html(body);
}

const full: Fingerprint = {
  role: 'button', name: 'Add to cart', text: 'Add to cart', label: 'Quantity', tag: 'button', type: 'button',
  placeholder: 'qty', testId: 'add-to-cart', idAttr: 'add', nameAttr: 'add', near: 'Blue enamel kettle 24.99', region: 'main',
};

beforeEach(() => html(''));

describe('roleOf', () => {
  it.each([
    ['<a href="/x">x</a>', 'link'], ['<a>x</a>', 'generic'], ['<button>x</button>', 'button'],
    ['<input type="submit" value="Go">', 'button'], ['<input>', 'textbox'], ['<input type="email">', 'textbox'],
    ['<input type="password">', 'textbox'], ['<input type="search">', 'searchbox'], ['<input list="l">', 'combobox'],
    ['<input type="checkbox">', 'checkbox'], ['<input type="radio">', 'checkbox'], ['<input type="hidden">', 'generic'],
    ['<textarea></textarea>', 'textbox'], ['<select></select>', 'combobox'], ['<h3>x</h3>', 'heading'],
    ['<img alt="x">', 'img'], ['<div role="tab">x</div>', 'tab'], ['<div role="switch">x</div>', 'checkbox'],
    ['<button role="presentation">x</button>', 'generic'], ['<button role="bogus">x</button>', 'button'],
    ['<form role="search"></form>', 'generic'], ['<div>x</div>', 'generic'],
  ])('%s → %s', (h, role) => {
    html(h);
    expect(roleOf(document.body.firstElementChild!)).toBe(role);
  });
});

describe('accessibleName', () => {
  it('follows aria-label → labelledby → label → alt/title → placeholder → text', () => {
    html(`
      <span id="lb">From labelledby</span><label for="i3">From label for</label>
      <input id="i1" aria-label="From aria" aria-labelledby="lb" placeholder="p">
      <input id="i2" aria-labelledby="lb" placeholder="p">
      <input id="i3" placeholder="p" title="t">
      <label>Wrapped <input id="i4" placeholder="p"></label>
      <img id="i5" alt="Alt text" title="t">
      <a id="i6" href="#" title="Title text">Link text</a>
      <input id="i7" placeholder="Placeholder text">
      <button id="i8">  Plain
        text </button>`);
    expect(['i1', 'i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8'].map((id) => accessibleName($(`#${id}`)))).toEqual([
      'From aria', 'From labelledby', 'From label for', 'Wrapped', 'Alt text', 'Title text', 'Placeholder text', 'Plain text',
    ]);
  });

  it('uses value only for button-like inputs, never for text or password fields', () => {
    html('<input id="s" type="submit" value="Search"><input id="t" value="typed"><input id="p" type="password" value="hunter2">');
    expect(accessibleName($('#s'))).toBe('Search');
    expect(accessibleName($('#t'))).toBe('');
    expect(accessibleName($('#p'))).toBe('');
  });

  it('includes img alt text, skips hidden and aria-hidden text, and excludes a wrapped select', () => {
    html(`<a id="a" href="/"><img alt="Demo logo"><span hidden>secret</span><span aria-hidden="true">×</span></a>
      <label>Size <select id="s"><option>Small</option><option>Large</option></select></label>`);
    expect(accessibleName($('#a'))).toBe('Demo logo');
    expect(accessibleName($('#s'))).toBe('Size');
  });

  it('separates text of adjacent elements', () => {
    html('<button id="b"><span>Add</span><span>to cart</span></button>');
    expect(accessibleName($('#b'))).toBe('Add to cart');
  });
});

describe('regionOf', () => {
  it('finds the nearest landmark, dialog first', () => {
    html(`<header><a id="h" href="/">x</a></header><nav><a id="n" href="/">x</a></nav>
      <main><section><button id="m">x</button></section><dialog open><button id="d">x</button></dialog></main>
      <aside><a id="s" href="/">x</a></aside><footer><button id="f">x</button></footer><div role="banner"><a id="rb" href="/">x</a></div>
      <button id="u">x</button>`);
    expect(['h', 'n', 'm', 'd', 's', 'f', 'rb', 'u'].map((id) => regionOf($(`#${id}`))))
      .toEqual(['header', 'nav', 'main', 'dialog', 'aside', 'footer', 'header', 'unknown']);
  });
});

describe('nearText', () => {
  it('uses ancestor text besides the element, at most 60 chars', () => {
    html(`<ul><li><a id="a" href="/p">Blue enamel kettle</a><span>$24.99</span></li></ul>
      <div><p>${'word '.repeat(40)}</p><button id="b">Go</button></div>`);
    expect(nearText($('#a'))).toBe('$24.99');
    expect(nearText($('#b')).length).toBeLessThanOrEqual(60);
    expect(nearText($('#b'))).not.toContain('Go');
  });

  it('never includes input values', () => {
    html('<form><input type="password" value="hunter2"><textarea>draft secret</textarea><button id="b">Sign in</button></form>');
    expect(nearText($('#b'))).toBe('');
  });
});

describe('isVisible', () => {
  it('honours hidden, display none on ancestors, visibility and hidden inputs', () => {
    html(`<div hidden><button id="a">x</button></div><div style="display:none"><button id="b">x</button></div>
      <button id="c" style="visibility:hidden">x</button><input id="d" type="hidden"><button id="e">x</button>`);
    expect(['a', 'b', 'c', 'd', 'e'].map((id) => isVisible($(`#${id}`)))).toEqual([false, false, false, false, true]);
  });
});

describe('fingerprintOf', () => {
  it('fingerprints the Demo Shop v1 add-to-cart button', () => {
    loadSnapshot('shop-product-v1');
    const fp = fingerprintOf($('[data-testid="add-to-cart"]'));
    expect(fp).toMatchObject({
      role: 'button', name: 'Add to cart', text: 'Add to cart', tag: 'button', type: 'button',
      testId: 'add-to-cart', idAttr: 'add-to-cart', region: 'main',
    });
    expect(fp.near.startsWith('Blue enamel kettle $24.99')).toBe(true);
    expect(FingerprintSchema.parse(fp)).toEqual(fp);
  });

  it('records label and placeholder and omits empty optional fields', () => {
    loadSnapshot('shop-product-v1');
    const fp = fingerprintOf($('#search-input'));
    expect(fp).toMatchObject({ role: 'searchbox', name: 'Search products', label: 'Search products', placeholder: 'Search products', nameAttr: 'q', region: 'header', text: '' });
    html('<div><button>Plain</button></div>');
    expect(Object.keys(fingerprintOf($('button'))).sort()).toEqual(['name', 'near', 'region', 'role', 'tag', 'text']);
  });

  it('never contains a password or field value', () => {
    html('<form><label for="p">Password</label><input id="p" type="password" value="hunter2"><textarea id="t">draft secret</textarea></form>');
    const all = JSON.stringify([fingerprintOf($('#p')), fingerprintOf($('#t'))]);
    expect(all).not.toContain('hunter2');
    expect(all).not.toContain('draft secret');
  });

  it('caps long text to the schema limits', () => {
    html(`<button aria-label="${'n'.repeat(300)}">${'t '.repeat(200)}</button>`);
    const fp = fingerprintOf($('button'));
    expect(fp.name.length).toBe(200);
    expect(fp.text.length).toBeLessThanOrEqual(80);
    expect(() => FingerprintSchema.parse(fp)).not.toThrow();
  });
});

describe('roleCompatible', () => {
  it('accepts exact, grouped and unspecified roles only', () => {
    expect(roleCompatible('button', 'button')).toBe(true);
    expect(roleCompatible('button', 'link')).toBe(true);
    expect(roleCompatible('link', 'button')).toBe(true);
    expect(roleCompatible('textbox', 'searchbox')).toBe(true);
    expect(roleCompatible('searchbox', 'combobox')).toBe(true);
    expect(roleCompatible(undefined, 'checkbox')).toBe(true);
    expect(roleCompatible('button', 'textbox')).toBe(false);
    expect(roleCompatible('checkbox', 'button')).toBe(false);
    expect(roleCompatible('button', 'generic')).toBe(false);
  });
});

describe('score', () => {
  it('is 1 for identical fingerprints', () => {
    expect(score(full, full)).toBe(1);
  });

  it.each([
    ['role (compatible)', { role: 'link' }, 1 - 0.25 * 0.4],
    ['role (different)', { role: 'textbox' }, 1 - 0.25],
    ['name', { name: 'Remove item' }, 1 - 0.3],
    ['label and placeholder', { label: 'Size', placeholder: 'size' }, 1 - 0.15],
    ['tag', { tag: 'a' }, 1 - 0.1],
    ['type', { type: 'submit' }, 1 - 0.1],
    ['near', { near: 'Footer copyright' }, 1 - 0.1],
    ['all ids', { testId: 'x', idAttr: 'y', nameAttr: 'z' }, 1 - 0.1],
  ] as const)('applies the %s weight', (_c, change, expected) => {
    expect(score({ ...full, ...change } as Fingerprint, full)).toBeCloseTo(expected, 10);
  });

  it('counts any one matching id attribute as a full id match', () => {
    expect(score({ ...full, testId: 'other', idAttr: 'other' }, full)).toBe(1);
  });

  it('uses token Jaccard for names', () => {
    // {add, cart} vs {add, basket}: 1/3
    expect(score({ ...full, name: 'Add to basket' }, full)).toBeCloseTo(1 - 0.3 * (2 / 3), 10);
  });

  it('ignores counts in names: "Cart (1)" still matches "Cart (2)" (E2E-06: the cart link after adding an item)', () => {
    const cart: Fingerprint = { role: 'link', name: 'Cart (1)', text: 'Cart (1)', tag: 'a', near: 'Demo Shop', region: 'header', testId: 'cart-link' };
    expect(score({ ...cart, name: 'Cart (2)', text: 'Cart (2)' }, cart)).toBe(1);
    // A name that is only a number still compares by that number.
    expect(score({ ...cart, name: '2' }, { ...cart, name: '1' })).toBeLessThan(1);
  });

  it('drops components missing on both sides and renormalizes', () => {
    const a: Fingerprint = { role: 'button', name: 'Add to cart', text: '', tag: 'button', near: '', region: 'main' };
    // role 0.25 + name 0.30 + tag 0.10 remain; only the name differs (Jaccard 1/3)
    expect(score({ ...a, name: 'Add to basket' }, a)).toBeCloseTo((0.25 + 0.3 / 3 + 0.1) / 0.65, 10);
    expect(score({ ...a, role: 'link' }, { role: 'button', name: 'Add to cart' })).toBeCloseTo((0.25 * 0.6 + 0.3) / 0.55, 10);
  });

  it('scores 0 for a component only the expected side has', () => {
    const a: Fingerprint = { role: 'button', name: 'Go', text: '', tag: 'button', near: '', region: 'main' };
    expect(score(a, { ...a, testId: 'go' })).toBeCloseTo(0.65 / 0.75, 10);
  });

  it('stays within [0, 1] and is 0 against an empty expectation', () => {
    const other: Fingerprint = { role: 'checkbox', name: 'Zzz', text: '', tag: 'input', near: 'qqq', region: 'footer' };
    expect(score(other, full)).toBe(0);
    expect(score(full, {})).toBe(0);
  });

  it('separates the v2 "Add to basket" button from "Delete account" against the v1 fingerprint', () => {
    loadSnapshot('shop-product-v1');
    const v1 = fingerprintOf($('[data-testid="add-to-cart"]'));
    loadSnapshot('shop-product-v2');
    const [basket, del] = Array.from(document.querySelectorAll('button')).filter((b) => /basket|Delete/.test(b.textContent!));
    expect(score(fingerprintOf(basket!), v1)).toBeGreaterThan(score(fingerprintOf(del!), v1));
    expect(score(fingerprintOf(del!), v1)).toBeLessThan(0.6);
  });
});

describe('fromDescription', () => {
  it('keeps the role and drops control words from the name', () => {
    expect(fromDescription({ description: 'The Add to cart button', role: 'button' })).toEqual({ role: 'button', name: 'The Add to cart' });
    expect(fromDescription({ description: 'Search box' })).toEqual({ name: 'Search' });
    expect(fromDescription({ description: 'Button' })).toEqual({ name: 'Button' });
  });

  it('accepts the right element at ≥ 0.6 and rejects an unrelated one', () => {
    loadSnapshot('shop-product-v2');
    const weak = fromDescription({ description: 'Add to basket button on the product page', role: 'button' });
    const buttons = Array.from(document.querySelectorAll('button'));
    const basket = buttons.find((b) => b.textContent === 'Add to basket')!;
    const del = buttons.find((b) => b.textContent === 'Delete account')!;
    expect(score(fingerprintOf(basket), weak)).toBeGreaterThanOrEqual(0.6);
    expect(score(fingerprintOf(del), weak)).toBeLessThan(0.6);
  });
});
