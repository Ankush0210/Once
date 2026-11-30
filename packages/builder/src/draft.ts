import { err, validateRecipe, type Recipe, type Result, type ValidateContext } from '@once/spec';
import { cloudCaller, type BuilderDeps } from './call';
import type { BuildInput, Plan } from './plan';
import { buildDraftPrompt, RECIPE_OUT } from './prompts/draft';
import { readJsonField, withRepairs, type DraftError, type Rejected } from './repair';

/**
 * Reads `{ recipe: "<JSON>" }` and validates it; the parsed draft rides along with the issues.
 * `adjust` lets code fix the parsed draft before validation (recorded commit marks).
 */
export function checkRecipeReply(reply: unknown, ctx?: ValidateContext, adjust?: (draft: unknown) => void): Result<Recipe, Rejected> {
  const parsed = readJsonField(reply, 'recipe');
  if (!parsed.ok) return parsed;
  adjust?.(parsed.value);
  const v = validateRecipe(parsed.value, ctx);
  return v.ok ? v : err({ issues: v.error, draft: parsed.value });
}

/** Plan → recipe, validated, with up to MAX_REPAIRS repair calls (LLD §10). */
export async function draft(deps: BuilderDeps, plan: Plan, input: BuildInput): Promise<Result<Recipe, DraftError>> {
  const ask = cloudCaller(deps, 'draft', 'Write the recipe from your plan');
  const minScheduleMinutes = deps.validate?.minScheduleMinutes;
  return withRepairs(
    (repair) => ask(buildDraftPrompt({ plan, input, minScheduleMinutes, repair }), RECIPE_OUT),
    (reply) => checkRecipeReply(reply, deps.validate),
  );
}
