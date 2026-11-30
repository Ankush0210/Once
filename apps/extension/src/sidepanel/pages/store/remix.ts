// Remix (PLAN §8.1, LLD §14.3): copy a listing version into a new Studio draft with `parent` set, so publishing it
// records the lineage (the near-duplicate check requires a parent). The draft gets a fresh recipe id because the
// original id belongs to its owner. Studio's Publish tab reads `draft.parent`.
import { RECIPE_ID_PATTERN } from '@once/spec';
import type { Version } from '@once/store-client';
import type { Draft } from '../../../shared/keys';
import { local } from '../../../shared/storage';

export type RemixDraft = Draft & { parent: { id: string; version: string } };

export const REMIX_VERSION = '0.1.0';

/** `<id>-remix`, then `<id>-remix-2`, … (kept within the 64-character id limit). */
export function remixId(id: string, taken: (candidate: string) => boolean): string {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '-remix' : `-remix-${n}`;
    const candidate = `${id.slice(0, 64 - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!taken(candidate) && RECIPE_ID_PATTERN.test(candidate)) return candidate;
  }
}

/** Creates the remix draft and returns its id (the draft id is the new recipe id). */
export async function remixDraft(listingId: string, version: Version, now = Date.now): Promise<string> {
  let draftId = '';
  await local.update('drafts', (all = {}) => {
    draftId = remixId(listingId, (c) => c in all);
    const draft: RemixDraft = {
      recipe: { ...version.recipe, id: draftId, version: REMIX_VERSION },
      testCases: version.testCases ?? [],
      updatedAt: now(),
      parent: { id: listingId, version: version.version },
    };
    return { ...all, [draftId]: draft };
  });
  return draftId;
}
