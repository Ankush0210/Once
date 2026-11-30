// The eval runner (LLD §12, TESTING §12): every test case of every selected recipe through the real runtime,
// router, verifier, rule engine and locator engine, with the real models. Per case:
//   data: the full ladder (binding → device → cloud), then the binding alone (L0), ONLY_ON_DEVICE (L1) and
//         ONLY_IN_CLOUD (L2). A data run's host is in memory: pages come from the case, and notifications,
//         clipboard, downloads and inbox items are only counted.
//   act:  a dry run on the demo apps with layouts v1 and v2, with the device available and not.
// Grading follows the recipe test harness (recipes/_harness/expect.ts): "<step>.<path>" outputs, the "$…" host
// counts and "$status" (default "ok"); act asserts resolve targets through the run's locator engine.
import {
  createQuotaStore, createRouter, NUMBER_TOLERANCE, verifier,
  type AIClient, type ConsentAnswer, type ConsentRequest, type ConsentStore, type Policy, type QuotaLimits, type QuotaStore,
} from '@once/ai';
import type { ConfigureReport } from '@once/configure';
import {
  applyRules, createActSteps, createLocatorEngine, htmlText, htmlTitle, memoryLedger, parseHtml, runRecipe,
  type FetchedPage, type PageContent, type Router, type RunContext, type RunResult, type RunState, type RunStateStore,
  type TabDriver, type TabInfo,
} from '@once/runtime';
import { FakeHost } from '@once/runtime/testing/fake-host';
import {
  err, isAIStep, isPlainObject, onceError, type ActAssert, type Binding, type ImageRef, type Json, type Level, type OnceError,
  type Recipe, type TestCase,
} from '@once/spec';
import { buildReport, levelsFrom, type Layout } from '../../state/studio-test-runner';
import type { EvalPackage } from './bundle';
import {
  ACT_VARIANTS, addCalls, summarizeVariants, type BindingSource, type Calls, type ConfigureResult, type EvalCase,
  type EvalFile, type EvalRecipe, type VariantKey, type VariantResult,
} from './results';

