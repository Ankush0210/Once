// Run-time template resolution (LLD §2.3): builds the scope a step sees and resolves its templates.
import {
  resolve, resolveParams, truthy, type InputDef, type Json, type Recipe, type TemplateScope,
} from '@once/spec';

/** Inputs with the recipe's defaults filled in for keys the user left out. */
export function inputsWithDefaults(defs: InputDef[], inputs: Record<string, Json>): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const d of defs) if (d.default !== undefined) out[d.key] = d.default;
  return { ...out, ...inputs };
}

export function runScope(
  recipe: Recipe, inputs: Record<string, Json>, outputs: Record<string, Json>,
  run: { now: number; id: string }, triggerUrl?: string,
): TemplateScope {
  return { inputs: inputsWithDefaults(recipe.inputs, inputs), steps: outputs, run, trigger: triggerUrl === undefined ? {} : { url: triggerUrl } };
}

export const itemScope = (scope: TemplateScope, item: Json, index: number): TemplateScope => ({ ...scope, item, index });

export interface Resolution<T> { value: T; warnings: string[] }

/** `if`: missing means run; otherwise the template's value must be truthy. */
export function resolveIf(t: string | undefined, scope: TemplateScope): Resolution<boolean> {
  if (t === undefined) return { value: true, warnings: [] };
  const r = resolve(t, scope, 'param');
  return { value: truthy(r.value), warnings: r.warnings };
}

/** `forEach`: the list to iterate, or null when the template doesn't give an array. */
export function resolveForEach(t: string, scope: TemplateScope): Resolution<Json[] | null> {
  const r = resolve(t, scope, 'param');
  return { value: Array.isArray(r.value) ? r.value : null, warnings: r.warnings };
}

export function resolveWith(params: Record<string, Json> | undefined, scope: TemplateScope): Resolution<Record<string, Json>> {
  const r = resolveParams(params ?? {}, scope);
  return { value: r.value as Record<string, Json>, warnings: r.warnings };
}

export function resolveText(t: string, scope: TemplateScope): Resolution<string> {
  const r = resolve(t, scope, 'string');
  return { value: typeof r.value === 'string' ? r.value : String(r.value), warnings: r.warnings };
}
