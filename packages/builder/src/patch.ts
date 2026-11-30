// JSON Patch for "Fix this" (LLD §10): RFC 6902 add/replace/remove, limited paths, applied only when accepted.
import {
  err, isActStep, isPlainObject, ok, staticRisk, validateRecipe,
  type Issue, type Json, type Recipe, type Result, type ValidateContext,
} from '@once/spec';

export interface JsonPatchOp { op: 'add' | 'replace' | 'remove'; path: string; value?: Json }
export interface RecipePatch { ops: JsonPatchOp[]; explanation: string }

/**
 * A fix may only touch steps (instructions and examples live there) and targets. Inputs, permissions, sites,
 * trigger, setup and cloud stay as the creator set them.
 */
export const PATCH_ROOTS = ['steps', 'targets'] as const;
export const MAX_PATCH_OPS = 20;
/** Issues found by patch checks, not by a validator rule. */
export const PATCH_RULE = 0;

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

export function parsePointer(path: string): string[] | null {
  if (!path.startsWith('/')) return null;
  return path.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
}

const issue = (path: string, message: string): Issue => ({ rule: PATCH_RULE, path, message });

/** Shape and path limits, before anything is applied. */
export function patchIssues(ops: JsonPatchOp[]): Issue[] {
  const out: Issue[] = [];
  if (ops.length === 0) out.push(issue('', 'the patch has no operations'));
  if (ops.length > MAX_PATCH_OPS) out.push(issue('', `the patch has ${ops.length} operations (max ${MAX_PATCH_OPS})`));
  for (const o of ops) {
    const segs = parsePointer(o.path);
    if (!['add', 'replace', 'remove'].includes(o.op)) out.push(issue(o.path, `operation "${o.op}" is not allowed (add, replace, remove)`));
    if (!segs) { out.push(issue(o.path, 'path must be a JSON pointer starting with /')); continue; }
    if (!(PATCH_ROOTS as readonly string[]).includes(segs[0] ?? '') || segs.length < 2) {
      out.push(issue(o.path, `a fix may only change ${PATCH_ROOTS.map((r) => `/${r}/…`).join(' or ')}`));
    }
    if (segs.some((s) => FORBIDDEN_SEGMENTS.has(s))) out.push(issue(o.path, 'path segment is not allowed'));
    if (o.op !== 'remove' && o.value === undefined) out.push(issue(o.path, `${o.op} needs a value`));
  }
  return out;
}

/** Applies ops to a copy. Fails on the first op whose parent is missing or whose index is out of range. */
export function applyPatch(doc: Json, ops: JsonPatchOp[]): Result<Json, Issue> {
  const root = structuredClone(doc);
  for (const o of ops) {
    const segs = parsePointer(o.path);
    if (!segs || segs.length === 0) return err(issue(o.path, 'cannot patch the whole document'));
    let parent: Json | undefined = root;
    for (const s of segs.slice(0, -1)) {
      parent = Array.isArray(parent) ? parent[Number(s)] : isPlainObject(parent) && Object.hasOwn(parent, s) ? parent[s] : undefined;
      if (parent === undefined) return err(issue(o.path, 'path does not exist'));
    }
    const key = segs.at(-1)!;
    const value = o.value as Json;
    if (Array.isArray(parent)) {
      const i = key === '-' && o.op === 'add' ? parent.length : /^(0|[1-9]\d*)$/.test(key) ? Number(key) : -1;
      if (i < 0 || i > parent.length || (o.op !== 'add' && i === parent.length)) return err(issue(o.path, 'array index out of range'));
      if (o.op === 'add') parent.splice(i, 0, value);
      else if (o.op === 'replace') parent[i] = value;
      else parent.splice(i, 1);
    } else if (isPlainObject(parent)) {
      const has = Object.hasOwn(parent, key);
      if (o.op !== 'add' && !has) return err(issue(o.path, 'path does not exist'));
      if (o.op === 'remove') delete parent[key];
      else parent[key] = value;
    } else {
      return err(issue(o.path, 'parent is not an object or array'));
    }
  }
  return ok(root);
}

/** A fix may never weaken safety: commit targets stay commit, and commit act steps stay commit. */
export function commitIssues(before: Recipe, after: Recipe): Issue[] {
  const out: Issue[] = [];
  for (const [key, t] of Object.entries(before.targets ?? {})) {
    const now = after.targets && Object.hasOwn(after.targets, key) ? after.targets[key] : undefined;
    if (t.commit && now && !now.commit) out.push(issue(`targets.${key}.commit`, 'a fix may not remove a commit mark'));
  }
  const was = new Map(before.steps.filter(isActStep).map((s) => [s.id, staticRisk(s, before)]));
  after.steps.forEach((s, i) => {
    if (isActStep(s) && was.get(s.id) === 'commit' && staticRisk(s, after) !== 'commit') {
      out.push(issue(`steps.${i}`, `step "${s.id}" was a commit step and must stay one`));
    }
  });
  return out;
}

/** Path limits → apply → validator → commit safety. Returns the patched, valid recipe. */
export function applyFix(recipe: Recipe, patch: RecipePatch, ctx?: ValidateContext): Result<Recipe, Issue[]> {
  const limits = patchIssues(patch.ops);
  if (limits.length) return err(limits);
  const applied = applyPatch(recipe as unknown as Json, patch.ops);
  if (!applied.ok) return err([applied.error]);
  const v = validateRecipe(applied.value, ctx);
  if (!v.ok) return v;
  const safety = commitIssues(recipe, v.value);
  return safety.length ? err(safety) : v;
}
