// Studio test bench (card D10, LLD §12): runs test cases through the real runner and router as a dry run in
// test mode, grades them, and builds the TestReport (with contentHash) that publish attaches.
import {
  createRouter, verifier, type AIClient, type ConsentAnswer, type ConsentRequest, type ConsentStore, type Policy,
  type QuotaStore,
} from '@once/ai';
import { applyFix, type Builder } from '@once/builder';
import {
  applyRules, createLocatorEngine, memoryLedger, parseHtml, runRecipe, type LedgerEntry, type LocatorEngine, type RunContext,
  type RunResult, type RunState, type RunStateStore, type TabDriver,
} from '@once/runtime';
import { FakeHost } from '@once/runtime/testing/fake-host';
import {
  contentHash, err, isPlainObject, LEVELS, ok, onceError, safeRegex, type Binding, type CaseResult, type ImageRef, type Json,
  type Level, type Recipe, type Result, type StepLevel, type TestCase, type TestReport,
} from '@once/spec';

export type Layout = 'v1' | 'v2';
export type Driver = 'dom' | 'cdp';

/** Robustness toggles on the bench; they override what each case says. */
export interface BenchToggles { layout?: Layout; deviceUnavailable?: boolean }

/** Everything a test run needs from the outside. The page supplies `consent.ask` (the dialog). */
export interface BenchEnv {
  device: AIClient;
  cloud: AIClient;
  policy: () => Policy;
  quota: QuotaStore;
  consent: { store: ConsentStore; ask: (req: ConsentRequest) => Promise<ConsentAnswer> };
  /** A tab driver for act cases; null (or missing) when this build has none. */
  tabs?: (driver: Driver) => Promise<TabDriver | null>;
  /** The locator engine; by default the real one (@once/runtime) over this env's AI clients, consent and quota. */
  locate?: LocatorEngine;
  /** Per-run step executors (the real act steps, `createActSteps`); missing means the global step registry. */
  executors?: RunContext['executors'];
  /** A URL that switches the demo apps to a layout, opened before an act case's start URL. */
  layoutUrl?: (layout: Layout) => string | null;
  screens?: { put(img: ImageRef): Promise<string> };
  allowLocalhost?: boolean;
  now?: () => number;
}

export interface CaseRun { result: CaseResult; entries: LedgerEntry[]; run?: RunResult }

const RANK: Record<StepLevel, number> = { skipped: -1, code: 0, L0: 1, L1: 2, L2: 3 };
const higher = (a: StepLevel | undefined, b: StepLevel): StepLevel => (a === undefined || RANK[b] > RANK[a] ? b : a);

/** A device client that is off, for the "device unavailable" toggle. */
export function offDevice(): AIClient {
  return {
    level: 'L1',
    available: async () => false,
    generate: async () => err(onceError('DEVICE_UNAVAILABLE', 'on-device AI is turned off for this test')),
  };
}

function memoryRunState(): RunStateStore {
  const m = new Map<string, RunState>();
  return { get: async (id) => m.get(id), set: async (s) => void m.set(s.runId, s), delete: async (id) => void m.delete(id) };
}

const unavailable = (what: string) => () => Promise.reject(new Error(`${what} is not available in this build`));
const noTabs: TabDriver = new Proxy({ driver: 'dom' } as TabDriver, {
  get: (t, k) => (k in t ? t[k as keyof TabDriver] : unavailable('the tab driver')),
});
/** The env's locator engine, or the real one over the bench's clients (a fresh one per run: pending picks stay local). */
export function locatorFor(env: Pick<BenchEnv, 'locate' | 'cloud' | 'consent' | 'quota'>, device: AIClient): LocatorEngine {
  return env.locate ?? createLocatorEngine({ device, cloud: env.cloud, consent: env.consent, quota: env.quota, online: () => true });
}

const escapeHtml = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/** The case's source as a page: HTML stays HTML, plain text is wrapped. */
function sourcePage(tc: TestCase): { html: string; url: string } {
  const text = tc.source?.text ?? '';
  const html = /^\s*</.test(text) ? text : `<html><head><title>${escapeHtml(tc.name)}</title></head><body><main>${escapeHtml(text)}</main></body></html>`;
  return { html, url: tc.startUrl ?? 'https://example.org/test-page' };
}

/**
 * An isolated host: every page read or fetch returns the case's source, storage starts empty, notifications and
 * downloads are captured, and confirm is always no (the bench runs dry, so nothing should ever ask).
 */