export interface EvalEnv {
  device: AIClient;
  cloud: AIClient;
  policy: () => Policy;
  consent: { store: ConsentStore; ask: (req: ConsentRequest) => Promise<ConsentAnswer> };
  quota: QuotaStore;
  /** A tab driver for act cases; act cases fail with a clear reason without one. */
  tabs?: (driver: 'dom' | 'cdp') => Promise<TabDriver | null>;
  /** The demo control URL that switches the demo apps (and demo pages) to a layout. */
  layoutUrl?: (layout: Layout) => string | null;
  /** Real configure (LLD §8) on the live demo pages; without it the committed test rules are used. */
  configure?: (recipe: Recipe, inputs: Record<string, Json>) => Promise<ConfigureReport>;
  /** Per-run step executors; default: the real act executors. */
  executors?: RunContext['executors'];
  allowLocalhost: boolean;
  /** Where fetch-based demo pages live (a case without a URL input runs there). */
  demoOrigin?: string;
  now?: () => number;
  /** Pause between runs, to stay under the free tier's rate limits. */
  gapMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface EvalProgress {
  done: number;
  total: number;
  recipeId: string;
  caseId?: string;
  variant?: VariantKey | 'case' | 'configure';
  pass?: boolean;
  ms?: number;
  calls: Calls;
}

export interface EvalOpts {
  signal?: AbortSignal;
  onProgress?: (p: EvalProgress) => void;
}

export interface EvalMeta { date: string; chrome: string; sdk: string; cloudModel: string; machine: string }

// ---- Eval session: consent and quota ---------------------------------------------------------------

/** Consent 'always' for every recipe and purpose, for this eval session only: nothing is saved. */
export function evalConsentStore(): ConsentStore {
  return { get: async () => 'always', set: async () => undefined };
}

/**
 * The eval session's own quota (in memory, not the user's). The cloud cap stops a looping bug: 600 run calls,
 * 40 setup and heal calls per recipe. A capped call fails its case, and the file shows it.
 */
export const EVAL_LIMITS: QuotaLimits = {
  userDailyCloud: 600, setupPerInstall: 40, healPerInstallWeek: 40, creatorDailyBuild: 0, trustedCreatorDailyBuild: 0,
};
export const evalQuota = (limits: QuotaLimits = EVAL_LIMITS, now?: () => number): QuotaStore =>
  createQuotaStore({ limits: () => limits, ...(now ? { now } : {}) });

// ---- Pages and hosts -------------------------------------------------------------------------------

const DEMO_ORIGIN = 'http://localhost:5174';
/** Reserved input keys of the recipe tests (recipes/_harness/run-case.ts). */
const BASELINE_FILE = '$baselineFile';
const BASELINE_TEXT = '$baselineText';
const TABS = '$tabs';
const PAGES = '$pages';

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Plain text as a minimal page, one paragraph per line (as the recipe tests do). */
export function textToHtml(text: string, title = ''): string {
  const body = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => `<p>${escapeHtml(l)}</p>`).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body>\n${body}\n</body></html>`;
}

function casePage(pkg: EvalPackage, tc: TestCase): string {
  if (tc.source?.htmlFile) return pkg.text(tc.source.htmlFile);
  return textToHtml(tc.source?.text ?? '');
}

/** The URL a case runs on: startUrl, the first url input, the page_visit pattern, or the demo pages. */
function caseUrl(recipe: Recipe, tc: TestCase, inputs: Record<string, Json>, origin: string): string {
  if (tc.startUrl) return tc.startUrl;
  const urlInput = recipe.inputs.find((i) => i.kind === 'url' && typeof inputs[i.key] === 'string');
  if (urlInput) return inputs[urlInput.key] as string;
  if (recipe.trigger.type === 'page_visit') return recipe.trigger.urlPatterns[0]!.replace(/\*/g, '');
  return `${origin}/demo-pages/`;
}

const plainInputs = (tc: TestCase): Record<string, Json> =>
  Object.fromEntries(Object.entries(tc.inputs ?? {}).filter(([k]) => !k.startsWith('$')));

/**
 * The run's host, in memory. Data cases see the case's page for every fetch and page read. Act cases read the
 * real tab the run is on (`live`). Confirm answers yes for data runs (nothing leaves memory) and no for act runs
 * (they are dry runs, so nothing should ask).
 */
class EvalHost extends FakeHost {
  constructor(page: { html: string; url: string }, selection: string, capture: ImageRef | null, confirm: boolean,
    private live?: () => { tabs: TabDriver; tabId: number | undefined }) {
    super({ current: page, selection, capture, confirm: () => confirm });
  }
  override async fetchPage(url: string): Promise<FetchedPage> {
    this.fetched.push(url);
    const html = this.current.html;
    return { text: htmlText(html), html, title: htmlTitle(html), status: 200 };
  }
  override async readPage(selector?: string): Promise<PageContent> {
    const l = this.live?.();
    if (l && l.tabId !== undefined) this.current = { html: await l.tabs.html(l.tabId), url: await l.tabs.url(l.tabId) };
    return super.readPage(selector);
  }
}

function memoryRunState(): RunStateStore {
  const m = new Map<string, RunState>();
  return { get: async (id) => m.get(id), set: async (s) => void m.set(s.runId, s), delete: async (id) => void m.delete(id) };
}

const unavailable = (what: string) => () => Promise.reject(new Error(`${what} is not available for this case`));
const noTabs: TabDriver = new Proxy({ driver: 'dom' } as TabDriver, {
  get: (t, k) => (k in t ? t[k as keyof TabDriver] : unavailable('the tab driver')),
});

/** A model that is switched off for this variant. */
export function offClient(level: 'L1' | 'L2', why: string): AIClient {
  return {
    level,
    available: async () => false,
    generate: async () => err(onceError(level === 'L1' ? 'DEVICE_UNAVAILABLE' : 'CLOUD_UNAVAILABLE', why)),
  };
}

/** Records the tabs a run opens, so asserts read the last one and every one is closed afterwards. */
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

// ---- Grading ---------------------------------------------------------------------------------------

/** The value at a dotted path in the run's outputs; null when any part is missing. */
export function outputAt(outputs: Record<string, Json>, key: string): Json {
  let cur: Json | undefined = outputs;
  for (const seg of key.split('.')) {
    if (Array.isArray(cur) && /^\d+$/.test(seg)) cur = cur[Number(seg)];
    else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) cur = cur[seg];
    else return null;
  }
  return cur ?? null;
}

/** Numbers within the verifier's tolerance; arrays and objects deep; everything else strictly. */
export function same(a: Json, b: Json): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= NUMBER_TOLERANCE;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]!));
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k]!, b[k]!));
  }
  return a === b;
}

function meta(key: string, result: RunResult, host: FakeHost): Json | undefined {
  switch (key) {
    case '$status': return result.status;
    case '$notifications': return host.notifications.length;
    case '$inbox': return host.inboxItems.length;
    case '$downloads': return host.downloads.length;
    case '$copied': return host.clipboard.length;
    case '$shown': return host.shown.length;
    case '$aiCalls': return result.calls.L1 + result.calls.L2;
    default: return undefined;
  }
}

const anyOf = (v: Json): Json[] => (isPlainObject(v) && Array.isArray(v.anyOf) && Object.keys(v).length === 1 ? v.anyOf : [v]);

/** Every expected value the run did not produce (empty when it passes). `$status` defaults to "ok". */
export function gradeRun(expected: TestCase['expected'], result: RunResult, host: FakeHost): string[] {
  const all: Record<string, Json> = { $status: 'ok', ...(expected as Record<string, Json> | undefined) };
  const out: string[] = [];
  for (const [key, want] of Object.entries(all)) {
    const got = key.startsWith('$') ? meta(key, result, host) : outputAt(result.outputs, key);
    if (got === undefined) { out.push(`${key}: unknown expected key`); continue; }
    if (!anyOf(want).some((w) => same(got, w))) out.push(`${key}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
  if (out.length && result.error) out.push(`(run error: ${result.error.code} ${result.error.message})`);
  return out;
}

