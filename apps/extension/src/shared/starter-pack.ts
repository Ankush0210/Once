// The starter pack (PLAN §9): recipes 1–6 are pre-installed on first run, so the Library is not empty. They are
// installed turned off, with their input defaults and no bindings: nothing runs in the background and no host
// permission is used until the person sets one up and turns it on in the Library (manual runs work right away).
// Runs once per profile (starterPackAt), so uninstalling a starter recipe sticks.
import pageWatcher from '@once/recipes/page-watcher/recipe.json';
import priceStockAlert from '@once/recipes/price-stock-alert/recipe.json';
import morningDigest from '@once/recipes/morning-digest/recipe.json';
import article30s from '@once/recipes/article-30s/recipe.json';
import billToCalendar from '@once/recipes/bill-to-calendar/recipe.json';
import politeReply from '@once/recipes/polite-reply/recipe.json';
import { contentHash, RecipeSchema, validateRecipe, type Json, type Recipe } from '@once/spec';
import type { InstalledRecipe } from './keys';
import { local } from './storage';

const RAW: unknown[] = [pageWatcher, priceStockAlert, morningDigest, article30s, billToCalendar, politeReply];

export const STARTER_IDS = ['page-watcher', 'price-stock-alert', 'morning-digest', 'article-30s', 'bill-to-calendar', 'polite-reply'] as const;

/** The bundled starter recipes, shape-checked only (validation for this build happens at install). */
export const starterRecipes = (): Recipe[] => RAW.map((r) => RecipeSchema.parse(r));

export interface StarterResult { installed: string[]; skipped: { id: string; reason: string }[] }

/** Install-scope input defaults, the same starting values the install screen shows. */
const defaults = (r: Recipe): Record<string, Json> =>
  Object.fromEntries(r.inputs.filter((d) => d.scope === 'install' && d.default !== undefined).map((d) => [d.key, d.default as Json]));

/**
 * Pre-installs the starter pack once. Recipes the validator rejects for this build (for example localhost
 * patterns in a release build) are skipped with the reason; recipes already installed are left as they are.
 */
export async function installStarterPack(o: { allowLocalhost: boolean; now?: number }): Promise<StarterResult> {
  const result: StarterResult = { installed: [], skipped: [] };
  if ((await local.get('starterPackAt')) !== undefined) return result;
  const now = o.now ?? Date.now();
  const records: Record<string, InstalledRecipe> = {};
  for (const raw of RAW) {
    const v = validateRecipe(raw, { allowLocalhost: o.allowLocalhost });
    if (!v.ok) {
      const id = (raw as { id?: string }).id ?? '?';
      result.skipped.push({ id, reason: v.error.map((i) => `rule ${i.rule} ${i.path}: ${i.message}`).join('; ') });
      continue;
    }
    const recipe = v.value;
    records[recipe.id] = {
      recipe, hash: await contentHash(recipe), version: recipe.version, inputs: defaults(recipe),
      installedAt: now, enabled: false, unattended: false, driver: 'dom',
    };
  }
  await local.update('installed', (all = {}) => {
    const next = { ...all };
    for (const [id, rec] of Object.entries(records)) {
      if (next[id]) continue;
      next[id] = rec;
      result.installed.push(id);
    }
    return next;
  });
  await local.set('starterPackAt', now);
  return result;
}
