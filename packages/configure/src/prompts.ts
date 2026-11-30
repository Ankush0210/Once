// Configure and heal pick prompts (LLD §9.3). The layout itself is buildPickPrompt in @once/ai, shared with
// run-time re-locate; this file only turns binding fields and recipe targets into pick items.
import { buildPickPrompt, type BuiltPrompt, type PickItem, type PickOutline } from '@once/ai';
import type { BindingDef, Fingerprint, Recipe } from '@once/spec';

/** What the install screen offers when a binding can't be set up. */
export const SKIP_LABEL = 'Skip, use on-device AI each run';

type FieldDef = NonNullable<BindingDef['fields']>[number];

/** Pick items for a fields binding: name, description and expected parse. */
export function fieldItems(fields: FieldDef[]): PickItem[] {
  return fields.map((f) => ({ key: f.name, description: f.description, parse: f.parse }));
}

/** Pick items for targets: description, expected role and (heal) what the element looked like before. */
export function targetItems(recipe: Recipe, keys: string[], previous: Record<string, Fingerprint> = {}): PickItem[] {
  return keys.map((key) => {
    const t = recipe.targets?.[key];
    const prev = previous[key];
    return {
      key,
      description: t?.description ?? key,
      ...(t?.role ? { role: t.role } : {}),
      ...(prev ? { previous: { name: prev.name, role: prev.role, near: prev.near } } : {}),
    };
  });
}

/** The configure prompt: pick items over the page outline, with the earlier level's failures (L2 only). */
export function buildConfigurePrompt(items: PickItem[], outline: PickOutline, failures: string[] = []): BuiltPrompt {
  return buildPickPrompt({ outline, items, ...(failures.length ? { failures } : {}) });
}