class BenchHost extends FakeHost {
  constructor(tc: TestCase) {
    const page = sourcePage(tc);
    super({ current: page, selection: tc.source?.text ?? '', confirm: () => false });
  }
  override async fetchPage(url: string) {
    this.fetched.push(url);
    const p = await this.readPage();
    return { text: p.text, html: p.html, title: p.title, status: 200 };
  }
}

/** Records the tab ids a run opens, so the bench can check asserts, take a screenshot and close them. */
function trackTabs(tabs: TabDriver): TabDriver & { opened: number[]; last?: number } {
  const t = Object.create(tabs) as TabDriver & { opened: number[]; last?: number };
  t.opened = [];
  t.open = async (url, opts) => {
    const r = await tabs.open(url, opts);
    if (!t.opened.includes(r.tabId)) t.opened.push(r.tabId);
    t.last = r.tabId;
    return r;
  };
  return t;
}

// ---- Grading ---------------------------------------------------------------

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Numbers equal within 0.005, strings case- and space-insensitive, numeric strings as numbers, else deep equal. */
export function sameValue(actual: unknown, expected: unknown): boolean {
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  if (typeof expected === 'number' || typeof actual === 'number') {
    const a = num(actual);
    const e = num(expected);
    return a !== null && e !== null && Math.abs(a - e) <= 0.005;
  }
  if (typeof expected === 'string' && typeof actual === 'string') return norm(actual) === norm(expected);
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => sameValue(actual[i], e));
  if (isPlainObject(expected)) {
    return isPlainObject(actual) && Object.keys(expected).length === Object.keys(actual).length
      && Object.entries(expected).every(([k, v]) => sameValue(actual[k], v));
  }
  return (actual ?? null) === expected;
}

/** `expected` keys are "<step id>.<field path>" (or a bare step id); `{ anyOf }` accepts any listed value. */
export function gradeExpected(expected: TestCase['expected'], outputs: Record<string, Json>): string[] {
  const failures: string[] = [];
  for (const [key, want] of Object.entries(expected ?? {})) {
    let v: unknown = outputs;
    for (const seg of key.split('.')) v = Array.isArray(v) ? v[Number(seg)] : isPlainObject(v) ? v[seg] : undefined;
    const options = isPlainObject(want) && Array.isArray(want.anyOf) && Object.keys(want).length === 1 ? want.anyOf : [want];
    if (!options.some((o) => sameValue(v, o))) failures.push(`${key}: expected ${JSON.stringify(want)}, got ${JSON.stringify(v ?? null)}`);
  }
  return failures;
}

/**
 * A case's urlMatches is a regex, the same as act.assert and the recipe harness ("/checkout$"). A pattern that
 * isn't a safe regex falls back to `*` wildcards, then to a plain substring.
 */
export function urlMatches(url: string, pattern: string): boolean {
  const re = safeRegex(pattern);
  if (re.ok) return re.value.test(url);
  if (!pattern.includes('*')) return url.includes(pattern);
  const glob = pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(glob).test(url);
}

