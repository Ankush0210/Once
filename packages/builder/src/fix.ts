import { err, isPlainObject, ok, type CaseResult, type Json, type Recipe, type Result, type TestCase } from '@once/spec';
import { cloudCaller, type BuilderDeps } from './call';
import { applyFix, PATCH_RULE, type JsonPatchOp, type RecipePatch } from './patch';
import { buildFixPrompt, FIX_OUT } from './prompts/fix';
import { withRepairs, type DraftError, type Rejected } from './repair';

/** Reads the model's `{ ops: [{op, path, value: "<JSON>"}], explanation }` into a RecipePatch. */
export function readPatch(reply: unknown): Result<RecipePatch, Rejected> {
  const bad = (message: string, path = ''): Result<RecipePatch, Rejected> => err({ issues: [{ rule: PATCH_RULE, path, message }] });
  if (!isPlainObject(reply) || !Array.isArray(reply.ops) || typeof reply.explanation !== 'string') {
    return bad('reply must be {"ops": [...], "explanation": "..."}');
  }
  const ops: JsonPatchOp[] = [];
  for (const o of reply.ops) {
    if (!isPlainObject(o) || typeof o.op !== 'string' || typeof o.path !== 'string') return bad('each op needs "op" and "path"');
    const op = { op: o.op, path: o.path } as JsonPatchOp;
    if (o.op !== 'remove') {
      if (typeof o.value !== 'string') return bad(`${o.op} needs "value" as JSON text`, o.path);
      try { op.value = JSON.parse(o.value) as Json; } catch { return bad('value is not valid JSON', o.path); }
    }
    ops.push(op);
  }
  return ok({ ops, explanation: reply.explanation.slice(0, 500) });
}

/**
 * "Fix this" (LLD §10): a patch the editor shows as a diff. The patch is checked here (paths, validator,
 * commit safety) and repaired up to twice, but only applied when the creator accepts it (applyFix).
 */
export async function fix(
  deps: BuilderDeps, recipe: Recipe, failing: { case: TestCase; result: CaseResult },
): Promise<Result<RecipePatch, DraftError>> {
  const ask = cloudCaller(deps, 'fix', 'Suggest a fix for the failing test');
  return withRepairs(
    (repair) => ask(buildFixPrompt({ recipe, testCase: failing.case, result: failing.result, repair }), FIX_OUT),
    (reply) => {
      const patch = readPatch(reply);
      if (!patch.ok) return patch;
      const applied = applyFix(recipe, patch.value, deps.validate);
      return applied.ok ? ok(patch.value) : err({ issues: applied.error, draft: reply });
    },
  );
}