const toText = (v: Json): string => (typeof v === 'string' ? v : v === null ? '' : JSON.stringify(v));

function urlMatches(url: string, pattern: string): boolean {
  try {
    return new RegExp(pattern).test(url);
  } catch {
    return url.includes(pattern);
  }
}

/** Checks act asserts on the tab the run ended on; target asserts go through the run's locator engine. */
export async function checkAsserts(asserts: ActAssert[] | undefined, ctx: RunContext, tabId: number): Promise<string[]> {
  const out: string[] = [];
  for (const [i, a] of (asserts ?? []).entries()) {
    const label = `assert ${i + 1}`;
    try {
      if (a.target !== undefined) {
        const r = await ctx.locate.resolve(a.target, ctx, tabId);
        if (a.exists === false) { if (r.ok) out.push(`${label}: "${a.target}" is still there`); continue; }
        if (!r.ok) { out.push(`${label}: "${a.target}" was not found (${r.error.message})`); continue; }
        const h = r.value.handles[0]!;
        if (a.valueEquals !== undefined) {
          const v = toText(await ctx.tabs.readText(tabId, h, 'value'));
          if (v !== a.valueEquals) out.push(`${label}: "${a.target}" is "${v}", expected "${a.valueEquals}"`);
        }
        if (a.textContains !== undefined) {
          const v = toText(await ctx.tabs.readText(tabId, h, 'text'));
          if (!v.toLowerCase().includes(a.textContains.toLowerCase())) out.push(`${label}: "${a.target}" does not contain "${a.textContains}"`);
        }
        continue;
      }
      if (a.textContains !== undefined) {
        const text = htmlText(await ctx.tabs.html(tabId)).toLowerCase();
        if (!text.includes(a.textContains.toLowerCase())) out.push(`${label}: the page does not contain "${a.textContains}"`);
      }
      if (a.urlMatches !== undefined) {
        const url = await ctx.tabs.url(tabId);
        if (!urlMatches(url, a.urlMatches)) out.push(`${label}: URL ${url} does not match ${a.urlMatches}`);
      }
    } catch (e) {
      out.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}

// ---- Variants --------------------------------------------------------------------------------------

const hasAI = (r: Recipe) => r.steps.some(isAIStep);
const compiledBindings = (r: Recipe): string[] =>
  r.steps.flatMap((s) => (isAIStep(s) && s.compile ? [s.compile.binding] : []));

/** The variants a case runs besides the case itself (see results.ts). Mirrors the recipe tests' modes. */
export function variantKeys(pkg: EvalPackage, tc: TestCase): VariantKey[] {
  const r = pkg.recipe;
  if (r.kind === 'act' || tc.kind === 'act') return [...ACT_VARIANTS];
  const keys: VariantKey[] = [];
  const device = tc.deviceAvailable !== false;
  if (compiledBindings(r).some((b) => pkg.rules[b]) && tc.source?.htmlFile && device) keys.push('L0');
  if (hasAI(r) && device) keys.push('L1');
  if (hasAI(r) && r.permissions.includes('cloud.ai')) keys.push('L2');
  return keys;
}

const isAct = (pkg: EvalPackage, tc: TestCase) => pkg.recipe.kind === 'act' || tc.kind === 'act';

/**
 * Why a case can't run live, or null. Act cases with `$pages` replace demo pages with snapshots (a sold-out
 * product, a statement, a sign-in page) that the live demo apps don't serve; the fake-tab recipe tests cover them.
 */
export function liveSkipReason(pkg: EvalPackage, tc: TestCase): string | null {
  if (isAct(pkg, tc) && isPlainObject(tc.inputs?.[PAGES])) return 'needs page snapshots ($pages) that the live demo apps do not serve';
  return null;
}

/** Runs the eval does for a package: configure (when it has bindings), each data case's ladder, every variant. */
export function plannedRuns(pkg: EvalPackage, withConfigure: boolean): number {
  const configure = withConfigure && pkg.recipe.setup?.bindings?.length ? 1 : 0;
  return configure + pkg.cases.reduce((n, tc) => (liveSkipReason(pkg, tc) ? n : n + variantKeys(pkg, tc).length + (isAct(pkg, tc) ? 0 : 1)), 0);
}

interface Spec { device: boolean; cloud: boolean; bindings: boolean; layout?: Layout }

function specFor(key: VariantKey | 'case', tc: TestCase): Spec {
  switch (key) {
    case 'case': return { device: tc.deviceAvailable !== false, cloud: true, bindings: true };
    case 'L0': return { device: false, cloud: false, bindings: true };
    case 'L1': return { device: true, cloud: false, bindings: false };
    case 'L2': return { device: false, cloud: true, bindings: false };
    case 'v1': return { device: true, cloud: true, bindings: true, layout: 'v1' };
    case 'v2': return { device: true, cloud: true, bindings: true, layout: 'v2' };
    case 'v1-nodevice': return { device: false, cloud: true, bindings: true, layout: 'v1' };
    case 'v2-nodevice': return { device: false, cloud: true, bindings: true, layout: 'v2' };
  }
}

/** The act variant that matches the case as written. */
export const ownActVariant = (tc: TestCase): VariantKey =>
  (`${tc.layout ?? 'v1'}${tc.deviceAvailable === false ? '-nodevice' : ''}` as VariantKey);

/** A binding from the committed test rules, as configure would have saved it. */
function ruleBinding(pkg: EvalPackage, bindingId: string, url: string): Binding {
  return {
    recipeId: pkg.recipe.id, recipeVersion: pkg.recipe.version, bindingId, url, rules: pkg.rules[bindingId]!,
    createdAt: 0, createdBy: 'L1', tested: { at: 0, pageHash: 'test-rules' }, status: 'ok', staleCount: 0,
  };
}

/** Configured bindings first, then the committed test rules for fields bindings, else nothing. */
export function bindingSources(pkg: EvalPackage, configured: Record<string, Binding>): Record<string, BindingSource> {
  const out: Record<string, BindingSource> = {};
  for (const def of pkg.recipe.setup?.bindings ?? []) {
    out[def.id] = configured[def.id] ? 'configure' : def.kind === 'fields' && pkg.rules[def.id] ? 'test-rules' : 'none';
  }
  return out;
}

function caseBindings(pkg: EvalPackage, configured: Record<string, Binding>, url: string): Record<string, Binding> {
  const out: Record<string, Binding> = {};
  for (const [id, src] of Object.entries(bindingSources(pkg, configured))) {
    if (src === 'configure') out[id] = structuredClone(configured[id]!);
    else if (src === 'test-rules') out[id] = ruleBinding(pkg, id, url);
  }
  return out;
}

/** The run mode the extension would use: manual runs are foreground, scheduled and page-visit runs background. */
const runModeOf = (r: Recipe): RunContext['mode'] => (r.trigger.type === 'manual' ? 'foreground' : 'background');

const errInfo = (e: OnceError): VariantResult['error'] => ({ code: e.code, message: e.message, ...(e.stepId ? { stepId: e.stepId } : {}) });

/** Runs one case once in one variant. Never throws: a crash is a failed result. */
export async function runVariant(
  pkg: EvalPackage, tc: TestCase, key: VariantKey | 'case', configured: Record<string, Binding>, env: EvalEnv, signal?: AbortSignal,
): Promise<VariantResult> {
  const now = env.now ?? Date.now;
  const t0 = now();
  const { recipe } = pkg;
  const act = isAct(pkg, tc);
  const spec = specFor(key, tc);
  const failed = (message: string): VariantResult => ({ pass: false, levels: {}, failedChecks: [message], ms: now() - t0, calls: { L1: 0, L2: 0 } });

  const inputs = plainInputs(tc);
  const url = caseUrl(recipe, tc, inputs, env.demoOrigin ?? DEMO_ORIGIN);
  let html: string;
  let image: ImageRef | null;
  try {
    html = act ? '<html><body></body></html>' : casePage(pkg, tc);
    image = tc.source?.imageFile ? pkg.image(tc.source.imageFile) : null;
  } catch (e) {
    return failed(`could not load the case source: ${e instanceof Error ? e.message : String(e)}`);
  }
  const device = spec.device ? env.device : offClient('L1', 'the device is off for this eval variant');
  const cloud = spec.cloud ? env.cloud : offClient('L2', 'the cloud is off for this eval variant');

  let tabs: (TabDriver & { opened: number[]; last?: number }) | undefined;
  let driver: TabDriver | null | undefined;
  let tabId: number | undefined;
  if (act) {
    driver = await env.tabs?.('dom').catch(() => null);
    if (!driver) return failed('act cases need the tab driver, which is not available here');
    tabs = trackTabs(driver);
    try {
      const switchUrl = spec.layout ? env.layoutUrl?.(spec.layout) : null;
      if (switchUrl) tabId = (await tabs.open(switchUrl, { background: false })).tabId;
      if (tc.startUrl) {
        if (tabId === undefined) tabId = (await tabs.open(tc.startUrl, { background: false })).tabId;
        else await tabs.navigate(tabId, tc.startUrl);
      }
    } catch (e) {
      await closeAll(tabs, driver);
      return failed(`could not open the start page: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const live = tabs ? () => ({ tabs: tabs!, tabId: tabs!.last ?? tabId }) : undefined;
  const host = new EvalHost({ html, url }, tc.source?.text ?? htmlText(html), image, !act, live);
  if (Array.isArray(tc.inputs?.[TABS])) host.tabs = tc.inputs[TABS] as unknown as TabInfo[];
  const ledger = memoryLedger();
  const router = createRouter({
    device, cloud, verifier, policy: env.policy, consent: env.consent, online: () => true, quota: env.quota,
    queue: async () => undefined, rules: { apply: applyRules, parseDoc: parseHtml },
  });
  const ac = new AbortController();
  signal?.addEventListener('abort', () => ac.abort(), { once: true });
  const ctx: RunContext = {
    runId: `eval_${recipe.id}_${tc.id}_${key}_${t0}`, mode: runModeOf(recipe),
    // Act cases always run dry on the real demo apps; data cases run in full against the in-memory host.
    dryRun: act, recipe, inputs, bindings: spec.bindings ? caseBindings(pkg, configured, url) : {},
    ai: router, host, tabs: tabs ?? noTabs, ledger, state: memoryRunState(), policy: env.policy, now, signal: ac.signal,
    allowLocalhost: env.allowLocalhost,
    locate: createLocatorEngine({ device, cloud, consent: env.consent, quota: env.quota, online: () => true }),
    executors: env.executors ?? createActSteps(),
    ...(recipe.trigger.type === 'page_visit' ? { triggerUrl: url } : {}),
  };

  let result: RunResult;
  try {
    await baselineRun(pkg, tc, ctx, host);
    result = await runRecipe(ctx, tabId === undefined ? undefined : { stepIndex: 0, outputs: {}, tabId });
  } catch (e) {
    if (tabs) await closeAll(tabs, driver);
    return failed(`the run crashed: ${e instanceof Error ? e.message : String(e)}`);
  }

  const failures = gradeRun(tc.expected, result, host);
  if (tabs) {
    // A commit in an act case must only ever be recorded ("would …"), never done.
    for (const e of ledger.entries) {
      if (e.risk === 'commit' && e.dryRun !== true && e.level !== 'skipped') failures.push(`${e.stepId}: a commit ran without dry run`);
    }
    const endTab = tabs.last ?? tabId;
    if (endTab !== undefined && tc.asserts?.length) failures.push(...await checkAsserts(tc.asserts, ctx, endTab));
    else if (tc.asserts?.length) failures.push('the run opened no tab to check the asserts on');
    await closeAll(tabs, driver);
  }
  const stepChecks = ledger.entries.flatMap((e) => (e.failedChecks ?? []).map((c) => `${e.stepId}: ${c}`));
  return {
    pass: failures.length === 0,
    levels: levelsFrom(ledger.entries),
    // Verifier failures on a step that still ended ok (Nano failed, the cloud passed) are listed, not counted.
    failedChecks: [...stepChecks, ...failures],
    ms: result.ms,
    calls: { ...result.calls },
    ...(result.error ? { error: errInfo(result.error) } : {}),
    ...(result.staleBindings.length ? { stale: [...result.staleBindings] } : {}),
  };
}

/**
 * A previous run saw the baseline page: run once on it so code.diff stores its snapshot. It stops at the first
 * AI step (no model is involved) and only the stored data is kept.
 */
async function baselineRun(pkg: EvalPackage, tc: TestCase, ctx: RunContext, host: EvalHost): Promise<void> {
  const file = tc.inputs?.[BASELINE_FILE];
  const text = tc.inputs?.[BASELINE_TEXT];
  const html = typeof file === 'string' ? pkg.text(file) : typeof text === 'string' ? textToHtml(text) : null;
  if (html === null) return;
  const prior = new EvalHost({ html, url: host.current.url ?? '' }, '', host.capture, true);
  const stop: Router = { runStep: async () => err(onceError('STEP_FAILED', 'baseline run: no models')) };
  await runRecipe({ ...ctx, runId: `${ctx.runId}_baseline`, bindings: {}, ai: stop, host: prior, ledger: memoryLedger() });
  for (const [k, v] of prior.data) host.data.set(k, v);
}

async function closeAll(tabs: TabDriver & { opened: number[] }, driver: TabDriver | null | undefined): Promise<void> {
  for (const id of tabs.opened) await tabs.close(id).catch(() => undefined);
  await (driver as { release?: () => Promise<void> } | null | undefined)?.release?.().catch(() => undefined);
}

// ---- Configure ---------------------------------------------------------------------------------------

/** Install inputs for configure: the inputs' defaults, then the first case's inputs. */
export function configureInputs(pkg: EvalPackage): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const i of pkg.recipe.inputs) if (i.default !== undefined) out[i.key] = i.default;
  return { ...out, ...(pkg.cases[0] ? plainInputs(pkg.cases[0]) : {}) };
}

/** Opens the demo control page for a layout and closes it again. */
async function switchLayout(env: EvalEnv, layout: Layout): Promise<void> {
  const url = env.layoutUrl?.(layout);
  const driver = url ? await env.tabs?.('dom').catch(() => null) : null;
  if (!url || !driver) return;
  try {
    const { tabId } = await driver.open(url, { background: false });
    await (env.sleep ?? sleep)(300);                  // the control page posts the demo pages' state after load
    await driver.close(tabId);
  } catch {
    // the cases' own runs report a demo app that is not reachable
  } finally {
    await (driver as { release?: () => Promise<void> }).release?.().catch(() => undefined);
  }
}

async function runConfigure(pkg: EvalPackage, env: EvalEnv): Promise<{ result: ConfigureResult; bindings: Record<string, Binding> }> {
  const now = env.now ?? Date.now;
  const t0 = now();
  await switchLayout(env, 'v1');
  try {
    const r = await env.configure!(pkg.recipe, configureInputs(pkg));
    const level: Level = r.total.L2Calls > 0 ? 'L2' : r.total.L1Calls > 0 ? 'L1' : 'L0';
    return {
      result: {
        ok: r.issues.length === 0 ? 1 : 0, level, L1Calls: r.total.L1Calls, L2Calls: r.total.L2Calls, ms: now() - t0,
        ...(r.issues.length ? { issues: r.issues.map((i) => `${i.bindingId}: ${i.message}`) } : {}),
      },
      bindings: r.bindings,
    };
  } catch (e) {
    return {
      result: { ok: 0, level: 'L0', L1Calls: 0, L2Calls: 0, ms: now() - t0, issues: [`configure crashed: ${e instanceof Error ? e.message : String(e)}`] },
      bindings: {},
    };
  }
}

// ---- Recipes and the whole eval ----------------------------------------------------------------------

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Runs every case of one recipe in every variant. Stops between runs when `signal` aborts. */
export async function evalRecipe(pkg: EvalPackage, env: EvalEnv, opts: EvalOpts & { progress?: { done: number; total: number; calls: Calls } } = {}): Promise<EvalRecipe> {
  const progress = opts.progress ?? { done: 0, total: plannedRuns(pkg, env.configure !== undefined), calls: { L1: 0, L2: 0 } };
  const report = (p: Omit<EvalProgress, 'done' | 'total' | 'recipeId' | 'calls'>) => {
    progress.done++;
    opts.onProgress?.({ ...p, done: progress.done, total: progress.total, recipeId: pkg.id, calls: { ...progress.calls } });
  };
  const gap = async () => { if (env.gapMs) await (env.sleep ?? sleep)(env.gapMs); };

  let configure: ConfigureResult | undefined;
  let configured: Record<string, Binding> = {};
  let calls: Calls = { L1: 0, L2: 0 };
  if (env.configure && pkg.recipe.setup?.bindings?.length && !opts.signal?.aborted) {
    const c = await runConfigure(pkg, env);
    configure = c.result;
    configured = c.bindings;
    calls = addCalls(calls, { L1: c.result.L1Calls, L2: c.result.L2Calls });
    progress.calls = addCalls(progress.calls, { L1: c.result.L1Calls, L2: c.result.L2Calls });
    report({ variant: 'configure', pass: c.result.ok === 1, ms: c.result.ms });
    await gap();
  }

  const cases: EvalCase[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const tc of pkg.cases) {
    if (opts.signal?.aborted) break;
    const skip = liveSkipReason(pkg, tc);
    if (skip) { skipped.push({ id: tc.id, reason: skip }); continue; }
    const variants: EvalCase['variants'] = {};
    let main: VariantResult | undefined;
    let caseCalls: Calls = { L1: 0, L2: 0 };
    const keys: (VariantKey | 'case')[] = isAct(pkg, tc) ? variantKeys(pkg, tc) : ['case', ...variantKeys(pkg, tc)];
    for (const key of keys) {
      if (opts.signal?.aborted) break;
      const r = await runVariant(pkg, tc, key, configured, env, opts.signal);
      caseCalls = addCalls(caseCalls, r.calls);
      progress.calls = addCalls(progress.calls, r.calls);
      if (key === 'case') main = r;
      else variants[key] = r;
      report({ caseId: tc.id, variant: key, pass: r.pass, ms: r.ms });
      await gap();
    }
    if (isAct(pkg, tc)) main = variants[ownActVariant(tc)];
    if (!main) break;                                 // stopped before the case's own run finished
    calls = addCalls(calls, caseCalls);
    cases.push({
      id: tc.id, name: tc.name, ...(tc.hard ? { hard: true } : {}),
      pass: main.pass, levels: main.levels, failedChecks: main.failedChecks, ms: main.ms,
      ...(main.error ? { error: main.error } : {}), calls: caseCalls, variants,
    });
  }

  const base = await buildReport(pkg.recipe, cases.map(({ variants: _v, calls: _c, name: _n, hard: _h, ...c }) => c), {});
  return {
    id: pkg.recipe.id, version: pkg.recipe.version, kind: pkg.recipe.kind, contentHash: base.contentHash ?? '',
    n: cases.length, levels: base.levels, pass: base.pass, medianMs: base.medianMs,
    ...(configure ? { configure } : {}),
    bindings: bindingSources(pkg, configured), variants: summarizeVariants(cases), calls, cases,
    ...(skipped.length ? { skipped } : {}),
  };
}

/** Checks a model's availability without letting a broken client stop the eval. */
const availableOf = (c: AIClient) => c.available().catch(() => false);

/** Runs the selected recipes one after another and returns the results file. */
export async function runEval(pkgs: EvalPackage[], env: EvalEnv, metaIn: EvalMeta, opts: EvalOpts = {}): Promise<EvalFile> {
  const now = env.now ?? Date.now;
  const startedAt = now();
  const [deviceAvailable, cloudAvailable] = await Promise.all([availableOf(env.device), availableOf(env.cloud)]);
  const progress = { done: 0, total: pkgs.reduce((n, p) => n + plannedRuns(p, env.configure !== undefined), 0), calls: { L1: 0, L2: 0 } };
  const recipes: EvalRecipe[] = [];
  for (const pkg of pkgs) {
    if (opts.signal?.aborted) break;
    recipes.push(await evalRecipe(pkg, env, { ...opts, progress }));
  }
  if (pkgs.some((p) => isActPackage(p))) await switchLayout(env, 'v1');   // leave the demo apps on v1
  const complete = !opts.signal?.aborted && recipes.length === pkgs.length
    && recipes.every((r, i) => r.n + (r.skipped?.length ?? 0) === pkgs[i]!.cases.length);
  return { ...metaIn, deviceAvailable, cloudAvailable, startedAt, finishedAt: now(), complete, recipes };
}

const isActPackage = (p: EvalPackage) => p.recipe.kind === 'act' || p.cases.some((c) => c.kind === 'act');

