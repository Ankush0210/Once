// Configure (LLD §8.1): per binding, pick fields or targets from the page outline with on-device AI (L1),
// then cloud AI (L2) with consent and quota, live-test the result, and save a binding. Also measures the
// model calls setup took (LLD §8.3).
import {
  decideConsent, PickSchema, readPicks, type AIClient, type ConsentAnswer, type ConsentPurpose, type ConsentRequest,
  type ConsentStore, type PickItem, type PickOutline, type Policy, type QuotaPurpose, type QuotaStore,
} from '@once/ai';
import {
  fetchAllowed, htmlText, outlineFromHtml, parseHtml, siteAllowed, type HostAdapter, type HtmlOutline, type PendingLocators,
  type TabDriver,
} from '@once/runtime';
import {
  err, ok, resolve, sha256Hex, toText, type Binding, type BindingDef, type Fingerprint, type Json, type Level, type Locator,
  type Recipe, type Result, type Rule,
} from '@once/spec';
import { maxLevel, newBinding, ruleFor, targetLocator } from './build-binding';
import { testFieldRule, testTarget, type TestPage } from './live-test';
import { buildConfigurePrompt, fieldItems, SKIP_LABEL, targetItems } from './prompts';

export type ConfigureMode = 'install' | 'heal' | 'studio';

/** Values seen in a real L1/L2 run of a compiled step, by binding id (recorded by runtime recordPendingFields). */
export type { PendingFields } from '@once/runtime/pending-fields';
import type { PendingFields } from '@once/runtime/pending-fields';
/** What heal can rebuild from without a model (LLD §8.2): re-located targets and recently read field values. */
export interface PendingStore { locators?: PendingLocators; fields?: Record<string, PendingFields> }

export interface ConfigureCtx {
  tabs: TabDriver;
  host: HostAdapter;
  device: AIClient;
  cloud: AIClient;
  consent: { store: ConsentStore; ask: (req: ConsentRequest) => Promise<ConsentAnswer> };
  quota: QuotaStore;
  policy: () => Policy;
  mode: ConfigureMode;
  /** A background heal never shows a dialog (LLD §8.2). */
  background?: boolean;
  /** Quota scope for setup and heal (per install). */
  installId?: string;
  online?: () => boolean;
  now?: () => number;
  signal?: AbortSignal;
  /** Dev and test builds (VITE_ALLOW_LOCALHOST=1): loopback pages may be fetched. */
  allowLocalhost?: boolean;
  parseDoc?: (html: string) => Document;
  /** The install's inputs; heal uses them to resolve per-target page templates. */
  inputs?: Record<string, Json>;
  /** Heal: re-located targets and field values from recent runs. Used entries are removed. */
  pending?: PendingStore;
}

export type IssueCode =
  | 'page_unavailable' | 'site_lock' | 'not_found' | 'cloud_unavailable' | 'offline' | 'quota_reached' | 'consent_declined';

/** Shown on the install screen with "Retry" and "Skip, use on-device AI each run". */
export interface ConfigureIssue {
  bindingId: string;
  /** Field names or target keys that are not set up. */
  items: string[];
  code: IssueCode;
  message: string;
  /** Why each level's picks failed, for Studio and the eval. */
  failures: string[];
  options: ['retry', 'skip'];
  skipLabel: typeof SKIP_LABEL;
}

/** Model calls one binding's setup took (LLD §8.3). */
export interface SetupCost { L1Calls: number; L2Calls: number }

export interface BindingOutcome { binding?: Binding; issue?: ConfigureIssue; cost: SetupCost }

export interface ConfigureReport {
  bindings: Record<string, Binding>;
  issues: ConfigureIssue[];
  cost: Record<string, SetupCost>;
  total: SetupCost;
}

// ---- Session: one binding's setup or heal -------------------------------------------------------------

interface Blocked { code: IssueCode; message: string }

/** @internal Shared by configure and heal. */
export interface Session {
  ctx: ConfigureCtx;
  recipe: Recipe;
  def: BindingDef;
  purpose: Extract<ConsentPurpose, 'configure' | 'heal'>;
  quotaPurpose: Extract<QuotaPurpose, 'setup' | 'heal'>;
  cost: SetupCost;
  /** Once the cloud is refused, later page groups don't ask again. */
  cloudBlocked?: Blocked;
  deviceNote?: string;
}