/** Checks a case's asserts on the tab the run ended on. Targets are found with the case's bindings (L0 only). */
export async function checkAsserts(
  tc: TestCase, recipe: Recipe, bindings: Record<string, Binding>, tabs: TabDriver, tabId: number,
): Promise<string[]> {
  const failures: string[] = [];
  for (const [i, a] of (tc.asserts ?? []).entries()) {
    const label = `assert ${i + 1}`;
    try {
      if (a.urlMatches !== undefined) {
        const url = await tabs.url(tabId);
        if (!urlMatches(url, a.urlMatches)) failures.push(`${label}: URL ${url} does not match ${a.urlMatches}`);
      }
      if (a.textContains !== undefined && a.target === undefined) {
        const text = String(await tabs.readText(tabId, { css: 'body' }, 'text') ?? '');
        if (!norm(text).includes(norm(a.textContains))) failures.push(`${label}: page text does not contain "${a.textContains}"`);
      }
      if (a.target !== undefined) {
        const t = recipe.targets?.[a.target];
        const entry = t ? bindings[t.binding]?.locators?.[a.target] : undefined;
        if (!entry) { failures.push(`${label}: target "${a.target}" has no locator to check`); continue; }
        const found = await tabs.query(tabId, entry.locator);
        if (a.exists !== undefined && (found.length > 0) !== a.exists) {
          failures.push(`${label}: "${a.target}" ${a.exists ? 'was not found' : 'is still there'}`);
        }
        const h = found[0];
        if (a.valueEquals !== undefined || a.textContains !== undefined) {
          if (!h) { failures.push(`${label}: "${a.target}" was not found`); continue; }
          if (a.valueEquals !== undefined) {
            const v = String(await tabs.readText(tabId, h, 'value') ?? '');
            if (norm(v) !== norm(a.valueEquals)) failures.push(`${label}: "${a.target}" is "${v}", expected "${a.valueEquals}"`);
          }
          if (a.textContains !== undefined) {
            const v = String(await tabs.readText(tabId, h, 'text') ?? '');
            if (!norm(v).includes(norm(a.textContains))) failures.push(`${label}: "${a.target}" does not contain "${a.textContains}"`);
          }
        }
      }
    } catch (e) {
      failures.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return failures;
}

/** Highest level per top-level step from the ledger; a step only ever skipped is "skipped". */
export function levelsFrom(entries: LedgerEntry[]): Record<string, StepLevel> {
  const out: Record<string, StepLevel> = {};
  for (const e of entries) out[e.stepId] = higher(out[e.stepId], e.level);
  return out;
}

/** A case's level: the highest model level it needed (code-only counts as L0, "no model"). */
export function caseLevel(levels: Record<string, StepLevel>): Level {
  let best: Level = 'L0';
  for (const l of Object.values(levels)) if ((l === 'L1' || l === 'L2') && RANK[l] > RANK[best]) best = l;
  return best;
}

// ---- Running ---------------------------------------------------------------

export interface RunCaseOpts {
  toggles?: BenchToggles;
  driver?: Driver;
  signal?: AbortSignal;
  runId?: string;
}

/** Runs one case: always mode 'test' and dry run, with a fresh copy of the bindings. */
export async function runCase(
  recipe: Recipe, tc: TestCase, bindings: Record<string, Binding>, env: BenchEnv, opts: RunCaseOpts = {},
): Promise<CaseRun> {
  const now = env.now ?? Date.now;
  const t0 = now();
  const toggles = opts.toggles ?? {};
  const deviceOff = toggles.deviceUnavailable === true || tc.deviceAvailable === false;
  const caseBindings = structuredClone(bindings);
  const ledger = memoryLedger();
  const device = deviceOff ? offDevice() : env.device;
  const router = createRouter({
    device,
    cloud: env.cloud,
    verifier,
    policy: env.policy,
    consent: env.consent,
    online: () => true,
    quota: env.quota,
    queue: async () => {},
    rules: { apply: applyRules, parseDoc: parseHtml },
  });
  const failed = (message: string): CaseRun => ({
    result: { id: tc.id, pass: false, levels: {}, failedChecks: [message], ms: now() - t0 }, entries: [],
  });

  let tabs: (TabDriver & { opened: number[]; last?: number }) | undefined;
  let tabId: number | undefined;
  if (recipe.kind === 'act' || tc.kind === 'act') {
    const driver = await env.tabs?.(opts.driver ?? 'dom');
    if (!driver) return failed('act cases need the tab driver, which is not available in this build');
    tabs = trackTabs(driver);
    try {
      const layout = toggles.layout ?? tc.layout;
      const switchUrl = layout ? env.layoutUrl?.(layout) : null;
      if (switchUrl) tabId = (await tabs.open(switchUrl, { background: false })).tabId;
      if (tc.startUrl) {
        if (tabId === undefined) tabId = (await tabs.open(tc.startUrl, { background: false })).tabId;
        else await tabs.navigate(tabId, tc.startUrl);
      }
    } catch (e) {
      return failed(`could not open the start page: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const ac = new AbortController();
  opts.signal?.addEventListener('abort', () => ac.abort(), { once: true });
  const ctx: RunContext = {
    runId: opts.runId ?? `test_${tc.id}_${t0}`, mode: 'test', dryRun: true, recipe, inputs: tc.inputs ?? {},
    bindings: caseBindings, ai: router, locate: locatorFor(env, device), host: new BenchHost(tc), tabs: tabs ?? noTabs,
    ledger, state: memoryRunState(), policy: env.policy, now, signal: ac.signal, allowLocalhost: env.allowLocalhost === true,
    ...(env.executors ? { executors: env.executors } : {}),
  };
  let run: RunResult;
  try {
    run = await runRecipe(ctx, tabId === undefined ? undefined : { stepIndex: 0, outputs: {}, tabId });
  } catch (e) {
    return failed(`the run crashed: ${e instanceof Error ? e.message : String(e)}`);
  }

  // Verifier failures on a step that still ended ok (Nano failed, then the cloud passed) are listed but don't
  // fail the case; only the run's status, the expected values and the asserts do.
  const stepChecks = ledger.entries.flatMap((e) => (e.failedChecks ?? []).map((c) => `${e.stepId}: ${c}`));
  const endTab = tabs?.last ?? tabId;
  const failures = run.status !== 'ok'
    ? [`run ${run.status}: ${run.error?.message ?? 'unknown error'}`]
    : [...gradeExpected(tc.expected, run.outputs), ...(tabs && endTab !== undefined ? await checkAsserts(tc, recipe, caseBindings, tabs, endTab) : [])];
  const pass = failures.length === 0;
  const failedChecks = [...stepChecks, ...failures];
  let screenshotId: string | undefined;
  if (!pass && tabs && endTab !== undefined && env.screens) {
    const img = await tabs.screenshot(endTab).catch(() => null);
    if (img) screenshotId = await env.screens.put(img).catch(() => undefined);
  }
  for (const id of tabs?.opened ?? []) await tabs?.close(id).catch(() => undefined);

  const result: CaseResult = {
    id: tc.id, pass, levels: levelsFrom(ledger.entries), failedChecks, ms: now() - t0, outputs: run.outputs,
    // The error's detail is free-form (validator issues, SDK errors), so the report keeps code, message and step.
    ...(run.error ? { error: { code: run.error.code, message: run.error.message, ...(run.error.stepId ? { stepId: run.error.stepId } : {}) } } : {}),
    ...(screenshotId ? { screenshotId } : {}),
  };
  return { result, entries: ledger.entries, run };
}

/** Runs cases one after another (models and tabs are shared), reporting each as it finishes. */
export async function runCases(
  recipe: Recipe, cases: TestCase[], bindings: Record<string, Binding>, env: BenchEnv,
  opts: RunCaseOpts & { onCase?: (r: CaseRun) => void } = {},
): Promise<CaseRun[]> {
  const out: CaseRun[] = [];
  for (const tc of cases) {
    if (opts.signal?.aborted) break;
    const r = await runCase(recipe, tc, bindings, env, opts);
    out.push(r);
    opts.onCase?.(r);
  }
  return out;
}

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export interface ConfigureSummary { ok: number; level: Level; L2Calls: number }

/** The bench's TestReport (same shape as an eval results entry) with the recipe's contentHash. */
export async function buildReport(
  recipe: Recipe, results: CaseResult[], extra: { configure?: ConfigureSummary; now?: number } = {},
): Promise<TestReport> {
  const levels = { L0: 0, L1: 0, L2: 0 };
  const ms: Record<Level, number[]> = { L0: [], L1: [], L2: [] };
  for (const r of results) {
    const l = caseLevel(r.levels);
    levels[l]++;
    ms[l].push(r.ms);
  }
  const medianMs: TestReport['medianMs'] = {};
  for (const l of LEVELS) {
    const m = median(ms[l]);
    if (m !== undefined) medianMs[l] = Math.round(m);
  }
  return {
    id: recipe.id, version: recipe.version, n: results.length, levels, pass: results.filter((r) => r.pass).length, medianMs,
    ...(extra.configure ? { configure: extra.configure } : {}),
    cases: results, contentHash: await contentHash(recipe), at: extra.now ?? Date.now(),
  };
}

export const passRate = (r: Pick<TestReport, 'n' | 'pass'>): number => (r.n > 0 ? r.pass / r.n : 0);

// ---- Fix this (card D12) ---------------------------------------------------

export interface FixProposal { explanation: string; before: Recipe; after: Recipe }

/** Asks the builder for a patch and applies it to a copy; nothing is saved until the creator accepts. */
export async function proposeFix(
  builder: Pick<Builder, 'fix'>, recipe: Recipe, tc: TestCase, result: CaseResult, opts: { allowLocalhost?: boolean } = {},
): Promise<Result<FixProposal, string>> {
  const r = await builder.fix(recipe, { case: tc, result });
  if (!r.ok) {
    const e = r.error as { message?: string; issues?: { path: string; message: string }[] };
    return err(e.message ?? (e.issues?.length ? `The suggested fix was not valid: ${e.issues.map((i) => `${i.path} ${i.message}`).join('; ')}` : 'No fix was found.'));
  }
  const applied = applyFix(recipe, r.value, { allowLocalhost: opts.allowLocalhost === true });
  if (!applied.ok) return err(`The suggested fix was not valid: ${applied.error.map((i) => `${i.path} ${i.message}`).join('; ')}`);
  return ok({ explanation: r.value.explanation, before: recipe, after: applied.value });
}
