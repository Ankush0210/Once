// retestListings (card C11, LLD §14.3), weekly: for the top 50 data listings, re-runs the AI steps of the
// latest version on its stored data test cases (step inputs rendered from the case inputs, or the case's
// source text where a step reads a code step's output) with the server Gemini client and the shared
// verifier. A pass rate more than 20 points under the badge sets `badge.stale`.
// Without GEMINI_API_KEY (local runs) nothing is re-tested: the recipe is only re-validated and the
// result is labeled "local fallback, not re-tested".
import { logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { buildPrompt, normText, NUMBER_TOLERANCE, select, toJsonSchema, verify } from '@once/ai';
import {
  err, isAIStep, isPlainObject, ok, RecipeSchema, refsOf, resolve, TestCaseSchema, toText, validateRecipe, type AIStep, type Json,
  type Recipe, type Result, type TestCase,
} from '@once/spec';
import { db, isEmulator, REGION, type Firestore } from './lib/admin';
import { serverConfig } from './lib/config';
import { geminiFromEnv, geminiSecrets, type GeminiClient } from './lib/gemini';

export const RETEST_TOP = 50;
/** Badge pass rate minus this is the stale line (LLD §14.3: "below the badge minus 20 points"). */
export const STALE_DROP = 0.2;
export const LOCAL_FALLBACK_NOTE = 'local fallback, not re-tested';

export const isStale = (badgePassRate: number, passRate: number): boolean => passRate < badgePassRate - STALE_DROP;

export interface RetestResult { n: number; pass: number; passRate: number }

type Expected = Json | { anyOf: Json[] };

function matches(actual: unknown, want: Expected): boolean {
  if (isPlainObject(want) && Array.isArray(want.anyOf) && Object.keys(want).length === 1) return want.anyOf.some((w) => matches(actual, w));
  if (typeof want === 'number') return typeof actual === 'number' && Math.abs(actual - want) <= NUMBER_TOLERANCE;
  if (typeof want === 'string') return typeof actual === 'string' && normText(actual) === normText(want);
  return JSON.stringify(actual) === JSON.stringify(want);
}

/** `expected` keys are "<step id>.<field>" (builder test-case format). */
function expectedHolds(step: AIStep, output: unknown, expected: TestCase['expected']): boolean {
  return Object.entries(expected ?? {})
    .filter(([key]) => key.startsWith(`${step.id}.`))
    .every(([key, want]) => select(output, key.slice(step.id.length + 1)).every((p) => matches(p.value, want)));
}

/** Case inputs over the recipe's input defaults (as the runner fills them). */
function caseInputs(recipe: Recipe, c: TestCase): Record<string, Json> {
  const defaults = recipe.inputs.flatMap((d) => (d.default === undefined ? [] : [[d.key, d.default] as const]));
  return { ...Object.fromEntries(defaults), ...(c.inputs ?? {}) };
}

/** True when the template reads only inputs, run values and outputs of the AI steps already run here. */
const fromScope = (template: string, aiDone: ReadonlySet<string>): boolean =>
  refsOf(template).every((r) => r.root === 'inputs' || r.root === 'run' || (r.root === 'steps' && r.key !== undefined && aiDone.has(r.key)));

/**
 * The text one AI step sees for a case: its `input` template rendered from the case inputs and earlier AI
 * outputs, as the runtime does. When the template reads a code step's output (code steps don't run
 * server-side, e.g. a fetched page), the case's source text stands in; without one the case can't run.
 */
export function stepInput(step: AIStep, recipe: Recipe, c: TestCase, outputs: Record<string, Json>): string | undefined {
  if (!fromScope(step.input, new Set(Object.keys(outputs)))) return c.source?.text;
  const scope = { inputs: caseInputs(recipe, c), steps: outputs, run: { now: Date.now(), id: 'retest' } };
  return toText(resolve(step.input, scope).value);
}

/** Data cases every server-side AI step can get an input for (checked before any Gemini call). */
export function runnableCases(steps: AIStep[], cases: TestCase[]): TestCase[] {
  return cases.filter((c) => {
    if (c.kind !== 'data') return false;
    const done = new Set<string>();
    return steps.every((s) => {
      const ok = fromScope(s.input, done) || typeof c.source?.text === 'string';
      done.add(s.id);
      return ok;
    });
  });
}

/**
 * Runs each runnable data case through every top-level text AI step (`if` and code steps are not run
 * server-side). A Gemini error aborts: an outage must not mark badges stale.
 */
export async function retestVersion(recipe: Recipe, cases: TestCase[], gemini: GeminiClient): Promise<Result<RetestResult>> {
  const steps = recipe.steps.filter(isAIStep).filter((s) => !s.image && !s.forEach);
  if (!steps.length) return ok({ n: 0, pass: 0, passRate: 0 });
  const runnable = runnableCases(steps, cases);
  let pass = 0;
  for (const c of runnable) {
    const outputs: Record<string, Json> = {};
    let casePass = true;
    for (const step of steps) {
      const input = stepInput(step, recipe, c, outputs) ?? '';
      const reply = await gemini.generateJson({ prompt: buildPrompt(step, input).text, schema: toJsonSchema(step.output) });
      if (!reply.ok) return err(reply.error);
      if (reply.value.json !== undefined) outputs[step.id] = reply.value.json as Json;
      if (!verify(reply.value.json, step, input).pass || !expectedHolds(step, reply.value.json, c.expected)) casePass = false;
    }
    if (casePass) pass += 1;
  }
  return ok({ n: runnable.length, pass, passRate: runnable.length ? pass / runnable.length : 0 });
}

const allowLocalhost = (): boolean => isEmulator() || process.env.ONCE_ALLOW_LOCALHOST === '1';

/**
 * The Firestore update for one listing, or undefined to leave it alone (no badge, no version, nothing
 * testable, or Gemini failed).
 */
export async function retestUpdate(
  listing: Record<string, unknown>, version: Record<string, unknown> | undefined, gemini: GeminiClient | undefined, now: number,
): Promise<Record<string, unknown> | undefined> {
  const badge = listing.badge as { passRate?: unknown } | undefined;
  if (typeof badge?.passRate !== 'number' || !version) return undefined;

  if (!gemini) {
    const v = validateRecipe(version.recipe, { minScheduleMinutes: serverConfig().minScheduleMinutes, allowLocalhost: allowLocalhost() });
    return {
      retest: { source: 'local fallback', note: LOCAL_FALLBACK_NOTE, valid: v.ok, at: now },
      // A recipe the current rules reject can't keep a fresh badge; otherwise the badge is left as is.
      ...(v.ok ? {} : { 'badge.stale': true }),
    };
  }

  const recipe = RecipeSchema.safeParse(version.recipe);
  if (!recipe.success) return undefined;
  const cases = (Array.isArray(version.testCases) ? version.testCases : []).flatMap((c) => {
    const parsed = TestCaseSchema.safeParse(c);
    return parsed.success ? [parsed.data] : [];
  });
  const r = await retestVersion(recipe.data, cases, gemini);
  if (!r.ok) {
    logger.warn('retest skipped: Gemini failed', { id: recipe.data.id, error: r.error });
    return undefined;
  }
  if (!r.value.n) {
    logger.info('retest skipped: no stored case can run server-side', { id: recipe.data.id, cases: cases.length });
    return undefined;
  }
  return {
    'badge.stale': isStale(badge.passRate, r.value.passRate),
    retest: { source: 'gemini', model: gemini.model, n: r.value.n, pass: r.value.pass, passRate: r.value.passRate, at: now },
  };
}

/** One weekly pass over the top data listings (watch and transform; act recipes need a browser). */
export async function retestAll(store: Firestore, gemini: GeminiClient | undefined, now = Date.now()): Promise<{ checked: number; stale: number }> {
  if (!gemini) logger.info(`retestListings: no GEMINI_API_KEY, ${LOCAL_FALLBACK_NOTE}.`);
  // Over-fetch and filter by kind in memory so the query only needs the (status, rankScore) index.
  const top = await store.collection('listings').where('status', '==', 'published').orderBy('rankScore', 'desc').limit(RETEST_TOP * 3).get();
  const data = top.docs.filter((d) => d.get('kind') !== 'act').slice(0, RETEST_TOP);
  let checked = 0;
  let stale = 0;
  for (const l of data) {
    const version = await l.ref.collection('versions').doc(String(l.get('latestVersion'))).get();
    const update = await retestUpdate(l.data(), version.data(), gemini, now);
    if (!update) continue;
    await l.ref.update(update);
    checked += 1;
    if (update['badge.stale'] === true) stale += 1;
  }
  return { checked, stale };
}

export const retestListings = onSchedule(
  { schedule: 'every monday 04:00', timeZone: 'UTC', region: REGION, secrets: geminiSecrets(), timeoutSeconds: 540 },
  async () => {
    logger.info('retestListings done', await retestAll(db(), geminiFromEnv()));
  },
);