/** @internal */
export function session(ctx: ConfigureCtx, recipe: Recipe, def: BindingDef, purpose: Session['purpose']): Session {
  return {
    ctx, recipe, def, purpose, quotaPurpose: purpose === 'heal' ? 'heal' : 'setup',
    cost: { L1Calls: 0, L2Calls: 0 },
  };
}

const now = (ctx: ConfigureCtx) => (ctx.now ?? Date.now)();

/** @internal The binding page or a target page for these inputs. */
export const pageUrl = (template: string, inputs: Record<string, Json>): string =>
  toText(resolve(template, { inputs }).value).trim();

const isAbsoluteUrl = (s: string) => { try { return Boolean(new URL(s)); } catch { return false; } };

/** @internal Where a target lives: its own `page` when that resolves to a concrete URL, else the binding page. */
export function targetPage(recipe: Recipe, key: string, bindingUrl: string, inputs: Record<string, Json>): string {
  const t = recipe.targets?.[key];
  if (!t?.page) return bindingUrl;
  const url = pageUrl(t.page, inputs);
  return url && !url.includes('*') && isAbsoluteUrl(url) ? url : bindingUrl;
}

function message(code: IssueCode, s: Session, items: string[]): string {
  const what = items.length ? items.join(', ') : s.def.purpose;
  const skip = 'Retry, or skip and use on-device AI each run.';
  const device = s.deviceNote ? `On-device AI couldn't help (${s.deviceNote}). ` : '';
  switch (code) {
    case 'page_unavailable': return `Couldn't load the page for "${s.def.purpose}". Check the address and retry.`;
    case 'site_lock': return `The page for ${what} is outside the sites this recipe may use.`;
    case 'not_found': return `Couldn't find ${what} on the page. ${skip}`;
    case 'cloud_unavailable': return `${device}Setting up ${what} needs cloud AI, which this recipe or Once doesn't allow right now. ${skip}`;
    case 'offline': return `${device}Setting up ${what} needs cloud AI and you're offline. ${skip}`;
    case 'quota_reached': return `${device}The cloud AI limit for setup is used up. ${skip}`;
    case 'consent_declined': return `${device}Setting up ${what} needs cloud AI, and it wasn't allowed. ${skip}`;
  }
}

/** @internal */
export function issue(s: Session, code: IssueCode, items: string[], failures: string[] = []): ConfigureIssue {
  return { bindingId: s.def.id, items, code, message: message(code, s, items), failures, options: ['retry', 'skip'], skipLabel: SKIP_LABEL };
}

const quotaScope = (ctx: ConfigureCtx) => (ctx.installId ? { installId: ctx.installId } : {});

/**
 * Cloud gates in order (LLD §14.6): recipe and policy, network, quota, then consent for this exact payload.
 * Every L2 call has its own consent with the full payload as the preview (each target page sends a
 * different outline); only a remembered 'always' skips the dialog.
 */
async function cloudGate(s: Session, payload: string): Promise<Blocked | null> {
  if (s.cloudBlocked) return s.cloudBlocked;
  const { ctx, recipe } = s;
  const block = (code: IssueCode): Blocked => (s.cloudBlocked = { code, message: code });
  if (!recipe.permissions.includes('cloud.ai') || recipe.cloud?.allow === false || !ctx.policy().cloudEnabled) return block('cloud_unavailable');
  if (!(ctx.online?.() ?? ctx.host.online())) return block('offline');
  // No consent dialog for a model that can't answer (e.g. a local demo- project without cloud AI).
  if (!await ctx.cloud.available()) return block('cloud_unavailable');
  if (!await ctx.quota.allow(s.quotaPurpose, quotaScope(ctx))) return block('quota_reached');
  const req: ConsentRequest = {
    purpose: s.purpose, recipeId: recipe.id, stepId: s.def.id, preview: payload,
    reason: `${s.purpose === 'heal' ? 'repair' : 'set up'} "${s.def.purpose}"`,
  };
  if (!await decideConsent(req, { ...ctx.consent, background: ctx.background === true })) return block('consent_declined');
  return null;
}

