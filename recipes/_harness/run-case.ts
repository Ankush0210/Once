// Runs one test case through the real runtime, router, verifier and rule engine. Only the models
// (FakeAIClient), the host (FakeHost) and the clock are fake.
import {
  createQuotaStore, createRouter, DEFAULT_POLICY, FakeAIClient, memoryConsentStore, verifier,
  type ConsentChoice, type QueuedStep,
} from '@once/ai';
import { recordPendingFields, type PendingFields } from '@once/runtime/pending-fields';
import {
  applyRules, htmlText, htmlTitle, memoryLedger, parseHtml, runRecipe,
  type FetchedPage, type LocatorEngine, type Router, type RunContext, type RunResult, type RunState, type TabDriver, type TabInfo,
} from '@once/runtime';
import { FakeHost } from '@once/runtime/testing/fake-host';
import { err, isAIStep, onceError, type Binding, type ImageRef, type Json, type Recipe, type TestCase } from '@once/spec';
import type { RecipePackage } from './load';
import { replyFor, type Fill } from './reply';

/** L0: the recipe's test bindings are installed; L1: on-device model; L2: device unavailable, cloud with consent. */
export type CaseMode = 'L0' | 'L1' | 'L2';

export interface CaseOptions {
  mode: CaseMode;
  fill?: Fill;
  online?: boolean;
  /** Override the device's availability (default: off for L2 and for cases with deviceAvailable: false). */
  deviceAvailable?: boolean;
  /** Stored cloud consent for purpose 'run' (default: 'always' for L2, else 'ask'). */
  consent?: ConsentChoice;
  /** The answer to a consent dialog (foreground runs with consent 'ask'). Default: no. */
  ask?: boolean;
  dryRun?: boolean;
  /** Answers to confirm dialogs (default: yes). */
  confirm?: boolean;
  /** Data the host already stores (e.g. a previous run's code.diff snapshot), copied before the run. */
  store?: ReadonlyMap<string, Json>;
  /** Extra context for act recipes (tabs, locate, executors), bindings or another AI executor. */
  ctx?: Partial<Omit<RunContext, 'host' | 'ledger'>>;
  /** Where the run keeps L1/L2 field values for bindings whose L0 rules failed (see recordPendingFields). */
  pending?: Record<string, PendingFields>;
}

export interface CaseRun {
  result: RunResult;
  host: FakeHost;
  device: FakeAIClient;
  cloud: FakeAIClient;
  ctx: RunContext & { ledger: ReturnType<typeof memoryLedger> };
  queued: QueuedStep[];
  consentAsked: number;
}

/** Reserved input keys (stripped before the run): the page as the previous run saw it, for code.diff. */
export const BASELINE_FILE = '$baselineFile';
export const BASELINE_TEXT = '$baselineText';
/** Reserved input key: the open tabs (TabInfo[]) that code.list_tabs sees. */
export const TABS = '$tabs';
/** Reserved input key for act cases: `{ "<demo URL>": "sources/<file>.html" }`, pages the fake tabs serve instead. */
export const PAGES = '$pages';

