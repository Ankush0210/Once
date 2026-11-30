// Seeds the store with the 13 recipes in recipes/ (card C14). Every listing goes through the real
// publishRecipe callable (no direct writes) from labeled "Demo creator" accounts. Reviews are never
// seeded: they only come from reportRun + submitReview after real runs (F6).
//
// Test reports, in order of preference:
//   1. the newest eval/results/*.json entry for the recipe's id and version (real Chrome, real models);
//   2. otherwise (local only) the recipe integration tests in recipes/ run now with scripted fake models,
//      labeled "fake-AI test report (local)" in the console and in the version changelog.
//
// Paid listings (receipt-to-expense, test mode) need a seller-eligible creator. Eligibility normally comes
// from rankListings after real verified runs; in the local emulators only, the seed grants it to every demo
// creator (demoStore grantSeller, so the Once app can sign in as one and publish with a fee) and says so,
// then runs one ranking pass (demoStore rankNow), since the hourly scheduler doesn't run on the emulators.
// A real project never gets either: the paid listing waits for real eligibility.
//
// Usage:
//   pnpm seed                 local emulators (auth 9099, firestore 8080, functions 5001), project demo-once
//   pnpm seed --dry-run       build and check every publish request, no network
//   pnpm seed --only a,b      only these recipe ids
//   pnpm seed --prod          a real project; refuses unless one is configured (see prodTarget). Eval reports only.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  contentHash, isAIStep, TestReportSchema, type CaseResult, type Json, type Recipe, type TestCase, type TestReport,
} from '../packages/spec/src/index';
import { localGoogleSub } from '../packages/store-client/src/local-identity';
import { retestableCases } from '../packages/store-client/src/retest-cases';
import { PublishRecipeRequestSchema, type PublishRecipeRequest, type ReportProvenance } from '../packages/store-client/src/types';
import { loadRecipeDir, type RecipePackage } from '../recipes/_harness/load';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RECIPES = join(ROOT, 'recipes');
const EVAL_RESULTS = join(ROOT, 'eval', 'results');

export const FAKE_LABEL = 'fake-AI test report (local)';
export const EMULATOR_PROJECT = 'demo-once';
/** publishRecipe allows 10 calls per hour per account, so 13 recipes are spread over three creators. */
export const CREATORS = ['Demo creator 1', 'Demo creator 2', 'Demo creator 3'] as const;
type Level = 'L0' | 'L1' | 'L2';

// ---- Recipes ----------------------------------------------------------------------------------------

/** Recipe folders: every directory in recipes/ that holds a recipe.json (skips _harness, node_modules). */
export function recipeDirs(root = RECIPES): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && existsSync(join(root, d.name, 'recipe.json')))
    .map((d) => join(root, d.name))
    .sort();
}

// ---- Test reports -----------------------------------------------------------------------------------

export interface ReportPick { report: TestReport; label: string; provenance: ReportProvenance }

interface EvalFile { file: string; data: { chrome?: string; cloudModel?: string; recipes?: unknown[] } }

export function readEvalFiles(dir = EVAL_RESULTS): EvalFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}.*\.json$/.test(f))
    .sort()
    .reverse() // newest first
    .map((f) => ({ file: `eval/results/${f}`, data: JSON.parse(readFileSync(join(dir, f), 'utf8')) as EvalFile['data'] }));
}

type Loose = Record<string, unknown>;
const pick = (o: Loose, keys: string[]): Loose => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

/**
 * The TestReport inside one eval results entry. The eval page writes more than a TestReport holds (kind,
 * bindings, variants, calls, skipped; configure.L1Calls/ms/issues; per case name, hard, calls, variants, error),
 * so only the TestReport fields are kept before the strict parse. Throws when a report field is missing or wrong.
 */
