import { describe, expect, it } from 'vitest';
import type { Install, LedgerEntry } from '../src/hybrid/storage';
import { hostOf, productName, titleFromSetup, watchInfo } from '../src/hybrid/watch-info';

const price = (over: Partial<Install> = {}, state: Install['state'] = {}): Install => ({
  id: 'i1', catalogId: 'price-drop', title: 'Price drop alert', fields: { url: 'https://www.shop.example/p/aurora-kettle-1-7l/itm123', target: 700, every: 2 },
  allowCloud: false, paused: false, createdAt: 0, state, ...over,
});

describe('productName', () => {
  it('drops the store and sales wrapping from page titles', () => {
    expect(productName('Aurora Kettle 1.7L Steel - Aurora : Shopwell.com', 'https://www.shopwell.com/x')).toBe('Aurora Kettle 1.7L Steel');
    expect(productName('Salted Butter Price - Buy Online at ₹66 in India | freshcart', 'https://freshcart.example/p/1')).toBe('Salted Butter');
    expect(productName('Salted Butter - Buy at ₹66 Online | Instant Delivery - Quickbasket', 'https://www.quickbasket.example/pn/x')).toBe('Salted Butter');
    expect(productName('Bigmart.example: Buy Silent Mouse online', 'https://bigmart.example/dp/B0')).toBe('Silent Mouse');
    expect(productName('Silent Mouse, 5 Buttons, Black - Bigmart.com', 'https://www.bigmart.com/ip/1')).toBe('Silent Mouse, 5 Buttons, Black');
  });

  it('falls back to the URL path words, then the host', () => {
    expect(productName(undefined, 'https://www.shop.example/aurora-kettle-steel-body/p/itm1?pid=2')).toBe('Aurora Kettle Steel Body');
    expect(productName('', 'https://shop.example/dp/B0DXNTYWHV')).toBe('shop.example');
    expect(productName(undefined, undefined)).toBe('Product page');
    expect(productName('x'.repeat(200), undefined)).toHaveLength(70);
  });
});

describe('titleFromSetup', () => {
  const entry = (over: Partial<LedgerEntry>): LedgerEntry => ({ id: 'r', at: 1, installId: 'i1', automation: 'a', step: 'setup', level: 'L2', ms: 1, ok: true, result: '', reason: '', calls: { L1: 0, L2: 1 }, ...over });
  it('reads the Page line of the last successful setup prompt', () => {
    expect(titleFromSetup([entry({ sent: 'Page: Old Kettle (shop.example)\nc1 ₹1' }), entry({ sent: 'Page: Aurora Kettle 1.7L (www.shop.example)\n\nc1\n₹659' })])).toBe('Aurora Kettle 1.7L');
    expect(titleFromSetup([entry({ ok: false, sent: 'Page: Failed (x)' }), entry({ step: 'check', sent: 'Page: Check (x)' })])).toBeUndefined();
  });
});

describe('watchInfo', () => {
  it('names the product, store, alert price and how far the last price is from it', () => {
    const inst = price({}, { binding: { url: 'u', sampleText: '₹659', sampleNear: '', createdBy: 'L2', at: 0, pageTitle: 'Aurora Kettle 1.7L - Shop.example' }, last: { at: 1, ok: true, level: 'L0', result: '₹659, in stock: below 700.00' } });
    expect(watchInfo(inst)).toEqual({ name: 'Aurora Kettle 1.7L', host: 'shop.example', url: inst.fields.url, target: '₹700', now: '₹659', under: true, gap: '₹41 under your price' });
  });

  it('uses the setup price before the first check, and the store currency for the alert price', () => {
    const inst = price({ fields: { url: 'https://bigmart.example/ip/1', target: 11, every: 2 } }, { binding: { url: 'u', sampleText: '$10.37', sampleNear: '', createdBy: 'L2', at: 0 } });
    expect(watchInfo(inst)).toMatchObject({ target: '$11', now: '$10.37', under: true, gap: '$0.63 under your price' });
  });

  it('reads the price of a setup result and says when it is over the alert price', () => {
    const inst = price({ fields: { url: 'https://shop.example/x', target: 60, every: 2 } }, { last: { at: 1, ok: true, level: 'L2', result: 'Found the price: ₹66.00' } });
    expect(watchInfo(inst)).toMatchObject({ now: '₹66', under: false, gap: '₹6 over your price' });
  });

  it('formats Indian grouping for rupees and keeps a failed last run out of the price', () => {
    const inst = price({ fields: { url: 'https://shop.example/x', target: 129999, every: 2 } }, { binding: { url: 'u', sampleText: '₹1,24,999', sampleNear: '', createdBy: 'L2', at: 0 }, last: { at: 1, ok: false, level: 'L0', result: 'price rule found nothing' } });
    expect(watchInfo(inst)).toMatchObject({ target: '₹1,29,999', now: '₹1,24,999', gap: '₹5,000 under your price' });
  });

  it.each([
    ['Price: ₹659, in stock: below 700.00'], ['Deal price: ₹659: below 700.00'], ['M.R.P.: ₹1,499 ₹659, out of stock: below 700.00'],
    ['Found the price: Price: ₹659'],
  ])('reads the price from a result whose page text has colons of its own: %s', (result) => {
    const inst = price({}, { last: { at: 1, ok: true, level: 'L0', result } });
    expect(watchInfo(inst)).toMatchObject({ now: '₹659', target: '₹700', under: true, gap: '₹41 under your price' });
  });

  it('other automations show their page name and store only', () => {
    const inst = price({ catalogId: 'results-watch', title: 'Results posted watcher', fields: { url: 'https://exams.example/results/2026-board', every: 2 } });
    expect(watchInfo(inst)).toEqual({ name: '2026 Board', host: 'exams.example', url: 'https://exams.example/results/2026-board' });
    expect(hostOf('not a url')).toBe('');
  });
});
