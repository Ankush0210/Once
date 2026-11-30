// Where a store recipe can run. This page runs only transforms on text it is handed (engine.ts runAutomation:
// pasted text stands in for read_page / read_selection / fetch_page). Anything that needs tabs, images, saved
// state, a schedule or a site goes to the Once extension, which has the permissions and confirmations for it.
import type { Recipe } from '@once/spec';

export type Placement = { where: 'page' } | { where: 'extension'; why: string };

export const TEXT_SOURCES = new Set(['code.read_page', 'code.read_selection', 'code.fetch_page']);
const EXTENSION_ONLY: Record<string, string> = {
  'code.list_tabs': 'reads your tabs',
  'code.close_tabs': 'reads your tabs',
  'code.capture_tab': 'reads an image',
  'code.store_get': 'keeps saved data between runs',
  'code.store_set': 'keeps saved data between runs',
  'code.inbox': 'puts results in your inbox',
};

/** Known from the listing alone, before its recipe can be read (a paid one not yet bought). */
export const KIND_WHY: Partial<Record<Recipe['kind'], string>> = {
  watch: 'checks a page on a schedule in the background',
  act: 'acts on a site with confirmations',
};

export function whereItRuns(recipe: Recipe): Placement {
  const ext = (why: string): Placement => ({ where: 'extension', why });
  const byKind = KIND_WHY[recipe.kind] ?? (recipe.targets && KIND_WHY.act);
  if (byKind) return ext(byKind);
  for (const s of recipe.steps) {
    if (s.kind in EXTENSION_ONLY) return ext(EXTENSION_ONLY[s.kind]!);
    if (s.kind.startsWith('ai.') && 'image' in s && s.image) return ext('reads an image');
  }
  if (recipe.inputs.some((i) => i.required && i.scope === 'install' && i.default === undefined)) return ext('needs settings this page cannot ask for');
  const hasText = recipe.inputs.some((i) => i.kind === 'text' || i.kind === 'longtext') || recipe.steps.some((s) => TEXT_SOURCES.has(s.kind));
  return hasText ? { where: 'page' } : ext('needs input this page cannot give it');
}
