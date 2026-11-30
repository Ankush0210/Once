import { describe, expect, it } from 'vitest';
import type { Rule } from '@once/spec';
import { applyRules, firstDate, firstNumber, firstPrice, negatedMatch, parseHtml } from '../src/rules';
import { snapshotHtml } from '../src/testing/dom-snapshots';

/** The rules configure writes for the demo product page (v1 layout). */
const V1_RULES: Rule[] = [
  { field: 'price', from: { css: '.price' }, parse: 'price' },
  { field: 'inStock', from: { css: '.stock' }, parse: 'match', match: ['in stock', 'available'] },
];

const page = (body: string) => `<!doctype html><html><head><title>T</title></head><body>${body}</body></html>`;
const apply = (html: string, rules: Rule[]) => applyRules(html, rules, parseHtml);

describe('applyRules on the demo product page', () => {
  it('v1 rules read price and stock from the v1 page', () => {
    expect(apply(snapshotHtml('pages-product-v1'), V1_RULES)).toEqual({ ok: true, value: { price: 24.99, inStock: true } });
  });

  it('v1 rules fail on the v2 page with a clear reason', () => {
    const r = apply(snapshotHtml('pages-product-v2'), V1_RULES);
    expect(r).toEqual({
      ok: false,
      error: { code: 'STEP_FAILED', message: 'price not found (.price)', detail: { field: 'price', reason: 'not found (.price)' } },
    });
  });

  it('rules written for v2 read the same values from v2', () => {
    const v2: Rule[] = [
      { field: 'price', from: { css: '.buybox .amount' }, parse: 'price' },
      { field: 'inStock', from: { css: '.availability' }, parse: 'match', match: ['in stock', 'available'] },
    ];
    expect(apply(snapshotHtml('pages-product-v2'), v2)).toEqual({ ok: true, value: { price: 24.99, inStock: true } });
  });

  it('reads the content attribute and page-text patterns (^ and $ match per line)', () => {
    const html = snapshotHtml('pages-product-v1');
    expect(apply(html, [
      { field: 'price', from: { css: '[itemprop=price]', attr: 'content' }, parse: 'number' },
      { field: 'title', from: { textPattern: '^Blue [a-z]+ kettle$' }, parse: 'text' },
    ])).toEqual({ ok: true, value: { price: 24.99, title: 'Blue enamel kettle' } });
  });
});

describe('applyRules sources', () => {
  const html = page(`
    <ul><li class="item">  Kettle
       24.99 </li><li class="item">Mug 8.50</li></ul>
    <a class="more" href="/all" aria-label="See all products" title="All">More</a>
    <input class="qty" value="3">
    <p>Order #A-7781 ships Friday</p>`);

  it('css: nth picks the match, text is whitespace-collapsed', () => {
    expect(apply(html, [
      { field: 'first', from: { css: '.item' }, parse: 'text' },
      { field: 'second', from: { css: '.item', nth: 1 }, parse: 'number' },
    ])).toEqual({ ok: true, value: { first: 'Kettle 24.99', second: 8.5 } });
  });

  it('css: reads attributes', () => {
    expect(apply(html, [
      { field: 'href', from: { css: '.more', attr: 'href' }, parse: 'text' },
      { field: 'label', from: { css: '.more', attr: 'aria-label' }, parse: 'text' },
      { field: 'title', from: { css: '.more', attr: 'title' }, parse: 'text' },
      { field: 'qty', from: { css: '.qty', attr: 'value' }, parse: 'number' },
    ])).toEqual({ ok: true, value: { href: '/all', label: 'See all products', title: 'All', qty: 3 } });
    expect(apply(html, [{ field: 'x', from: { css: '.more', attr: 'content' }, parse: 'text' }]))
      .toMatchObject({ ok: false, error: { message: 'x has no content (.more)' } });
  });

  it('textPattern: the first group by default, or the group asked for', () => {
    expect(apply(html, [
      { field: 'order', from: { textPattern: 'Order #([A-Z]-\\d+)' }, parse: 'text' },
      { field: 'day', from: { textPattern: '(Order) #\\S+ ships (\\w+)', group: 2 }, parse: 'text' },
      { field: 'whole', from: { textPattern: 'ships \\w+', group: 0 }, parse: 'text' },
    ])).toEqual({ ok: true, value: { order: 'A-7781', day: 'Friday', whole: 'ships Friday' } });
  });

  it('textPattern: refuses unsafe patterns and reports no match', () => {
    expect(apply(html, [{ field: 'x', from: { textPattern: '(a+)+$' }, parse: 'text' }]))
      .toMatchObject({ ok: false, error: { detail: { field: 'x', reason: expect.stringContaining('unsafe pattern') } } });
    expect(apply(html, [{ field: 'x', from: { textPattern: 'Refund \\d+' }, parse: 'text' }]))
      .toMatchObject({ ok: false, error: { message: 'x not found (pattern)' } });
  });

  it('a bad selector is a failure, not a throw', () => {
    expect(apply(html, [{ field: 'x', from: { css: '[[' }, parse: 'text' }]))
      .toMatchObject({ ok: false, error: { message: 'x has a bad selector [[' } });
  });

  it('stops at the first failing rule and writes nested field paths', () => {
    expect(apply(html, [
      { field: 'item.name', from: { css: '.item' }, parse: 'text', trim: 6 },
      { field: 'item.price', from: { css: '.item' }, parse: 'price' },
    ])).toEqual({ ok: true, value: { item: { name: 'Kettle', price: 24.99 } } });
    const r = apply(html, [{ field: 'a', from: { css: '.missing' }, parse: 'text' }, { field: 'b', from: { css: '[[' }, parse: 'text' }]);
    expect(r).toMatchObject({ ok: false, error: { detail: { field: 'a' } } });
  });
});