/** Where demo pages live under `pnpm demo:serve` (LLD §13); fetch-based recipes read them by URL. */
export const DEMO_ORIGIN = 'http://localhost:5174';

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Plain text as a minimal page: one paragraph per line. */
export function textToHtml(text: string, title = ''): string {
  const body = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => `<p>${escapeHtml(l)}</p>`).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body>\n${body}\n</body></html>`;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A host whose fetches and current tab all show the case's page. */
class CaseHost extends FakeHost {
  constructor(private page: { html: string; url: string }, selection: string, capture: ImageRef | null, online: boolean, confirm: boolean) {
    super({ current: { html: page.html, url: page.url }, selection, capture, online, confirm: () => confirm });
  }

  override async fetchPage(url: string): Promise<FetchedPage> {
    this.fetched.push(url);
    if (!this.isOnline) throw new Error('offline');
    const html = this.page.html;
    return { text: htmlText(html), html, title: htmlTitle(html), status: 200 };
  }
}

const unused = (what: string) => () => { throw new Error(`${what}: this data recipe test has no tabs (pass ctx.tabs)`); };
const noTabs: TabDriver = new Proxy({ driver: 'dom' } as TabDriver, {
  get: (t, k) => (k in t ? t[k as keyof TabDriver] : unused(`tabs.${String(k)}`)),
});
const noLocate: LocatorEngine = { resolve: unused('locate.resolve') };

function memoryRunState() {
  const map = new Map<string, RunState>();
  return { get: async (id: string) => map.get(id), set: async (s: RunState) => { map.set(s.runId, s); }, delete: async (id: string) => { map.delete(id); } };
}

/** The page a case shows: an HTML file, or text turned into a page. */
export function casePage(pkg: RecipePackage, tc: TestCase): { html: string; text: string } {
  const html = tc.source?.htmlFile ? pkg.text(tc.source.htmlFile)
    : tc.source?.text !== undefined ? textToHtml(tc.source.text) : textToHtml('');
  return { html, text: htmlText(html) };
}

/** The URL the case runs on: startUrl, the first url input, or the page_visit pattern. */
function caseUrl(recipe: Recipe, tc: TestCase, inputs: Record<string, Json>): string {
  if (tc.startUrl) return tc.startUrl;
  const urlInput = recipe.inputs.find((i) => i.kind === 'url' && typeof inputs[i.key] === 'string');
  if (urlInput) return inputs[urlInput.key] as string;
  if (recipe.trigger.type === 'page_visit') return recipe.trigger.urlPatterns[0]!.replace(/\*/g, '');
  return `${DEMO_ORIGIN}/demo-pages/`;
}

const clock = () => { let t = Date.UTC(2026, 10, 30, 7, 30); return () => (t += 5); };

/** Test bindings for every compile step (L0 mode), as configure would have saved them. */
function testBindings(pkg: RecipePackage, url: string): Record<string, Binding> {
  const out: Record<string, Binding> = {};
  for (const def of pkg.recipe.setup?.bindings ?? []) {
    const rules = pkg.bindings[def.id];
    if (def.kind !== 'fields' || !rules) continue;
    out[def.id] = {
      recipeId: pkg.recipe.id, recipeVersion: pkg.recipe.version, bindingId: def.id, url, rules,
      createdAt: 0, createdBy: 'L1', tested: { at: 0, pageHash: 'test' }, status: 'ok', staleCount: 0,
    };
  }
  return out;
}

/** The run mode the extension would use: manual runs are foreground, scheduled and page-visit runs background. */
export const runModeOf = (r: Recipe): RunContext['mode'] => (r.trigger.type === 'manual' ? 'foreground' : 'background');

export async function runCase(pkg: RecipePackage, tc: TestCase, o: CaseOptions): Promise<CaseRun> {
  const { recipe } = pkg;
  const inputs: Record<string, Json> = {};
  for (const [k, v] of Object.entries(tc.inputs ?? {})) if (!k.startsWith('$')) inputs[k] = v;
  const page = casePage(pkg, tc);
  const url = caseUrl(recipe, tc, inputs);
  const online = o.online ?? true;
  const image = tc.source?.imageFile ? pkg.image(tc.source.imageFile) : null;
  const host = new CaseHost({ html: page.html, url }, tc.source?.text ?? page.text, image, online, o.confirm ?? true);
  if (Array.isArray(tc.inputs?.[TABS])) host.tabs = tc.inputs[TABS] as unknown as TabInfo[];
  for (const [k, v] of o.store ?? []) host.data.set(k, structuredClone(v));
  const now = clock();
  const base = {
    runId: `case-${tc.id}-${o.mode}`, mode: runModeOf(recipe), dryRun: o.dryRun ?? false, recipe, inputs,
    locate: noLocate, tabs: noTabs, state: memoryRunState(), policy: () => DEFAULT_POLICY, now,
    signal: new AbortController().signal, allowLocalhost: true,
    ...(recipe.trigger.type === 'page_visit' ? { triggerUrl: url } : {}),
  } satisfies Partial<RunContext>;

  // A previous run saw the baseline page: run once on it so code.diff stores its snapshot. That run stops at
  // the first AI step (no model is involved), and only the stored data is kept.
  const baseline = typeof tc.inputs?.[BASELINE_FILE] === 'string' ? pkg.text(tc.inputs[BASELINE_FILE] as string)
    : typeof tc.inputs?.[BASELINE_TEXT] === 'string' ? textToHtml(tc.inputs[BASELINE_TEXT] as string) : null;
  if (baseline !== null) {
    const prior = new CaseHost({ html: baseline, url }, '', image, true, true);
    const stop: Router = { runStep: async () => err(onceError('STEP_FAILED', 'baseline run: no models')) };
    await runRecipe({ ...base, ...o.ctx, runId: `baseline-${tc.id}`, bindings: {}, ai: stop, host: prior, ledger: memoryLedger() });
    if (prior.data.size === 0) throw new Error(`case ${tc.id}: the baseline run stored nothing (does the recipe have code.diff?)`);
    for (const [k, v] of prior.data) host.data.set(k, v);
  }

  const rules = recipe.steps.filter(isAIStep).map((s) => ({
    match: new RegExp(`Task: ${escapeRegex(s.instruction)}`), json: replyFor(s, tc, page, o.fill),
  }));
  const device = new FakeAIClient('L1', rules);
  const cloud = new FakeAIClient('L2', rules);
  device.setAvailable(o.deviceAvailable ?? (o.mode !== 'L2' && tc.deviceAvailable !== false));
  const consentStore = memoryConsentStore();
  await consentStore.set(recipe.id, 'run', o.consent ?? (o.mode === 'L2' ? 'always' : 'ask'));
  const queued: QueuedStep[] = [];
  let consentAsked = 0;
  const models = createRouter({
    device, cloud, verifier, policy: () => DEFAULT_POLICY,
    consent: { store: consentStore, ask: async () => { consentAsked++; return { ok: o.ask ?? false }; } },
    online: () => online, quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas, now }),
    queue: async (q) => { queued.push(q); }, rules: { apply: applyRules, parseDoc: parseHtml },
  });
  const router = o.pending ? recordPendingFields(models, o.pending, now) : models;
  const ctx = {
    ...base, ai: router, ...o.ctx, host, ledger: memoryLedger(),
    // Act recipes pass their targets bindings in ctx; L0 mode adds the fields test bindings to them.
    bindings: { ...(o.mode === 'L0' ? testBindings(pkg, url) : {}), ...o.ctx?.bindings },
  };
  const result = await runRecipe(ctx);
  return { result, host, device, cloud, ctx, queued, consentAsked };
}