/** @internal Per item: the built part, or why the pick failed the live test. */
export type Evaluate<T> = (picks: Record<string, string>, keys: string[]) => Promise<Record<string, Result<T, string>>>;
/** @internal */
export interface LoopResult<T> { found: Record<string, { value: T; level: Level }>; failures: string[]; blocked?: Blocked }

/**
 * @internal L1 then L2 over `keys`. Items that pass at L1 are kept; only the failing ones go to L2, with
 * the failures listed in the prompt (LLD §8.1).
 */
export async function pickLoop<T>(
  s: Session, keys: string[], outline: PickOutline, items: (keys: string[]) => PickItem[], evaluate: Evaluate<T>,
): Promise<LoopResult<T>> {
  const found: LoopResult<T>['found'] = {};
  const failures: string[] = [];
  let remaining = [...keys];
  let blocked: Blocked | undefined;
  for (const client of [s.ctx.device, s.ctx.cloud]) {
    if (!remaining.length) break;
    const level = client.level;
    const prompt = buildConfigurePrompt(items(remaining), outline, level === 'L2' ? failures : []);
    if (level === 'L1') {
      if (prompt.estTokens > s.ctx.policy().deviceTokenLimit) { s.deviceNote = 'page too long'; continue; }
      if (!await client.available()) { s.deviceNote = 'not available on this device'; continue; }
    } else {
      const b = await cloudGate(s, prompt.userText);
      if (b) { blocked = b; break; }
    }
    if (level === 'L1') s.cost.L1Calls++; else s.cost.L2Calls++;
    const r = await client.generate(prompt, PickSchema, { temperature: 0, ...(s.ctx.signal ? { signal: s.ctx.signal } : {}) });
    if (level === 'L2' && r.ok) await s.ctx.quota.spend(s.quotaPurpose, quotaScope(s.ctx));   // after a successful send
    const picks = r.ok ? readPicks(r.value.json, outline, remaining) : r;
    if (!picks.ok) {
      failures.push(`${level}: ${picks.error.code === 'VERIFY_FAILED' ? 'unreadable reply' : picks.error.code}`);
      if (level === 'L1') s.deviceNote = 'its answer was unusable';
      continue;
    }
    const results = await evaluate(picks.value, remaining);
    for (const k of remaining) {
      const v = results[k];
      if (v?.ok) found[k] = { value: v.value, level };
      else failures.push(`${k}: ${v ? v.error : 'not checked'}`);
    }
    remaining = remaining.filter((k) => !found[k]);
    if (level === 'L1' && remaining.length) s.deviceNote = `its picks failed the check (${remaining.join(', ')})`;
  }
  return { found, failures, ...(blocked ? { blocked } : {}) };
}

/** @internal The issue for items still missing after the loop. */
export const loopIssue = <T>(s: Session, missing: string[], loop: LoopResult<T>): ConfigureIssue =>
  issue(s, loop.blocked?.code ?? 'not_found', missing, loop.failures);

// ---- Fields -----------------------------------------------------------------------------------------

type FieldDef = NonNullable<BindingDef['fields']>[number];
/** @internal A field's rule and the value it read, or null for an optional field not on the page. */
export type FieldFound = { rule: Rule; value: Json } | null;
/** @internal */
export interface FieldsPage { url: string; page: TestPage; outline: HtmlOutline }

/** @internal Fetches and parses a fields page (fetch + outlineFromHtml, LLD §8.1). */
export async function loadFieldsPage(s: Session, url: string): Promise<Result<FieldsPage, ConfigureIssue>> {
  const { ctx } = s;
  if (!fetchAllowed(url, ctx.allowLocalhost === true)) return err(issue(s, 'page_unavailable', [], [`fetch not allowed: ${url.slice(0, 200)}`]));
  let html: string;
  try {
    const page = await ctx.host.fetchPage(url);
    if (page.status >= 400) return err(issue(s, 'page_unavailable', [], [`HTTP ${page.status}`]));
    html = page.html;
  } catch (e) {
    return err(issue(s, 'page_unavailable', [], [e instanceof Error ? e.message : String(e)]));
  }
  const doc = (ctx.parseDoc ?? parseHtml)(html);
  return ok({ url, page: { html, doc, text: htmlText(html) }, outline: outlineFromHtml(html, 'fields', { url, parseDoc: () => doc }) });
}