export function toTestReport(entry: Loose, hash: string): TestReport {
  const configure = entry.configure && typeof entry.configure === 'object' ? pick(entry.configure as Loose, ['ok', 'level', 'L2Calls']) : undefined;
  const cases = Array.isArray(entry.cases)
    ? entry.cases.map((c: unknown) => (c && typeof c === 'object' ? pick(c as Loose, ['id', 'pass', 'levels', 'failedChecks', 'ms']) : c))
    : entry.cases;
  const parsed = TestReportSchema.safeParse({
    ...pick(entry, ['id', 'version', 'n', 'levels', 'pass', 'medianMs', 'at']),
    ...(configure ? { configure } : {}),
    cases,
    contentHash: hash,
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`not a TestReport: ${issue?.path.join('.') || '(root)'}: ${issue?.message}`);
  }
  return parsed.data;
}

/** The newest eval entry for this exact id and version. An entry that carries a different contentHash is skipped. */
export function evalReport(files: EvalFile[], recipe: Recipe, hash: string): ReportPick | undefined {
  for (const { file, data } of files) {
    for (const raw of data.recipes ?? []) {
      const e = (raw ?? {}) as Loose;
      if (e.id !== recipe.id || e.version !== recipe.version) continue;
      if (e.contentHash !== undefined && e.contentHash !== hash) continue;
      let report: TestReport;
      try {
        report = toTestReport(e, hash);
      } catch (err) {
        throw new Error(`${file}: entry ${recipe.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
      const at = Date.parse(file.match(/\d{4}-\d{2}-\d{2}/)![0]);
      return {
        report: { ...report, at: report.at ?? at },
        label: `eval results ${file}${data.cloudModel ? ` (cloud model ${data.cloudModel})` : ''}`,
        provenance: { source: 'eval', ...(data.cloudModel ? { model: data.cloudModel.slice(0, 60) } : {}) },
      };
    }
  }
  return undefined;
}

export interface VitestAssertion {
  ancestorTitles: string[];
  title: string;
  status: string;
  duration?: number | null;
  failureMessages?: string[];
}
export interface VitestJson { testResults: { name: string; assertionResults: VitestAssertion[] }[] }

const median = (xs: number[]): number | undefined => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1]! + s[m]!) / 2;
};

/**
 * The level a case is counted at: the cheapest one its integration test proved.
 * - L0 when the L0 run passed on a v1 page, when the case asserts "$aiCalls": 0, or when an act recipe with
 *   no AI steps passed on v1 (the act check requires every target at L0 with no pick calls there);
 * - L1 when the device run passed (a v2 page in L0 mode falls to L1, which the suite asserts);
 * - L2 when only the cloud run passed.
 */
export function caseLevel(recipe: Recipe, tc: TestCase, passed: ReadonlySet<string>): Level {
  const anyPass = passed.size > 0;
  if (passed.has('L0') && tc.layout !== 'v2') return 'L0';
  if (anyPass && tc.expected?.$aiCalls === 0) return 'L0';
  if (anyPass && tc.kind === 'act' && tc.layout !== 'v2' && !recipe.steps.some(isAIStep)) return 'L0';
  if (passed.has('L0') || passed.has('L1')) return 'L1';
  if (passed.has('L2')) return 'L2';
  return tc.deviceAvailable === false ? 'L2' : 'L1';
}

const firstLine = (s: string | undefined): string => (s ?? 'failed').split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? 'failed';

/** A TestReport for one recipe from a vitest JSON run of recipes/ (recipeSuite names cases "case <id> <name>"). */
export function fakeReport(pkg: RecipePackage, vitest: VitestJson, hash: string, at = Date.now()): TestReport {
  const { recipe } = pkg;
  const all = vitest.testResults.flatMap((f) => f.assertionResults).filter((a) => a.ancestorTitles[0] === `recipe ${recipe.id}`);
  const levels = { L0: 0, L1: 0, L2: 0 };
  const msBy: Record<Level, number[]> = { L0: [], L1: [], L2: [] };
  const cases: CaseResult[] = pkg.cases.map((tc) => {
    const runs = all.filter((a) => a.ancestorTitles[1] === `case ${tc.id} ${tc.name}`);
    const passed = new Set(runs.filter((a) => a.status === 'passed').map((a) => a.title));
    const failed = runs.filter((a) => a.status !== 'passed');
    const pass = runs.length > 0 && failed.length === 0;
    const level = caseLevel(recipe, tc, passed);
    const timed = runs.find((a) => a.title === level) ?? runs.find((a) => a.title === 'L1') ?? runs[0];
    const ms = Math.max(0, Math.round(timed?.duration ?? 0));
    levels[level]++;
    msBy[level].push(ms);
    return {
      id: tc.id,
      pass,
      levels: {},
      failedChecks: runs.length ? failed.map((a) => `${a.title}: ${firstLine(a.failureMessages?.[0])}`) : ['no integration test ran for this case'],
      ms,
    };
  });
  const medianMs: TestReport['medianMs'] = {};
  for (const l of ['L0', 'L1', 'L2'] as const) {
    const m = median(msBy[l]);
    if (m !== undefined) medianMs[l] = m;
  }
  return {
    id: recipe.id,
    version: recipe.version,
    n: cases.length,
    levels,
    pass: cases.filter((c) => c.pass).length,
    medianMs,
    cases,
    contentHash: hash,
    at,
  };
}

/** Runs the recipe integration tests once (fake models, no network) and returns vitest's JSON report. */
export function runRecipeTests(): VitestJson {
  const dir = mkdtempSync(join(tmpdir(), 'once-seed-'));
  const out = join(dir, 'vitest.json');
  try {
    // A failing test still writes the report, so the exit code is not checked here; fakeReport counts failures.
    spawnSync(join(RECIPES, 'node_modules', '.bin', 'vitest'), ['run', '--reporter=json', `--outputFile=${out}`], {
      cwd: RECIPES,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    if (!existsSync(out)) throw new Error('the recipe tests did not write a report (is recipes/node_modules installed?)');
    return JSON.parse(readFileSync(out, 'utf8')) as VitestJson;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- Publish requests -------------------------------------------------------------------------------


export const labeledChangelog = (changelog: string, label: string): string => `${changelog.trim()} Test report: ${label}.`.slice(0, 1000);

export function publishRequest(pkg: RecipePackage, pick: ReportPick): PublishRecipeRequest {
  const listing = pkg.listing as { changelog?: string } & Record<string, Json>;
  return PublishRecipeRequestSchema.parse({
    recipe: pkg.recipe,
    listing: { ...listing, changelog: labeledChangelog(listing.changelog ?? 'First version.', pick.label) },
    testReport: pick.report,
    testCases: retestableCases(pkg.cases),   // the same rule as Studio publish
    provenance: pick.provenance,
  });
}

// ---- Targets ----------------------------------------------------------------------------------------

export interface Creator { name: string; uid?: string; idToken: string }

/** FNV-1a: a stable 32-bit hash, so a recipe id always maps to the same creator. */
const fnv1a = (s: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h;
};

/**
 * The account that publishes a recipe: the existing listing's owner when it is one of `creators`, otherwise one
 * picked by the recipe id alone. Never by position in the run, which changes with --only, new recipe folders or
 * skipped recipes, and a different owner gets ID_TAKEN from publishRecipe after a version bump.
 */
export function creatorFor(id: string, creators: Creator[], ownerUid?: string): Creator {
  return creators.find((c) => ownerUid !== undefined && c.uid === ownerUid) ?? creators[fnv1a(id) % creators.length]!;
}

/** The uid in a Firebase ID token's payload (user_id, else sub); undefined when it isn't a JWT. Not verified. */
export function uidOf(idToken: string): string | undefined {
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as { user_id?: unknown; sub?: unknown };
    const uid = payload.user_id ?? payload.sub;
    return typeof uid === 'string' ? uid : undefined;
  } catch {
    return undefined;
  }
}

interface Existing { latestVersion?: string; ownerUid?: string }

interface Target {
  label: string;
  functionsUrl: string;
  /** Reads a listing doc (for idempotent reruns): its latestVersion and owner, or undefined. */
  existing(id: string, creator: Creator): Promise<Existing | undefined>;
  /** Published listings among `ids`, with their badges. */
  badges(ids: string[], creator: Creator): Promise<Record<string, { passRate?: number; n?: number } | null>>;
  creators(): Promise<Creator[]>;
  /**
   * Local emulators only (demoStore refuses elsewhere): lets a demo creator sell although no verified runs
   * exist yet, and runs the ranking pass the emulators' missing scheduler would run. Never in production.
   */
  grantSeller?(creator: Creator): Promise<void>;
  rankNow?(creator: Creator): Promise<void>;
  appCheck?: string;
  allowFake: boolean;
}

const hostOf = (env: string | undefined, fallback: string) => `http://${env ?? fallback}`;

const reachable = async (url: string): Promise<boolean> => {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
};

interface FirestoreDoc { fields?: Record<string, FsValue> }
interface FsValue { stringValue?: string; doubleValue?: number; integerValue?: string; mapValue?: { fields?: Record<string, FsValue> } }
const num = (v: FsValue | undefined) => (v?.doubleValue ?? (v?.integerValue !== undefined ? Number(v.integerValue) : undefined));

function firestoreReads(base: string, auth: (c: Creator) => string) {
  const doc = async (id: string, c: Creator): Promise<FirestoreDoc | undefined> => {
    const res = await fetch(`${base}/documents/listings/${id}`, { headers: { Authorization: auth(c) } });
    if (res.status === 404 || res.status === 403) return undefined;
    if (!res.ok) throw new Error(`reading listings/${id}: HTTP ${res.status}`);
    return (await res.json()) as FirestoreDoc;
  };
  return {
    existing: async (id: string, c: Creator): Promise<Existing | undefined> => {
      const f = (await doc(id, c))?.fields;
      return f && { latestVersion: f.latestVersion?.stringValue, ownerUid: f.ownerUid?.stringValue };
    },
    badges: async (ids: string[], c: Creator) => {
      const out: Record<string, { passRate?: number; n?: number } | null> = {};
      for (const id of ids) {
        const f = (await doc(id, c))?.fields;
        const badge = f?.badge?.mapValue?.fields;
        out[id] = f?.status?.stringValue === 'published' && badge ? { passRate: num(badge.passRate), n: num(badge.n) } : null;
      }
      return out;
    },
  };
}

/** Local emulators. A google.com account in the auth emulator signs in with an unsigned JSON id_token. */
export async function emulatorTarget(): Promise<Target> {
  const auth = hostOf(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
  const firestore = hostOf(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
  const functions = `${hostOf(process.env.ONCE_FUNCTIONS_EMULATOR_HOST, '127.0.0.1:5001')}/${EMULATOR_PROJECT}/us-central1`;
  const down = [];
  for (const [name, url] of [['auth', auth], ['firestore', firestore], ['functions', functions]] as const) {
    if (!(await reachable(url))) down.push(`${name} (${url})`);
  }
  if (!down.length) {
    const probe = await fetch(`${functions}/publishRecipe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"data":{}}' });
    if (probe.status === 404) down.push('functions: publishRecipe is not loaded (build the functions first)');
  }
  if (down.length) {
    throw new UsageError([
      `The local emulators are not running or not ready: ${down.join(', ')}.`,
      'Start them in another terminal, then run pnpm seed again:',
      '  pnpm emulators            (builds apps/functions, then starts every emulator for demo-once)',
      'Or run the seed inside a one-off emulator session:',
      '  pnpm build:functions && firebase emulators:exec --project demo-once --only auth,firestore,functions,storage "pnpm seed"',
    ].join('\n'));
  }
  const docs = `${firestore}/v1/projects/${EMULATOR_PROJECT}/databases/(default)`;
  const reads = firestoreReads(docs, () => 'Bearer owner');
  return {
    label: `local emulators (project ${EMULATOR_PROJECT})`,
    functionsUrl: functions,
    allowFake: true,
    ...reads,
    grantSeller: async (c) => demoStoreCall(functions, c, 'grantSeller'),
    rankNow: async (c) => demoStoreCall(functions, c, 'rankNow'),
    creators: () => Promise.all(CREATORS.map(async (name, i) => {
      const email = `demo-creator-${i + 1}@example.com`;
      // Same simulated Google id as the app's local sign-in, so the person can sign in as this seeded creator.
      const idToken = JSON.stringify({ sub: localGoogleSub(email), email, email_verified: true, name });
      const res = await fetch(`${auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo-api-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postBody: `id_token=${encodeURIComponent(idToken)}&providerId=google.com`,
          requestUri: 'http://localhost',
          returnIdpCredential: true,
          returnSecureToken: true,
        }),
      });
      const json = (await res.json()) as { idToken?: string; localId?: string; error?: unknown };
      if (!json.idToken) throw new Error(`auth emulator sign-in for ${name}: ${JSON.stringify(json.error ?? json)}`);
      return { name, uid: json.localId, idToken: json.idToken };
    })),
  };
}

async function demoStoreCall(functionsUrl: string, c: Creator, action: 'grantSeller' | 'rankNow'): Promise<void> {
  const res = await callFunction({ functionsUrl }, c, 'demoStore', { action });
  if (!res.ok) throw new Error(`demoStore ${action} as ${c.name}: ${res.code}: ${res.message}`);
}

function firebasercProject(): string | undefined {
  try {
    const rc = JSON.parse(readFileSync(join(ROOT, '.firebaserc'), 'utf8')) as { projects?: { default?: string } };
    return rc.projects?.default;
  } catch {
    return undefined;
  }
}

/**
 * A real project. Refuses unless all of these are set:
 * - ONCE_PROJECT_ID (or the .firebaserc default) naming a project that isn't a demo-* emulator project;
 * - ONCE_SEED_ID_TOKENS: comma-separated Firebase ID tokens of real Google-signed-in accounts whose profile
 *   names say "Demo creator" (the seed can't create Google accounts in production);
 * - ONCE_APP_CHECK_TOKEN: an App Check token for the web app (production enforces App Check).
 * Only eval/results reports are attached: fake-AI reports never reach a real store.
 */
export function prodTarget(env: NodeJS.ProcessEnv = process.env): Target {
  const project = env.ONCE_PROJECT_ID ?? firebasercProject();
  const tokens = (env.ONCE_SEED_ID_TOKENS ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  const problems = [
    !project || project.startsWith('demo-') ? `no real project is configured (got "${project ?? ''}"); set ONCE_PROJECT_ID` : '',
    tokens.length ? '' : 'ONCE_SEED_ID_TOKENS is empty (ID tokens of the Google-signed-in demo creator accounts)',
    env.ONCE_APP_CHECK_TOKEN ? '' : 'ONCE_APP_CHECK_TOKEN is empty (production enforces App Check)',
  ].filter(Boolean);
  if (problems.length) throw new UsageError(`--prod refused:\n  ${problems.join('\n  ')}`);
  const reads = firestoreReads(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)`, (c) => `Bearer ${c.idToken}`);
  return {
    label: `real project ${project}`,
    // [VERIFY] v2 callables also answer on the cloudfunctions.net URL; otherwise use the Cloud Run URL.
    functionsUrl: `https://us-central1-${project}.cloudfunctions.net`,
    allowFake: false,
    appCheck: env.ONCE_APP_CHECK_TOKEN,
    ...reads,
    creators: async () => tokens.map((idToken, i) => ({ name: `account ${i + 1}`, uid: uidOf(idToken), idToken })),
  };
}

class UsageError extends Error {}

/** Socket-level failures that a second try fixes; HTTP errors and bad answers are never retried. */
const TRANSIENT = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED']);
export function isTransient(e: unknown): boolean {
  const code = (e as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  return e instanceof TypeError && typeof code === 'string' && TRANSIENT.has(code);
}

/**
 * Runs an idempotent seed step again when the connection drops. Seen locally: the first requests after the ~25 s
 * integration-test phase reuse keep-alive sockets the emulators have already closed, and fail with ECONNRESET.
 */
export async function retrying<T>(fn: () => Promise<T>, tries = 4, delayMs = 500): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !isTransient(e)) throw e;
      console.log(`  retry    connection dropped (${(e as { cause: { code: string } }).cause.code}), try ${i + 1} of ${tries}`);
      await new Promise((r) => setTimeout(r, delayMs * i));
    }
  }
}

