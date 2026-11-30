import { describe, expect, it } from 'vitest';
import { badgeText, formatDay, setupCostText, toSummary, triggerText } from '../src/listing-view';
import { paidListing, priceListing, shopListing } from './fixtures';

describe('listing view helpers', () => {
  it('maps a listing to the ListingCard summary', () => {
    expect(toSummary(shopListing)).toEqual({
      id: 'shop-reorder', title: shopListing.title, description: shopListing.description, authorName: 'Team Once',
      kind: 'act', category: 'shopping', price: { amount: 0, currency: 'USD' }, rating: { count: 2, sum: 9 },
      badge: { levelShare: shopListing.badge!.levelShare },
    });
    expect(toSummary(paidListing).badge).toBeUndefined();
  });

  it('describes triggers in plain words', () => {
    expect(triggerText({ type: 'manual' })).toBe('When you run it');
    expect(triggerText({ type: 'schedule', every: { minutes: 60 } })).toBe('Every 60 minutes');
    expect(triggerText({ type: 'schedule', dailyAt: '08:00' })).toBe('Every day at 08:00');
    expect(triggerText({ type: 'schedule', weekly: { day: 1, at: '09:30' } })).toBe('Every Monday at 09:30');
    expect(triggerText({ type: 'schedule', monthly: { day: 3, at: '07:00' } })).toBe('Day 3 of every month at 07:00');
    expect(triggerText({ type: 'page_visit', urlPatterns: ['https://a.example/*'] })).toBe('When you open https://a.example/*');
  });

  it('describes setup cost', () => {
    expect(setupCostText(shopListing)).toBe('Setup may use up to 1 cloud AI call, once, with your consent.');
    expect(setupCostText(priceListing)).toBe('Setup runs on this device.');
    expect(setupCostText({ setupCost: { L2Calls: 3 } })).toBe('Setup may use up to 3 cloud AI calls, once, with your consent.');
  });

  it('summarizes the measured badge with date, model and stale mark', () => {
    expect(badgeText(shopListing.badge!)).toBe('Passed 92% of 12 tests with gemini-nano on Nov 26, 2026.');
    expect(badgeText(priceListing.badge!)).toBe('Passed 80% of 10 tests with gemini-nano on Nov 25, 2026. Stale: a recent re-test scored lower.');
    expect(formatDay(Date.UTC(2026, 0, 2))).toBe('Jan 2, 2026');
  });
});
