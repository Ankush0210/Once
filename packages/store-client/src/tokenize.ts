// Search tokenizer (LLD §14.4). Pure; shared by onListingWrite (index) and searchListings (query).
export const MAX_LISTING_TOKENS = 50;
export const MAX_QUERY_TOKENS = 10; // Firestore array-contains-any limit we use

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'i', 'in', 'into', 'is', 'it', 'its',
  'me', 'my', 'of', 'on', 'or', 'our', 'so', 'that', 'the', 'their', 'then', 'this', 'to', 'up', 'was', 'we',
  'when', 'with', 'you', 'your',
]);

// "prices" → "price"; "class" and 3-letter words stay. Crude ("news" → "new") but the same rule runs
// at index and query time, so matches still line up.
const stem = (w: string): string => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** Lowercased words, plural `s` stripped, stopwords removed, de-duplicated in first-seen order. */
export function tokenize(text: string, max = MAX_LISTING_TOKENS): string[] {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || STOPWORDS.has(raw)) continue;
    out.add(stem(raw));
    if (out.size >= max) break;
  }
  return [...out];
}

export const listingTokens = (l: { title: string; description: string; tags?: string[] }): string[] =>
  tokenize([l.title, l.description, ...(l.tags ?? [])].join(' '));

export const queryTokens = (q: string): string[] => tokenize(q, MAX_QUERY_TOKENS);

/** Client-side re-rank: more query-token hits first, then rankScore. */
export function rerank<T extends { searchTokens: string[]; rankScore: number }>(items: T[], tokens: string[]): T[] {
  const hits = (t: T) => tokens.filter((q) => t.searchTokens.includes(q)).length;
  return items
    .map((item) => ({ item, h: hits(item) }))
    .sort((a, b) => b.h - a.h || b.item.rankScore - a.item.rankScore)
    .map((x) => x.item);
}