type CallResult = { ok: true; result: unknown } | { ok: false; code: string; message: string; detail?: unknown };

async function callFunction(target: Pick<Target, 'functionsUrl' | 'appCheck'>, creator: Creator, name: string, data: unknown): Promise<CallResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Authorization: `Bearer ${creator.idToken}` };
  if (target.appCheck) headers['X-Firebase-AppCheck'] = target.appCheck;
  const res = await fetch(`${target.functionsUrl}/${name}`, { method: 'POST', headers, body: JSON.stringify({ data }) });
  const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: { status?: string; message?: string; details?: { code?: string; detail?: unknown } } };
  if (body.error || !res.ok) {
    return { ok: false, code: body.error?.details?.code ?? body.error?.status ?? `HTTP ${res.status}`, message: body.error?.message ?? res.statusText, detail: body.error?.details?.detail };
  }
  return { ok: true, result: body.result };
}

// ---- Main -------------------------------------------------------------------------------------------

export interface Options { prod: boolean; dryRun: boolean; only?: string[] }

export function parseArgs(argv: string[]): Options {
  const o: Options = { prod: false, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--prod') o.prod = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--only') o.only = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (a.startsWith('--only=')) o.only = a.slice(7).split(',').filter(Boolean);
    else if (a !== '--') throw new UsageError(`unknown argument ${a} (use --dry-run, --only a,b or --prod)`);
  }
  return o;
}