/** @internal Builds and live-tests a rule per picked field. */
export function fieldEvaluator(s: Session, fp: FieldsPage): Evaluate<FieldFound> {
  const fields = new Map((s.def.fields ?? []).map((f) => [f.name, f]));
  return async (picks, keys) => Object.fromEntries(keys.map((k): [string, Result<FieldFound, string>] => {
    const f = fields.get(k)!;
    const miss = (why: string): Result<FieldFound, string> => (f.required ? err(why) : ok(null));
    const cid = picks[k];
    const el = cid && cid !== 'none' ? fp.outline.element(cid) : undefined;
    if (!el) return [k, miss('not found on the page')];
    const rule = ruleFor(f, el);
    if (!rule) return [k, miss('no stable selector')];
    const v = testFieldRule(fp.page, rule, f);
    return [k, v.ok ? ok({ rule, value: v.value }) : miss(v.error)];
  }));
}

/** @internal Rules and values in the binding's field order. */
export function fieldParts(fields: FieldDef[], found: Record<string, FieldFound>): { rules: Rule[]; values: Record<string, Json> } {
  const rules: Rule[] = [];
  const values: Record<string, Json> = {};
  for (const f of fields) {
    const x = found[f.name];
    if (!x) continue;
    rules.push(x.rule);
    values[f.name] = x.value;
  }
  return { rules, values };
}

async function configureFields(s: Session, url: string): Promise<BindingOutcome> {
  const loaded = await loadFieldsPage(s, url);
  if (!loaded.ok) return { issue: loaded.error, cost: s.cost };
  const fields = s.def.fields ?? [];
  const keys = fields.map((f) => f.name);
  const loop = await pickLoop(s, keys, loaded.value.outline.outline, (ks) => fieldItems(fields.filter((f) => ks.includes(f.name))), fieldEvaluator(s, loaded.value));
  const missing = keys.filter((k) => !loop.found[k]);
  if (missing.length) return { issue: loopIssue(s, missing, loop), cost: s.cost };
  const found = Object.fromEntries(Object.entries(loop.found).map(([k, v]) => [k, v.value]));
  const { rules, values } = fieldParts(fields, found);
  const binding = newBinding(s.recipe, s.def, {
    url, rules, values, level: maxLevel(Object.values(loop.found).map((v) => v.level)), at: now(s.ctx),
    pageHash: await sha256Hex(loaded.value.page.html),
  });
  return { binding, cost: s.cost };
}

// ---- Targets ----------------------------------------------------------------------------------------

/** @internal A target's locator and fingerprint as saved in the binding. */
export interface TargetFound { locator: Locator; fingerprint: Fingerprint }

/** @internal Builds and live-tests a locator per picked target on the open tab. */
export function targetEvaluator(s: Session, tabId: number): Evaluate<TargetFound> {
  return async (picks, keys) => {
    const out: Record<string, Result<TargetFound, string>> = {};
    const seen = new Map<string, string>();
    for (const k of keys) {
      const t = s.recipe.targets?.[k];
      const cid = picks[k];
      if (!t) { out[k] = err('unknown target'); continue; }
      if (!cid || cid === 'none') { out[k] = err('not found on the page'); continue; }
      if (seen.has(cid)) { out[k] = err(`same element as ${seen.get(cid)}`); continue; }
      seen.set(cid, k);
      let picked: Awaited<ReturnType<TabDriver['fingerprintOf']>>;
      try {
        picked = await s.ctx.tabs.fingerprintOf(tabId, cid);
      } catch {
        out[k] = err(`pick ${cid} is gone`);
        continue;
      }
      const locator = targetLocator(picked.locator, t.many);
      const why = await testTarget(s.ctx.tabs, tabId, t, { handle: picked.handle, fingerprint: picked.fingerprint, locator }, s.ctx.policy().commitWords);
      out[k] = why ? err(why) : ok({ locator, fingerprint: picked.fingerprint });
    }
    return out;
  };
}

