// Visual editor logic (card D8), free of React: form fields generated from the catalog's params schemas, new
// steps per kind, step list operations, and validator issues grouped by path. The page renders what this returns.
import type { ZodTypeAny } from 'zod';
import {
  AI_KINDS, CATALOG, catalogEntry, isAIStep, validateRecipe, type AIStep, type Issue, type Json, type Recipe, type Step,
  type StepKind, type StepLevel, type ValidateContext,
} from '@once/spec';

// ---- Fields from a params schema -------------------------------------------------------------------------

/**
 * One form control for a `with` param: text, number, a yes/no (that may also be a template), a fixed list,
 * or JSON for anything structured (lists, objects, any Json value).
 */
export interface FieldSpec { name: string; type: 'text' | 'number' | 'bool' | 'enum' | 'json'; options?: string[]; optional: boolean }

type Def = { typeName?: string; innerType?: ZodTypeAny; schema?: ZodTypeAny; values?: readonly string[]; options?: ZodTypeAny[] };
const defOf = (z: ZodTypeAny): Def => (z as unknown as { _def: Def })._def;

/** Removes optional/default/nullable/refine wrappers. */
function unwrap(z: ZodTypeAny): { z: ZodTypeAny; optional: boolean } {
  let optional = false;
  for (;;) {
    const d = defOf(z);
    if (d.typeName === 'ZodOptional' || d.typeName === 'ZodDefault' || d.typeName === 'ZodNullable') { optional = true; z = d.innerType!; continue; }
    if (d.typeName === 'ZodEffects') { z = d.schema!; continue; }
    return { z, optional };
  }
}

function fieldType(z: ZodTypeAny): Pick<FieldSpec, 'type' | 'options'> {
  const d = defOf(z);
  switch (d.typeName) {
    case 'ZodString': return { type: 'text' };
    case 'ZodNumber': return { type: 'number' };
    case 'ZodBoolean': return { type: 'bool' };
    case 'ZodEnum': return { type: 'enum', options: [...(d.values ?? [])] };
    case 'ZodUnion': {
      const names = (d.options ?? []).map((o) => defOf(unwrap(o).z).typeName);
      if (names.includes('ZodBoolean') && names.every((n) => n === 'ZodBoolean' || n === 'ZodString')) return { type: 'bool' };
      return { type: 'json' };
    }
    default: return { type: 'json' };
  }
}

/** Form fields for a code or act kind's `with` params, in schema order; [] for AI kinds and param-less kinds. */
export function paramFields(kind: string): FieldSpec[] {
  const schema = catalogEntry(kind)?.params;
  if (!schema) return [];
  const obj = unwrap(schema).z as unknown as { shape?: Record<string, ZodTypeAny> };
  return Object.entries(obj.shape ?? {}).map(([name, z]) => {
    const u = unwrap(z);
    return { name, optional: u.optional, ...fieldType(u.z) };
  });
}

/** A neutral value for a required field, so a new step has the right shape. */
function blankValue(f: FieldSpec): Json {
  switch (f.type) {
    case 'number': return 0;
    case 'bool': return false;
    case 'enum': return f.options![0]!;
    case 'json': return '';
    default: return '';
  }
}

// ---- Steps ----------------------------------------------------------------------------------------------

export const isAIKind = (kind: string): boolean => (AI_KINDS as readonly string[]).includes(kind);

/** `base`, `base2`, … not used by another step. */
export function uniqueStepId(recipe: Pick<Recipe, 'steps'>, base: string): string {
  const stem = (base.replace(/[^A-Za-z0-9_]/g, '_').replace(/^[^A-Za-z_]+/, '') || 'step').slice(0, 28);
  const taken = new Set(recipe.steps.map((s) => s.id));
  if (!taken.has(stem)) return stem;
  for (let n = 2; ; n++) if (!taken.has(`${stem}${n}`)) return `${stem}${n}`;
}

/** A new step of `kind` with its required params blank and, for act steps that need one, the first target. */
export function newStep(kind: StepKind, recipe: Pick<Recipe, 'steps' | 'targets'>): Step {
  const id = uniqueStepId(recipe, kind.split('.')[1] ?? 'step');
  const e = CATALOG[kind];
  if (e.family === 'ai') {
    return {
      id, kind: kind as AIStep['kind'], instruction: '', input: '',
      output: { type: 'object', properties: { result: { type: 'string' } }, required: ['result'] }, route: e.route!, checks: [],
    };
  }
  const params = Object.fromEntries(paramFields(kind).filter((f) => !f.optional).map((f) => [f.name, blankValue(f)]));
  if (kind === 'act.sequence') params.steps = [{ kind: 'act.click' }];
  if (e.family === 'code') return { id, kind, with: params };
  const target = e.target === 'required' ? Object.keys(recipe.targets ?? {})[0] : undefined;
  return { id, kind, ...(Object.keys(params).length ? { with: params } : {}), ...(target ? { target } : {}) };
}