interface Planned { pkg: RecipePackage; pick?: ReportPick; skip?: string }

export async function plan(o: Options, dirs = recipeDirs()): Promise<Planned[]> {
  const pkgs = dirs.map((d) => loadRecipeDir(d)).filter((p) => !o.only || o.only.includes(p.recipe.id));
  const evals = readEvalFiles();
  const hashes = new Map(await Promise.all(pkgs.map(async (p) => [p.recipe.id, await contentHash(p.recipe)] as const)));
  const picks = new Map(pkgs.map((p) => [p.recipe.id, evalReport(evals, p.recipe, hashes.get(p.recipe.id)!)]));
  const needFake = pkgs.filter((p) => !picks.get(p.recipe.id));
  if (needFake.length && !o.prod) {
    console.log(`Running the recipe integration tests for ${needFake.length} recipe(s) with no eval results (fake models, local)…`);
    const vitest = runRecipeTests();
    for (const p of needFake) picks.set(p.recipe.id, { report: fakeReport(p, vitest, hashes.get(p.recipe.id)!), label: FAKE_LABEL, provenance: { source: 'fake-ai-local' } });
  }
  // Free listings first, so a paid one that a real project refuses (no eligibility yet) comes last in the log.
  const paid = (p: RecipePackage) => ((p.listing as { price?: { amount?: number } }).price?.amount ?? 0) > 0;
  pkgs.sort((a, b) => Number(paid(a)) - Number(paid(b)));
  return pkgs.map((pkg) => {
    const pick = picks.get(pkg.recipe.id);
    return pick ? { pkg, pick } : { pkg, skip: 'no eval/results entry for this id and version (--prod attaches real eval reports only)' };
  });
}

