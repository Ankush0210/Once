import { describe, expect, it } from 'vitest';
import { applyFilters, noModelShare, readSearch, writeSearch } from '../src/search-filters';
import { LISTINGS, paidListing, priceListing, shopListing } from './fixtures';

describe('readSearch / writeSearch', () => {
  it('reads every filter from the URL', () => {
    const s = readSearch(new URLSearchParams('q=price&kind=watch&category=shopping&trigger=schedule&price=free&perm=notify&site=shop&nomodel=1'));
    expect(s).toEqual({ q: 'price', kind: 'watch', category: 'shopping', trigger: 'schedule', price: 'free', perm: 'notify', site: 'shop', noModel: true });
  });

  it('ignores unknown values instead of failing', () => {
    expect(readSearch(new URLSearchParams('kind=nope&price=cheap&perm=root&trigger=x&category=?'))).toEqual({ q: '', noModel: false });
  });

  it('round-trips and leaves defaults out of the URL', () => {
    const s = readSearch(new URLSearchParams('q=a%20b&price=paid'));
    expect(writeSearch(s).toString()).toBe('q=a+b&price=paid');
    expect(writeSearch({ q: '', noModel: false }).toString()).toBe('');
    expect(writeSearch(readSearch(new URLSearchParams('site=localhost%3A5174'))).toString()).toBe('site=localhost%3A5174');
    expect(readSearch(new URLSearchParams('site=%20%20'))).toEqual({ q: '', noModel: false });
  });
});

describe('applyFilters', () => {
  it('filters by price', () => {
    expect(applyFilters(LISTINGS, { q: '', price: 'free', noModel: false }).map((l) => l.id)).toEqual([shopListing.id, priceListing.id]);
    expect(applyFilters(LISTINGS, { q: '', price: 'paid', noModel: false }).map((l) => l.id)).toEqual([paidListing.id]);
  });

  it('filters by kind, category, trigger and permission', () => {
    expect(applyFilters(LISTINGS, { q: '', kind: 'act', noModel: false })).toEqual([shopListing]);
    expect(applyFilters(LISTINGS, { q: '', trigger: shopListing.trigger.type, kind: 'act', noModel: false })).toEqual([shopListing]);
    expect(applyFilters(LISTINGS, { q: '', perm: 'act.sites', noModel: false })).toEqual([shopListing]);
    expect(applyFilters(LISTINGS, { q: '', category: 'work', noModel: false })).toEqual(LISTINGS.filter((l) => l.category === 'work'));
  });

  it('filters by a site the listing acts on (part of the pattern, any case)', () => {
    expect(applyFilters(LISTINGS, { q: '', site: 'Demo/Shop', noModel: false })).toEqual([shopListing]);
    expect(applyFilters(LISTINGS, { q: '', site: 'localhost:5174', noModel: false })).toEqual([shopListing]);
    expect(applyFilters(LISTINGS, { q: '', site: 'example.org', noModel: false })).toEqual([]);
  });

  it('keeps only listings that run with no model most of the time', () => {
    expect(applyFilters(LISTINGS, { q: '', noModel: true })).toEqual([shopListing]);
  });
});

describe('noModelShare', () => {
  it('accepts fractions or counts and is 0 without a badge', () => {
    expect(noModelShare(shopListing)).toBeCloseTo(0.9);
    expect(noModelShare({ ...shopListing, badge: { ...shopListing.badge!, levelShare: { L0: 6, L1: 2, L2: 2 } } })).toBeCloseTo(0.6);
    expect(noModelShare(paidListing)).toBe(0);
  });
});
