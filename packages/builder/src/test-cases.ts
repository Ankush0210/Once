import { err, isPlainObject, ok, onceError, TestCaseSchema, type Recipe, type Result, type TestCase } from '@once/spec';
import { cloudCaller, type BuilderDeps } from './call';
import type { PageContext } from './plan';
import { buildTestsPrompt, TESTS_OUT } from './prompts/tests';
import { readJsonField } from './repair';

export const DEFAULT_TEST_CASES = 10;
export const MAX_TEST_CASES = 30;

/**
 * Keeps the model's cases that are usable for this recipe: valid TestCase shape, only declared input keys,
 * a source or inputs for data recipes, a startUrl for act recipes. Code sets `kind` and numbers the ids.
 */
export function readTestCases(reply: unknown, recipe: Recipe, n: number): Result<TestCase[]> {
  const parsed = readJsonField(reply, 'cases');
  const list = parsed.ok ? parsed.value : undefined;
  if (!Array.isArray(list)) return err(onceError('VERIFY_FAILED', 'The test case reply was not a JSON array.'));
  const kind = recipe.kind === 'act' ? 'act' : 'data';
  const keys = new Set(recipe.inputs.map((i) => i.key));
  const cases: TestCase[] = [];
  for (const c of list) {
    if (!isPlainObject(c) || cases.length >= n) continue;
    const r = TestCaseSchema.safeParse({ ...c, id: 'pending', kind });
    if (!r.success) continue;
    const tc = r.data;
    if (Object.keys(tc.inputs ?? {}).some((k) => !keys.has(k))) continue;
    if (kind === 'data' ? !tc.source?.text && !tc.inputs : !tc.startUrl) continue;
    cases.push({ ...tc, id: `t${String(cases.length + 1).padStart(2, '0')}` });
  }
  if (!cases.length) return err(onceError('VERIFY_FAILED', 'None of the generated test cases fit the recipe.'));
  return ok(cases);
}

/** Generates test cases the creator then edits (LLD §10). One L2 call. */
export async function testCases(
  deps: BuilderDeps, recipe: Recipe, n = DEFAULT_TEST_CASES, ctx: { pageContext?: PageContext } = {},
): Promise<Result<TestCase[]>> {
  const count = Math.max(1, Math.min(MAX_TEST_CASES, Math.floor(n)));
  const ask = cloudCaller(deps, 'tests', 'Write test cases for your recipe');
  const reply = await ask(buildTestsPrompt(recipe, count, ctx.pageContext), TESTS_OUT);
  if (!reply.ok) return reply;
  return readTestCases(reply.value, recipe, count);
}