const pct = (x: number | undefined) => (x === undefined ? '?' : `${Math.round(x * 100)}%`);

async function main(argv: string[]): Promise<number> {
  const o = parseArgs(argv);
  const target = o.dryRun ? undefined : o.prod ? prodTarget() : await emulatorTarget();
  const planned = await plan(o);
  console.log(`Seeding ${planned.length} recipe(s) into ${target?.label ?? 'nothing (dry run)'}.`);

  let failed = 0;
  const requests: { p: Planned; req: PublishRecipeRequest }[] = [];
  for (const p of planned) {
    const id = p.pkg.recipe.id;
    if (!p.pick) {
      console.log(`  skip     ${id}: ${p.skip}`);
      continue;
    }
    try {
      requests.push({ p, req: publishRequest(p.pkg, p.pick) });
    } catch (e) {
      failed++;
      console.log(`  invalid  ${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!target) {
    for (const { p, req } of requests) {
      const r = req.testReport;
      console.log(`  ok       ${p.pkg.recipe.id}@${r.version}: ${r.pass}/${r.n} pass, levels ${JSON.stringify(r.levels)}, ${req.testCases?.length ?? 0} retest cases, report: ${p.pick!.label}`);
    }
    return failed ? 1 : 0;
  }

  const creators = await retrying(() => target.creators());
  if (target.grantSeller) {
    for (const c of creators) {
      await retrying(() => target.grantSeller!(c));
      console.log(`  grant    ${c.name}: may sell in test mode (local emulators only, marked demoSeller; no verified runs exist)`);
    }
  }
  for (const { p, req } of requests) {
    const id = p.pkg.recipe.id;
    // The whole step is retried, not just the publish: it re-reads the listing first, so a publish that landed
    // before its connection dropped shows up as present instead of being sent twice.
    const ok = await retrying(async () => {
      const existing = await target.existing(id, creatorFor(id, creators));
      const creator = creatorFor(id, creators, existing?.ownerUid);
      if (existing?.latestVersion === req.recipe.version) {
        console.log(`  present  ${id}@${req.recipe.version} (already published by ${creator.name})`);
        return true;
      }
      const res = await callFunction(target, creator, 'publishRecipe', req);
      if (res.ok) {
        console.log(`  publish  ${id}@${req.recipe.version} by ${creator.name}: ${req.testReport.pass}/${req.testReport.n} pass, report: ${p.pick!.label}`);
      } else {
        console.log(`  FAILED   ${id}: ${res.code}: ${res.message}${res.detail ? ` ${JSON.stringify(res.detail).slice(0, 400)}` : ''}`);
      }
      return res.ok;
    });
    if (!ok) failed++;
  }

  if (target.rankNow) {
    await retrying(() => target.rankNow!(creators[0]!));
    console.log('  rank     one ranking pass (local emulators only; the hourly scheduler does not run here)');
  }

  const ids = requests.map((r) => r.p.pkg.recipe.id);
  const badges = await retrying(() => target.badges(ids, creators[0]!));
  const withBadge = ids.filter((id) => badges[id]);
  console.log(`\n${withBadge.length}/${ids.length} listings are published with badges:`);
  for (const id of ids) {
    const b = badges[id];
    console.log(`  ${b ? `${pct(b.passRate)} of ${b.n ?? '?'}`.padEnd(12) : 'missing'.padEnd(12)} ${id}`);
  }
  if (requests.some((r) => r.p.pick?.label === FAKE_LABEL)) {
    console.log(`\nBadges marked "${FAKE_LABEL}" come from scripted fake models, not real Gemini. Replace them with a real eval (run-eval skill, eval/results) before showing numbers.`);
  }
  console.log('No reviews were created. Reviews come only from reportRun + submitReview after real runs.');
  return failed || withBadge.length < ids.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(e instanceof UsageError ? e.message : e);
      process.exit(e instanceof UsageError ? 2 : 1);
    },
  );
}