describe('applyRules parsers', () => {
  const one = (text: string, rule: Omit<Rule, 'field' | 'from'>) => apply(page(`<p class="v">${text}</p>`), [{ field: 'v', from: { css: '.v' }, ...rule } as Rule]);
  const value = (text: string, rule: Omit<Rule, 'field' | 'from'>) => {
    const r = one(text, rule);
    return r.ok ? r.value.v : `fail: ${r.error.message}`;
  };

  it('text: the text, failing when empty', () => {
    expect(value('Hello', { parse: 'text' })).toBe('Hello');
    expect(value('   ', { parse: 'text' })).toBe('fail: v is empty');
  });

  it('number: the first number, with separators as in the verifier', () => {
    expect(value('Qty: 1,234.50 units', { parse: 'number' })).toBe(1234.5);
    expect(value('1.234,50', { parse: 'number' })).toBe(1234.5);
    expect(value('1 234,50', { parse: 'number' })).toBe(1234.5);
    expect(value('1 234,50', { parse: 'number' })).toBe(1234.5);
    expect(value('-3 °C', { parse: 'number' })).toBe(-3);
    expect(value('42', { parse: 'number' })).toBe(42);
    expect(value('none left', { parse: 'number' })).toBe('fail: v has no number ("none left")');
  });

  it('price: the number next to a currency, else the first number', () => {
    expect(value('3 for $9.99', { parse: 'price' })).toBe(9.99);
    expect(value('Now 1.234,50 €', { parse: 'price' })).toBe(1234.5);
    expect(value('£12', { parse: 'price' })).toBe(12);
    expect(value('EUR 19,90 (was 24,90 EUR)', { parse: 'price' })).toBe(19.9);
    expect(value('USD 5 or $7', { parse: 'price' })).toBe(5);
    expect(value('Price 18.00', { parse: 'price' })).toBe(18);
    expect(value('Free', { parse: 'price' })).toBe('fail: v has no price ("Free")');
  });

  it('date: §6 forms to YYYY-MM-DD', () => {
    expect(value('Due 5 December 2026', { parse: 'date' })).toBe('2026-12-05');
    expect(value('December 5, 2026', { parse: 'date' })).toBe('2026-12-05');
    expect(value('2026-12-05', { parse: 'date' })).toBe('2026-12-05');
    expect(value('25/12/2026', { parse: 'date' })).toBe('2026-12-25');
    expect(value('soon', { parse: 'date' })).toBe('fail: v has no date ("soon")');
  });

  it('present: true when the element exists, false when it does not', () => {
    expect(value('', { parse: 'present' })).toBe(true);
    expect(apply(page(''), [{ field: 'sale', from: { css: '.sale-badge' }, parse: 'present' }])).toEqual({ ok: true, value: { sale: false } });
    expect(apply(page('<p>On sale</p>'), [{ field: 'sale', from: { textPattern: 'On sale' }, parse: 'present' }])).toEqual({ ok: true, value: { sale: true } });
    expect(apply(page(''), [{ field: 'sale', from: { textPattern: 'On sale' }, parse: 'present' }])).toEqual({ ok: true, value: { sale: false } });
  });

  it('match: case-insensitive contains-any', () => {
    expect(value('IN STOCK', { parse: 'match', match: ['in stock'] })).toBe(true);
    expect(value('Sold out', { parse: 'match', match: ['in stock', 'available'] })).toBe(false);
    expect(value('Sold out', { parse: 'match' })).toBe(false);
  });

  it('match: a negated line is never yes, and words match whole words only', () => {
    for (const t of ['Not in stock', 'Currently unavailable', 'Not available', 'No longer available', 'Out of stock', 'Sold out']) {
      expect(value(t, { parse: 'match', match: ['in stock', 'available'] }), t).toBe(false);
    }
    expect(value('In stock, ships today', { parse: 'match', match: ['in stock', 'available'] })).toBe(true);
    expect(value('Available now', { parse: 'match', match: ['available'] })).toBe(true);
    expect(value('Restocking soon', { parse: 'match', match: ['stock'] })).toBe(false);
    expect(value('Sold out', { parse: 'match', match: ['sold out'] })).toBe(true);   // looking for the negation itself
    expect(negatedMatch('not currently in stock')).toBe(true);
    expect(negatedMatch('In stock')).toBe(false);
  });

  it('trim cuts the text before parsing', () => {
    expect(value('Kettle deluxe edition', { parse: 'text', trim: 6 })).toBe('Kettle');
    expect(value('Item 7 of 24.99', { parse: 'number', trim: 3 })).toBe('fail: v has no number ("Ite")');
  });
});

describe('number helpers', () => {
  it('firstNumber, firstPrice and firstDate', () => {
    expect(firstNumber('abc')).toBeNull();
    expect(firstNumber('v2: 10')).toBe(2);
    expect(firstPrice('2 items, total ¥1,200')).toBe(1200);
    expect(firstPrice('₹ 499')).toBe(499);
    expect(firstDate('from 1 March 2026 to 2 March 2026')).toBe('2026-03-01');
    expect(firstDate('no date')).toBeNull();
  });
});
