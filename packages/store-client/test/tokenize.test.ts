import { describe, expect, it } from 'vitest';
import { listingTokens, MAX_LISTING_TOKENS, queryTokens, rerank, tokenize } from '../src/tokenize';

describe('tokenize', () => {
  it.each([
    ['Price and Stock Alert', ['price', 'stock', 'alert']],
    ['Alerts for prices!', ['alert', 'price']],
    ['the a an of to', []],
    ['class glass bus', ['class', 'glass', 'bus']],
    ['re-order: shop_reorder 2x', ['re', 'order', 'shop', 'reorder', '2x']],
    ['Price price PRICES', ['price']],
    ['Café Übersicht', ['café', 'übersicht']],
    ['  ', []],
  ])('%s', (text, expected) => {
    expect(tokenize(text)).toEqual(expected);
  });

  it('caps listing tokens at 50 and query tokens at 10', () => {
    const many = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
    expect(tokenize(many)).toHaveLength(MAX_LISTING_TOKENS);
    expect(queryTokens(many)).toHaveLength(10);
  });

  it('listing tokens use title, description and tags', () => {
    expect(listingTokens({ title: 'Shop reorder', description: 'Buys your usual items', tags: ['groceries'] }))
      .toEqual(['shop', 'reorder', 'buy', 'usual', 'item', 'grocerie']);
  });

  it('query and index agree on plurals', () => {
    const idx = listingTokens({ title: 'Bill to calendar', description: 'Turns bills into events' });
    for (const t of queryTokens('bills events')) expect(idx).toContain(t);
  });
});

describe('rerank', () => {
  it('orders by hits, then rankScore', () => {
    const items = [
      { id: 'a', searchTokens: ['price'], rankScore: 0.9 },
      { id: 'b', searchTokens: ['price', 'alert'], rankScore: 0.1 },
      { id: 'c', searchTokens: ['alert'], rankScore: 0.5 },
    ];
    expect(rerank(items, ['price', 'alert']).map((x) => x.id)).toEqual(['b', 'a', 'c']);
  });
});