/** @internal What a page group handler reports. */
export interface GroupResult { found: Record<string, TargetFound & { level: Level }>; issue?: ConfigureIssue }
/** @internal */
export interface TargetsWalk { found: Record<string, TargetFound & { level: Level }>; issues: ConfigureIssue[]; pageHash: string }

/**
 * @internal Opens one tab, visits each target page in turn (binding page first) under the site lock,
 * runs `fn` for the targets on that page, and closes the tab.
 */
export async function walkTargetPages(
  s: Session, bindingUrl: string, inputs: Record<string, Json>, keys: string[],
  fn: (tabId: number, url: string, keys: string[]) => Promise<GroupResult>,
): Promise<TargetsWalk> {
  const groups = new Map<string, string[]>([[bindingUrl, []]]);
  for (const k of keys) {
    const url = targetPage(s.recipe, k, bindingUrl, inputs);
    groups.set(url, [...(groups.get(url) ?? []), k]);
  }
  const walk: TargetsWalk = { found: {}, issues: [], pageHash: '' };
  let tabId: number | undefined;
  try {
    for (const [url, ks] of groups) {
      if (!ks.length && url !== bindingUrl) continue;
      if (!siteAllowed(url, s.recipe.sites)) {
        walk.issues.push(issue(s, 'site_lock', ks.length ? ks : [s.def.id], [`not an allowed site: ${url.slice(0, 200)}`]));
        continue;
      }
      if (tabId === undefined) tabId = (await s.ctx.tabs.open(url, { background: true })).tabId;
      else await s.ctx.tabs.navigate(tabId, url);
      if (!walk.pageHash) walk.pageHash = await sha256Hex(await s.ctx.tabs.html(tabId));
      if (!ks.length) continue;
      const r = await fn(tabId, url, ks);
      Object.assign(walk.found, r.found);
      if (r.issue) walk.issues.push(r.issue);
    }
  } catch (e) {
    const left = keys.filter((k) => !walk.found[k]);
    walk.issues.push(issue(s, 'page_unavailable', left, [e instanceof Error ? e.message : String(e)]));
  } finally {
    if (tabId !== undefined) await s.ctx.tabs.close(tabId).catch(() => undefined);
  }
  return walk;
}

/** @internal Model picks for the targets of one page. */
export async function pickTargets(s: Session, tabId: number, keys: string[], previous: Record<string, Fingerprint> = {}): Promise<GroupResult> {
  const outline = await s.ctx.tabs.outline(tabId, 'interactive');
  const loop = await pickLoop(s, keys, outline, (ks) => targetItems(s.recipe, ks, previous), targetEvaluator(s, tabId));
  const found = Object.fromEntries(Object.entries(loop.found).map(([k, v]) => [k, { ...v.value, level: v.level }]));
  const missing = keys.filter((k) => !loop.found[k]);
  return { found, ...(missing.length ? { issue: loopIssue(s, missing, loop) } : {}) };
}

