import type { Json } from './json';
import type { Recipe } from './recipe';
import { refsOf } from './template';

/**
 * Hosts a recipe may fetch (HLD security table: "Fetch only to declared hosts"). Validator rule 9
 * makes every `code.fetch_page` URL either rooted at a `url` input or a literal URL with a literal
 * origin, so the hosts are known before running: show them at install and check them at run time.
 */

const originOf = (text: string): string | null => {
  try {
    const u = new URL(text);
    return /^https?:$/.test(u.protocol) ? u.origin : null;
  } catch {
    return null;
  }
};

type FetchRecipe = Pick<Recipe, 'steps' | 'inputs'>;

/**
 * Origins (`https://host[:port]`) the recipe's fetch steps may reach, given the user's input values
 * (falling back to input defaults). Literal fetch URLs contribute their origin; url-input-rooted ones
 * the input value's origin. Empty or invalid values add nothing.
 */
export function fetchOrigins(recipe: FetchRecipe, inputs: Record<string, Json> = {}): string[] {
  const out = new Set<string>();
  for (const step of recipe.steps) {
    if (step.kind !== 'code.fetch_page') continue;
    const url = (step as { with?: Record<string, Json> }).with?.url;
    if (typeof url !== 'string') continue;
    if (!url.startsWith('{{')) {
      const o = originOf(url.replace(/\{\{[^}]*\}\}/g, 'x'));
      if (o) out.add(o);
      continue;
    }
    const first = refsOf(url)[0];
    if (first?.root !== 'inputs' || first.path.length !== 2) continue;
    const def = recipe.inputs.find((i) => i.key === first.key && i.kind === 'url');
    if (!def) continue;
    const value = Object.hasOwn(inputs, def.key) ? inputs[def.key] : def.default;
    const o = typeof value === 'string' ? originOf(value) : null;
    if (o) out.add(o);
  }
  return [...out];
}

/**
 * Run-time host check for a fetch (and for each redirect hop): true only when `url`'s origin is one
 * of `fetchOrigins(recipe, inputs)`. Callers still apply the scheme/loopback rules.
 */
export function fetchOriginDeclared(url: string, recipe: FetchRecipe, inputs: Record<string, Json> = {}): boolean {
  const o = originOf(url);
  return o !== null && fetchOrigins(recipe, inputs).includes(o);
}
