// onListingWrite (card C10, LLD §14.3/§14.4): keeps `searchTokens` in step with title, description and
// tags, using the tokenizer the client runs on queries. Writes only on change, so its own update (and
// the rank job's) ends the chain.
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { listingTokens } from '@once/store-client/tokenize';
import { REGION } from './lib/admin';

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The new token list, or undefined when the stored one is already right. */
export function tokensUpdate(data: Record<string, unknown>): string[] | undefined {
  const tokens = listingTokens({
    title: typeof data.title === 'string' ? data.title : '',
    description: typeof data.description === 'string' ? data.description : '',
    tags: strings(data.tags),
  });
  const current = strings(data.searchTokens);
  return current.length === tokens.length && current.every((t, i) => t === tokens[i]) ? undefined : tokens;
}

export const onListingWrite = onDocumentWritten({ document: 'listings/{id}', region: REGION }, async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const tokens = tokensUpdate(after.data() ?? {});
  // update(), not set(): if the listing was deleted meanwhile this fails instead of recreating it.
  if (tokens) await after.ref.update({ searchTokens: tokens });
});
