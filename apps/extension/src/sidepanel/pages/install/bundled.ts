// Dev and test builds only (ALLOW_LOCALHOST): the act recipes the Once page hands off with OPEN_INSTALL
// (apps/web/src/hybrid/items/act) install from the copy bundled here when the store has no version of them: no
// emulators running, nothing seeded, or no Firebase at all. Release builds always read the store.
import formHelper from '@once/recipes/form-helper/recipe.json';
import shopReorder from '@once/recipes/shop-reorder/recipe.json';
import { contentHash, err, ok, RecipeSchema, type Result } from '@once/spec';
import { storeError, type StoreError, type Version } from '@once/store-client';
import { ALLOW_LOCALHOST } from '../../../shared/env';
import type { StoreApi } from '../../state/services';

const BUNDLED: Record<string, unknown> = { 'shop-reorder': shopReorder, 'form-helper': formHelper };

export const hasBundled = (id: string, allow = ALLOW_LOCALHOST): boolean => allow && Object.hasOwn(BUNDLED, id);

async function bundledVersion(id: string): Promise<Version> {
  const recipe = RecipeSchema.parse(BUNDLED[id]);
  const hash = await contentHash(recipe);
  return {
    version: recipe.version, recipe, contentHash: hash, changelog: 'Bundled with this dev build.', permissions: recipe.permissions,
    createdAt: 0, testReport: { contentHash: hash, n: 0, pass: 0, passRate: 0, levels: { L0: 0, L1: 0, L2: 0 } },
  };
}

/** The store's version; for a bundled recipe in a dev build, the bundled copy when the store has none in time. */
export async function loadVersion(
  store: Pick<StoreApi, 'getVersion'> | null, id: string, o: { allow?: boolean; timeoutMs?: number } = {},
): Promise<Result<Version, StoreError>> {
  if (!hasBundled(id, o.allow)) return store ? store.getVersion(id) : err(storeError('UNAVAILABLE', 'The store is not connected in this build.'));
  if (store) {
    // An offline Firestore can take many seconds to give up; a dev install should not wait for it.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), o.timeoutMs ?? 4000); });
    const r = await Promise.race([store.getVersion(id), late]);
    clearTimeout(timer);
    if (r?.ok) return r;
  }
  return ok(await bundledVersion(id));
}
