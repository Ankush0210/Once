import { describe, expect, it } from 'vitest';
import { priceCents, priceLockedReason, splitTags } from '../src/listing-form';

describe('priceCents', () => {
  it('reads dollars as cents; empty is free', () => {
    expect(priceCents('')).toBe(0);
    expect(priceCents('  ')).toBe(0);
    expect(priceCents('2.5')).toBe(250);
    expect(priceCents('1000')).toBe(100_000);
  });
  it('null for anything else, and above $1,000', () => {
    expect(priceCents('1.234')).toBeNull();
    expect(priceCents('-1')).toBeNull();
    expect(priceCents('abc')).toBeNull();
    expect(priceCents('1000.01')).toBeNull();
  });
});

describe('splitTags', () => {
  it('trims and drops empty tags', () => {
    expect(splitTags(' a, b ,, c ')).toEqual(['a', 'b', 'c']);
    expect(splitTags('')).toEqual([]);
  });
});

describe('priceLockedReason', () => {
  it('locks selling without a Google-linked account', () => {
    expect(priceLockedReason({ uid: null, googleLinked: false })).toMatch(/Google-linked/);
    expect(priceLockedReason({ uid: 'u', googleLinked: false, profile: { sellerEligible: true } })).toMatch(/Google-linked/);
  });
  it('locks until the account is seller eligible, then unlocks', () => {
    expect(priceLockedReason({ uid: 'u', googleLinked: true })).toMatch(/verified runs/);
    expect(priceLockedReason({ uid: 'u', googleLinked: true, profile: { sellerEligible: false } })).toMatch(/verified runs/);
    expect(priceLockedReason({ uid: 'u', googleLinked: true, profile: { sellerEligible: true } })).toBeUndefined();
  });
});