/** @internal One issue per binding: the first blocking reason wins over "not found". */
export function mergeIssues(s: Session, issues: ConfigureIssue[]): ConfigureIssue | undefined {
  if (!issues.length) return undefined;
  if (issues.length === 1) return issues[0];
  const code = issues.find((i) => i.code !== 'not_found')?.code ?? 'not_found';
  const order = s.def.targets ?? s.def.fields?.map((f) => f.name) ?? [];
  const items = [...new Set(issues.flatMap((i) => i.items))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return issue(s, code, items, issues.flatMap((i) => i.failures));
}

/** @internal Locators in the binding's target order. */
export function locatorsOf(keys: string[], found: Record<string, TargetFound>): NonNullable<Binding['locators']> {
  const out: NonNullable<Binding['locators']> = {};
  for (const k of keys) {
    const f = found[k];
    if (f) out[k] = { locator: f.locator, fingerprint: f.fingerprint };
  }
  return out;
}

async function configureTargets(s: Session, url: string, inputs: Record<string, Json>): Promise<BindingOutcome> {
  const keys = s.def.targets ?? [];
  const walk = await walkTargetPages(s, url, inputs, keys, (tabId, _u, ks) => pickTargets(s, tabId, ks));
  const issue = mergeIssues(s, walk.issues);
  const levels = Object.values(walk.found).map((f) => f.level);
  // A partly configured binding still helps: located targets run at L0, the rest are re-located each run.
  const binding = levels.length
    ? newBinding(s.recipe, s.def, { url, locators: locatorsOf(keys, walk.found), level: maxLevel(levels), at: now(s.ctx), pageHash: walk.pageHash })
    : undefined;
  return { ...(binding ? { binding } : {}), ...(issue ? { issue } : {}), cost: s.cost };
}

// ---- Entry points -----------------------------------------------------------------------------------

/** A binding that needs no model: the inputs define it (LLD §2.4 formOnly). Tested by loading its page. */
async function configureFormOnly(s: Session, url: string): Promise<BindingOutcome> {
  let pageHash = '';
  if (s.def.kind === 'fields') {
    const loaded = await loadFieldsPage(s, url);
    if (!loaded.ok) return { issue: loaded.error, cost: s.cost };
    pageHash = await sha256Hex(loaded.value.page.html);
  } else if (!siteAllowed(url, s.recipe.sites)) {
    return { issue: issue(s, 'site_lock', [s.def.id], [`not an allowed site: ${url.slice(0, 200)}`]), cost: s.cost };
  }
  return { binding: newBinding(s.recipe, s.def, { url, level: 'L0', at: now(s.ctx), pageHash }), cost: s.cost };
}

/** Configures one binding (also the install screen's "Retry"). */
export async function configureBinding(recipe: Recipe, def: BindingDef, inputs: Record<string, Json>, ctx: ConfigureCtx): Promise<BindingOutcome> {
  const s = session(ctx, recipe, def, ctx.mode === 'heal' ? 'heal' : 'configure');
  const url = pageUrl(def.page, inputs);
  if (!url) return { issue: issue(s, 'page_unavailable', [], ['the page address is empty']), cost: s.cost };
  if (def.formOnly) return configureFormOnly(s, url);
  return def.kind === 'fields' ? configureFields(s, url) : configureTargets(s, url, inputs);
}

/** Configures every binding in recipe.setup. Partial results are kept; issues say what is missing. */
export async function configureRecipe(recipe: Recipe, inputs: Record<string, Json>, ctx: ConfigureCtx): Promise<ConfigureReport> {
  const report: ConfigureReport = { bindings: {}, issues: [], cost: {}, total: { L1Calls: 0, L2Calls: 0 } };
  for (const def of recipe.setup?.bindings ?? []) {
    const o = await configureBinding(recipe, def, inputs, ctx);
    if (o.binding) report.bindings[def.id] = o.binding;
    if (o.issue) report.issues.push(o.issue);
    report.cost[def.id] = o.cost;
    report.total.L1Calls += o.cost.L1Calls;
    report.total.L2Calls += o.cost.L2Calls;
  }
  return report;
}

/** LLD §8 `Configurer.configure`: every binding, or the issues. Use configureRecipe for partial results and cost. */
export async function configure(recipe: Recipe, inputs: Record<string, Json>, ctx: ConfigureCtx): Promise<Result<Record<string, Binding>, ConfigureIssue[]>> {
  const r = await configureRecipe(recipe, inputs, ctx);
  return r.issues.length ? err(r.issues) : ok(r.bindings);
}

/** The listing's setup cost line (LLD §8.3) from Studio's configure tests: the median of cloud calls per run. */
export function setupCostSummary(runs: SetupCost[]): { medianL2: number; text: string } {
  const l2 = runs.map((r) => r.L2Calls).sort((a, b) => a - b);
  const mid = Math.floor(l2.length / 2);
  const median = l2.length === 0 ? 0 : l2.length % 2 ? l2[mid]! : Math.round((l2[mid - 1]! + l2[mid]!) / 2);
  return { medianL2: median, text: median === 0 ? 'No cloud needed for setup' : `Setup uses cloud AI about ${median} time${median === 1 ? '' : 's'}` };
}