/** Changes a step's kind, keeping its id and the common fields (if, forEach) and the params that still fit. */
export function changeKind(step: Step, kind: StepKind, recipe: Pick<Recipe, 'steps' | 'targets'>): Step {
  const others = { ...recipe, steps: recipe.steps.filter((s) => s.id !== step.id) };
  const fresh = newStep(kind, others) as Step & { with?: Record<string, Json> };
  const old = step as Step & { with?: Record<string, Json>; target?: string };
  const keep = new Set(paramFields(kind).map((f) => f.name));
  const kept = Object.fromEntries(Object.entries(old.with ?? {}).filter(([k]) => keep.has(k)));
  const out = { ...fresh, id: step.id } as Step & { with?: Record<string, Json>; target?: string; if?: string; forEach?: string };
  if (fresh.with || Object.keys(kept).length) out.with = { ...fresh.with, ...kept };
  if (old.target && CATALOG[kind].target && CATALOG[kind].target !== 'none') out.target = old.target;
  if (step.if) out.if = step.if;
  if (step.forEach) out.forEach = step.forEach;
  if (isAIStep(step) && isAIStep(out)) return { ...out, instruction: step.instruction, input: step.input, output: step.output, checks: step.checks };
  return out;
}

const withSteps = (r: Recipe, steps: Step[]): Recipe => ({ ...r, steps });

export function addStep(r: Recipe, kind: StepKind, at = r.steps.length): Recipe {
  const steps = [...r.steps];
  steps.splice(at, 0, newStep(kind, r));
  return withSteps(r, steps);
}
export const removeStep = (r: Recipe, i: number): Recipe => withSteps(r, r.steps.filter((_, k) => k !== i));
export function moveStep(r: Recipe, i: number, delta: -1 | 1): Recipe {
  const j = i + delta;
  if (j < 0 || j >= r.steps.length) return r;
  const steps = [...r.steps];
  [steps[i], steps[j]] = [steps[j]!, steps[i]!];
  return withSteps(r, steps);
}
export function duplicateStep(r: Recipe, i: number): Recipe {
  const s = r.steps[i];
  if (!s) return r;
  const copy = { ...structuredClone(s), id: uniqueStepId(r, `${s.id}_copy`) } as Step;
  const steps = [...r.steps];
  steps.splice(i + 1, 0, copy);
  return withSteps(r, steps);
}
export const replaceStep = (r: Recipe, i: number, s: Step): Recipe => withSteps(r, r.steps.map((x, k) => (k === i ? s : x)));

/** Sets (or, with undefined, removes) one `with` param. */
export function setParam(step: Step, name: string, value: Json | undefined): Step {
  const prev = (step as { with?: Record<string, Json> }).with ?? {};
  const next = { ...prev };
  if (value === undefined) delete next[name];
  else next[name] = value;
  return { ...step, with: next } as Step;
}

/** Sets (or removes) a top-level step field such as `if`, `target` or `instruction`. */
export function setField<S extends Step>(step: S, name: string, value: Json | undefined): S {
  const next = { ...step } as Record<string, unknown>;
  if (value === undefined || value === '') delete next[name];
  else next[name] = value;
  return next as S;
}

// ---- Validation -----------------------------------------------------------------------------------------

/** Validator issues for the working copy (which may not even have the Recipe shape yet). */
export function checkRecipe(r: unknown, ctx: ValidateContext = {}): Issue[] {
  const v = validateRecipe(r, ctx);
  return v.ok ? [] : v.error;
}

/** Issues at `path` or below it (paths are dot paths, e.g. 'steps.1.with.url'). */
export const issuesAt = (issues: Issue[], path: string): Issue[] => issues.filter((i) => i.path === path || i.path.startsWith(`${path}.`));

/** Issues that belong to no step, target, input or binding form (shown at the top). */
export const recipeIssues = (issues: Issue[]): Issue[] => issues.filter((i) => !/^(steps|targets|inputs|setup)\./.test(i.path));

/** The highest level each step reached across the last report's cases. */
export function measuredLevels(cases: { levels: Record<string, StepLevel> }[] | undefined): Record<string, StepLevel> | undefined {
  if (!cases?.length) return undefined;
  const rank: Record<StepLevel, number> = { skipped: -1, code: 0, L0: 1, L1: 2, L2: 3 };
  const out: Record<string, StepLevel> = {};
  for (const c of cases) for (const [id, l] of Object.entries(c.levels)) if (out[id] === undefined || rank[l] > rank[out[id]!]) out[id] = l;
  return out;
}

/** Template text for a value shown in a text field: strings as is, other JSON as JSON. */
export const asText = (v: Json | undefined): string => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));

// ---- JSON view markers (card D9) ---------------------------------------------------------------------------

/** The line each path starts on in `JSON.stringify(value, null, 2)`. */
export function pathLines(value: unknown): Map<string, number> {
  const out = new Map<string, number>();
  let line = 1;
  const join = (p: string, k: string | number) => (p ? `${p}.${k}` : String(k));
  const walk = (x: unknown, path: string) => {
    out.set(path, line);
    const entries: [string | number, unknown][] = Array.isArray(x)
      ? x.map((e, i) => [i, e])
      : x && typeof x === 'object' ? Object.entries(x).filter(([, v]) => v !== undefined) : [];
    if (!entries.length) return;
    for (const [k, v] of entries) { line++; walk(v, join(path, k)); }
    line++;   // the closing bracket
  };
  walk(value, '');
  return out;
}

/** The line of an issue: its path, or the nearest parent path that has a line. */
export function issueLine(lines: Map<string, number>, path: string): number | undefined {
  const segs = path ? path.split('.') : [];
  for (let n = segs.length; n >= 0; n--) {
    const l = lines.get(segs.slice(0, n).join('.'));
    if (l !== undefined) return l;
  }
  return undefined;
}

export const prettyJson = (v: unknown): string => JSON.stringify(v, null, 2);
