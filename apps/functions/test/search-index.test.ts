// Card C10: the index tokens onListingWrite stores, and that they line up with query tokens.
import { describe, expect, it } from 'vitest';
import { MAX_LISTING_TOKENS, queryTokens } from '@once/store-client/tokenize';
import { tokensUpdate } from '../src/search-index';

const listing = { title: 'Price and stock alert', description: 'Tells you when the prices drop.', tags: ['Shopping', 'alerts'] };

describe('tokensUpdate', () => {
  it('builds lowercased title, description and tag tokens, plural s stripped, stopwords removed', () => {
    expect(tokensUpdate(listing)).toEqual(['price', 'stock', 'alert', 'tell', 'drop', 'shopping']);
  });

  it('returns undefined when the stored tokens are already right (ends the trigger chain)', () => {
    const tokens = tokensUpdate(listing);
    expect(tokensUpdate({ ...listing, searchTokens: tokens })).toBeUndefined();
  });

  it('rebuilds stale or reordered tokens', () => {
    expect(tokensUpdate({ ...listing, searchTokens: ['price'] })).toHaveLength(6);
    expect(tokensUpdate({ ...listing, searchTokens: ['stock', 'price', 'alert', 'tell', 'drop', 'shopping'] })).toBeDefined();
  });

  it('caps at 50 tokens and ignores junk fields', () => {
    const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ');
    expect(tokensUpdate({ title: long, description: 7, tags: [1, 'x'] })).toHaveLength(MAX_LISTING_TOKENS);
    expect(tokensUpdate({ title: 'Kettle' })).toEqual(['kettle']);
    expect(tokensUpdate({})).toBeUndefined(); // nothing to index, nothing stored: no write
  });

  it('matches what a client query for the same words produces', () => {
    const stored = tokensUpdate(listing) ?? [];
    for (const t of queryTokens('Stock alerts for prices')) expect(stored).toContain(t);
  });
});
