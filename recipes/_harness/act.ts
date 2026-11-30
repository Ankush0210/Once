// Act recipes in the harness (F3): each case runs on FakeTabDriver over the demo app snapshots, in the case's
// layout, with the real locator engine and act executors. The targets binding is built from
// `bindings/<id>.targets.json` on v1, as configure would save it, and the fake pick models choose elements
// by their accessible names. Cases run as dry runs: commits are recorded as "would …", never performed.
import {
  createQuotaStore, DEFAULT_POLICY, memoryConsentStore, type AIClient, type BuiltPrompt, type ConsentChoice,
  type ConsentRequest, type Generated,
} from '@once/ai';
import {
  createActSteps, createLocatorEngine, htmlText, type ElementHandle, type LocatorEngineImpl, type RunContext,
} from '@once/runtime';
import { fingerprintOf, isVisible } from '@once/runtime/act/fingerprint';
import { makeLocator } from '@once/runtime/act/make-locator';
import { DEMO_BEHAVIORS, FakeTabDriver, snapshotForUrl, type FakeBehavior, type SnapshotLayout } from '@once/runtime/testing';
import {
  err, isActStep, isPlainObject, ok, onceError, subStepsOf, toText, type ActAssert, type Binding, type Json, type Result,
  type TestCase,
} from '@once/spec';
import { expect, it } from 'vitest';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRecipeDir, type RecipePackage } from './load';
import type { Fill } from './reply';
import { DEMO_ORIGIN, PAGES, runCase, runModeOf, type CaseMode, type CaseOptions, type CaseRun } from './run-case';

// ---- Fake pick models ---------------------------------------------------------------------------

/**
 * A pick model (LLD §9.3) that reads the prompt like a careful model would: for each asked key it picks the
 * candidate whose accessible name is one of the key's known names, else "none".
 */
export class NamePicker implements AIClient {
  readonly calls: { text: string; userText: string }[] = [];

  constructor(readonly level: 'L1' | 'L2', public names: Record<string, string[]>, public isAvailable = true) {}

  async available(): Promise<boolean> { return this.isAvailable; }

  async generate(p: BuiltPrompt): Promise<Result<Generated>> {
    this.calls.push({ text: p.text, userText: p.userText });
    if (!this.isAvailable) return err(onceError(this.level === 'L1' ? 'DEVICE_UNAVAILABLE' : 'CLOUD_UNAVAILABLE', 'fake picker unavailable'));
    const keys = [...p.text.matchAll(/^([a-zA-Z]\w*) — /gm)].map((m) => m[1]!);
    const candidates = [...p.text.matchAll(/^(c\d+)\|[^|\n]*\|([^|\n]*)\|/gm)].map((m) => ({ cid: m[1]!, name: m[2]! }));
    const picks = keys.map((key) => ({ key, cid: candidates.find((c) => this.names[key]?.includes(c.name))?.cid ?? 'none' }));
    const json = { picks };
    return ok({ json, raw: JSON.stringify(json), ms: 1 });
  }
}

// ---- Tab driver -----------------------------------------------------------------------------------

/** Clicking a download link saves the file and stays on the page (the browser default for `a[download]`). */
export const DOWNLOAD_STAYS: FakeBehavior = ({ el, url, action }) => (action.type === 'click' && el.closest('a[download]') ? url : undefined);

/**
 * FakeTabDriver whose `act.read` text of a css region reads like the extension's innerText (one line per
 * block, so table cells don't run together), and whose download links don't navigate.
 */
export class HarnessTabDriver extends FakeTabDriver {
  constructor(o: { layout: SnapshotLayout; pages?: Record<string, string> }) {
    super({ layout: o.layout, ...(o.pages ? { pages: o.pages } : {}), behaviors: [...DEMO_BEHAVIORS, DOWNLOAD_STAYS] });
  }

  /** Paths the demo app redirects (`/demo/portal` → its tickets page, as the app's index route does). */
  static readonly REDIRECTS: Record<string, string> = { '/demo/portal': '/demo/portal/tickets' };

  private redirect(url: string): string {
    try {
      const u = new URL(url, DEMO_ORIGIN);
      const to = HarnessTabDriver.REDIRECTS[u.pathname.replace(/(.)\/$/, '$1')];
      return to ? new URL(to, u).href : url;
    } catch {
      return url;
    }
  }

  override open(url: string, opts: { background: boolean; reuseTabId?: number }): Promise<{ tabId: number }> {
    return super.open(this.redirect(url), opts);
  }

  override async navigate(tabId: number, url: string): Promise<void> {
    return super.navigate(tabId, this.redirect(new URL(url, await this.url(tabId)).href));
  }

  override async readText(tabId: number, h: ElementHandle | { css: string }, as: 'text' | 'value' | 'list'): Promise<Json> {
    if (as !== 'text' || !('css' in h)) return super.readText(tabId, h, as);
    const el = [...this.doc(tabId).querySelectorAll(h.css)].find(isVisible);
    return el ? htmlText(el.outerHTML) : null;
  }
}

// ---- Bindings --------------------------------------------------------------------------------------

/** The targets binding configure would save on the v1 demo pages: makeLocator + fingerprint per target. */
export function targetsBinding(pkg: RecipePackage, bindingId: string, url = DEMO_ORIGIN): Binding {
  const spots = pkg.targetSpots[bindingId];
  if (!spots) throw new Error(`${pkg.recipe.id}: no bindings/${bindingId}.targets.json`);
  const locators: NonNullable<Binding['locators']> = {};
  for (const [key, s] of Object.entries(spots)) {
    const html = snapshotForUrl(DEMO_ORIGIN + s.page, 'v1')?.html;
    if (!html) throw new Error(`${bindingId}.targets.json: no v1 demo page at ${s.page}`);
    const el = new DOMParser().parseFromString(html, 'text/html').querySelector(s.css);
    if (!el) throw new Error(`${bindingId}.targets.json: "${s.css}" matches nothing on ${s.page}`);
    locators[key] = { locator: makeLocator(el), fingerprint: fingerprintOf(el) };
  }
  return {
    recipeId: pkg.recipe.id, recipeVersion: pkg.recipe.version, bindingId, url, locators,
    createdAt: 0, createdBy: 'L1', tested: { at: 0, pageHash: 'test' }, status: 'ok', staleCount: 0,
  };
}

/** Every targets binding of the recipe, fresh for one run. */
export function targetsBindings(pkg: RecipePackage): Record<string, Binding> {
  const defs = (pkg.recipe.setup?.bindings ?? []).filter((d) => d.kind === 'targets');
  return Object.fromEntries(defs.map((d) => [d.id, targetsBinding(pkg, d.id)]));
}

/** Known names per target key, from every targets file. */
export function targetNames(pkg: RecipePackage): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const spots of Object.values(pkg.targetSpots)) for (const [k, s] of Object.entries(spots)) out[k] = [...s.names];
  return out;
}

// ---- One case's world -------------------------------------------------------------------------------

export interface ActWorld {
  tabs: HarnessTabDriver;
  engine: LocatorEngineImpl;
  device: NamePicker;
  cloud: NamePicker;
  relocateAsks: ConsentRequest[];
  shots: string[];
  bindings: Record<string, Binding>;
}

export interface ActWorldOptions {
  /** Default true: cases are dry runs. */
  dryRun?: boolean;
  /** Replace the on-device picker's names for some keys (e.g. a model fooled by the page). */
  deviceNames?: Record<string, string[]>;
  /** Stored consent for re-locating in the cloud (default: 'always' in L2 mode, else 'ask'). */
  relocateConsent?: ConsentChoice;
  /** The answer to a re-locate consent dialog (default: yes, the user is present in a foreground run). */
  relocateAnswer?: boolean;
  layout?: SnapshotLayout;
}

const worlds = new WeakMap<object, ActWorld>();

/** The act world a finished run used (by its tab driver). */
export function worldOf(run: CaseRun): ActWorld {
  const w = worlds.get(run.ctx.tabs);
  if (!w) throw new Error('this run has no act world (use actOptions)');
  return w;
}

/** `inputs.$pages` of a case: demo URL → page html from sources/. */
export function casePages(pkg: RecipePackage, tc: TestCase): Record<string, string> | undefined {
  const map = tc.inputs?.[PAGES];
  if (!isPlainObject(map)) return undefined;
  return Object.fromEntries(Object.entries(map).map(([url, file]) => [url, pkg.text(String(file))]));
}

export function actWorld(pkg: RecipePackage, tc: TestCase, mode: CaseMode, o: ActWorldOptions = {}): ActWorld {
  const pages = casePages(pkg, tc);
  const tabs = new HarnessTabDriver({ layout: o.layout ?? tc.layout ?? 'v1', ...(pages ? { pages } : {}) });
  const names = targetNames(pkg);
  const device = new NamePicker('L1', { ...names, ...o.deviceNames }, mode !== 'L2' && tc.deviceAvailable !== false);
  const cloud = new NamePicker('L2', names);
  const relocateAsks: ConsentRequest[] = [];
  const store = memoryConsentStore({ [pkg.recipe.id]: { relocate: o.relocateConsent ?? (mode === 'L2' ? 'always' : 'ask') } });
  const engine = createLocatorEngine({
    device, cloud, quota: createQuotaStore({ limits: () => DEFAULT_POLICY.quotas }), pending: {},
    consent: { store, ask: async (r) => { relocateAsks.push(r); return { ok: o.relocateAnswer ?? true }; } },
  });
  const w: ActWorld = { tabs, engine, device, cloud, relocateAsks, shots: [], bindings: targetsBindings(pkg) };
  worlds.set(tabs, w);
  return w;
}

/** Run options for an act case: the world's tabs, locator engine, executors and bindings, as a dry run. */
export function actCaseOptions(pkg: RecipePackage, tc: TestCase, mode: CaseMode, o: ActWorldOptions = {}): Partial<CaseOptions> {
  const w = actWorld(pkg, tc, mode, o);
  const saveScreenshot = async (_img: unknown, m: { stepId: string }) => { const id = `shot_${m.stepId}`; w.shots.push(id); return id; };
  return {
    dryRun: o.dryRun ?? true,
    ctx: { tabs: w.tabs, locate: w.engine, executors: createActSteps({ saveScreenshot }), bindings: w.bindings },
  };
}

// ---- Checks -----------------------------------------------------------------------------------------

/** The run's tab: the last one loaded that is still open. */
export function lastTab(tabs: FakeTabDriver): number {
  const open = tabs.history.filter((h) => tabs.tabs.has(h.tabId));
  const last = open.at(-1);
  if (!last) throw new Error('the run left no tab open');
  return last.tabId;
}

/** Checks `asserts` against the page the run ended on. Target asserts go through the run's locator engine. */
export async function checkAsserts(asserts: ActAssert[] | undefined, run: CaseRun): Promise<void> {
  const tabs = run.ctx.tabs as FakeTabDriver;
  for (const a of asserts ?? []) {
    const tabId = lastTab(tabs);
    const what = JSON.stringify(a);
    if (a.target) {
      const r = await run.ctx.locate.resolve(a.target, run.ctx as RunContext, tabId);
      if (a.exists === false) { expect(r.ok, what).toBe(false); continue; }
      expect(r.ok, `${what}: ${r.ok ? '' : r.error.message}`).toBe(true);
      if (!r.ok) continue;
      const h = r.value.handles[0]!;
      if (a.valueEquals !== undefined) expect(toText(await tabs.readText(tabId, h, 'value')), what).toBe(a.valueEquals);
      if (a.textContains !== undefined) expect(toText(await tabs.readText(tabId, h, 'text')).toLowerCase(), what).toContain(a.textContains.toLowerCase());
      continue;
    }
    if (a.textContains !== undefined) expect(htmlText(await tabs.html(tabId)).toLowerCase(), what).toContain(a.textContains.toLowerCase());
    if (a.urlMatches !== undefined) expect(await tabs.url(tabId), what).toMatch(new RegExp(a.urlMatches));
  }
}

/** Binding id of each target. */
const bindingOf = (pkg: RecipePackage, target: string) => pkg.recipe.targets?.[target]?.binding;

/**
 * Per case: v1 targets resolve at L0 with no pick calls; v2 targets at L0 or the mode's level (an L1 pick the
 * engine distrusts may go to the cloud with consent) and the binding is reported stale; a dry run commits
 * nothing; and the case's `asserts` hold on the final page.
 */
export async function actCheck(pkg: RecipePackage, tc: TestCase, run: CaseRun, mode: CaseMode): Promise<void> {
  const w = worldOf(run);
  const located = run.ctx.ledger.entries.filter((e) => e.located && e.target);
  if ((tc.layout ?? 'v1') === 'v1') {
    for (const e of located) expect(e.located!.level, `${e.stepId} → ${e.target} on v1`).toBe('L0');
    if (run.result.status === 'ok') expect(w.device.calls.length + w.cloud.calls.length, 'pick calls on v1').toBe(0);
  } else {
    const allowed = mode === 'L2' ? ['L0', 'L2'] : ['L0', 'L1', 'L2'];
    for (const e of located) {
      expect(allowed, `${e.stepId} → ${e.target} on v2 in ${mode}`).toContain(e.located!.level);
      if (e.located!.level !== 'L0') expect(run.result.staleBindings).toContain(bindingOf(pkg, e.target!));
      if (e.located!.level === 'L2') expect(e.leftDevice).toBe(true);
    }
  }
  if (run.ctx.dryRun) {
    expect(run.host.confirms, 'a dry run asks nothing').toEqual([]);
    for (const e of run.ctx.ledger.entries.filter((x) => x.risk === 'commit')) {
      expect(e, `commit step ${e.stepId}`).toMatchObject({ dryRun: true, reason: expect.stringMatching(/^would /) });
    }
  }
  await checkAsserts(tc.asserts, run);
}

/** Loads the recipe folder of a test file (`loadRecipe(import.meta.url)`). */
export const loadRecipe = (metaUrl: string): RecipePackage => loadRecipeDir(dirname(fileURLToPath(metaUrl)));

/** `recipeSuite` options for an act recipe: every case runs in an act world and gets `actCheck`. */
export function actOptions(pkg: RecipePackage, o: ActWorldOptions = {}) {
  return {
    caseOptions: (tc: TestCase, mode: CaseMode) => actCaseOptions(pkg, tc, mode, o),
    check: (tc: TestCase, run: CaseRun, mode: CaseMode) => actCheck(pkg, tc, run, mode),
  };
}

/** Accessible names of the recipe's commit targets (what must never be clicked in a dry or declined run). */
export function commitNames(pkg: RecipePackage): string[] {
  const names = targetNames(pkg);
  return Object.entries(pkg.recipe.targets ?? {}).filter(([, t]) => t.commit).flatMap(([k]) => names[k] ?? []);
}

/** True when any act step or sub-step clicks a commit target. */
export function hasCommitStep(pkg: RecipePackage): boolean {
  const targets = pkg.recipe.targets ?? {};
  return pkg.recipe.steps.filter(isActStep).flatMap((s) => [s, ...subStepsOf(s)]).some((s) => !!s.target && !!targets[s.target]?.commit);
}

/** Runs one case in an act world; `o.world` tunes the world, the rest are runCase options. */
export async function runActCase(
  pkg: RecipePackage, tc: TestCase, o: Partial<CaseOptions> & { mode: CaseMode; world?: ActWorldOptions },
): Promise<CaseRun & { world: ActWorld }> {
  const { world: wo, ...rest } = o;
  const base = actCaseOptions(pkg, tc, o.mode, wo);
  const run = await runCase(pkg, tc, { ...base, ...rest, ctx: { ...base.ctx, ...rest.ctx } });
  return { ...run, world: worldOf(run) };
}

/**
 * Generic act tests (call inside `extra`): the binding file covers every target; commits ask first and a
 * declined (or, unattended, unapproved) commit changes nothing; and re-locating never leaves the device
 * without consent.
 */
export function actTests(pkg: RecipePackage, o: { fill?: Fill } = {}): void {
  const { recipe } = pkg;
  const fill = o.fill ? { fill: o.fill } : {};
  const firstV1 = pkg.cases.find((c) => c.kind === 'act' && (c.layout ?? 'v1') === 'v1' && c.deviceAvailable !== false && (c.expected?.$status ?? 'ok') === 'ok');
  const firstV2 = pkg.cases.find((c) => c.kind === 'act' && c.layout === 'v2' && (c.expected?.$status ?? 'ok') === 'ok');

  it('act: every target has a v1 spot, and its locator finds exactly that element at L0', async () => {
    for (const def of (recipe.setup?.bindings ?? []).filter((d) => d.kind === 'targets')) {
      const spots = pkg.targetSpots[def.id] ?? {};
      expect(Object.keys(spots).sort(), `bindings/${def.id}.targets.json`).toEqual([...(def.targets ?? [])].sort());
      const b = targetsBinding(pkg, def.id);
      const tabs = new FakeTabDriver({ layout: 'v1' });
      for (const [key, s] of Object.entries(spots)) {
        const { tabId } = await tabs.open(DEMO_ORIGIN + s.page, { background: true });
        const hs = await tabs.query(tabId, b.locators![key]!.locator);
        expect(hs.map((h) => h.fingerprint.name), key).toEqual([hs[0]?.fingerprint.name ?? 'none']);
        expect(s.names, key).toContain(hs[0]!.fingerprint.name);
      }
    }
  });

  if (firstV1 && hasCommitStep(pkg)) {
    if (runModeOf(recipe) === 'foreground') {
      it('act: not a dry run, the commit asks first; declined → CONFIRM_DECLINED and nothing is committed', async () => {
        const run = await runActCase(pkg, firstV1, { ...fill, mode: 'L1', dryRun: false, confirm: false });
        expect(run.result).toMatchObject({ status: 'stopped', error: { code: 'CONFIRM_DECLINED' } });
        expect(run.host.confirms.length).toBeGreaterThanOrEqual(1);
        expect(run.host.confirms.at(-1)).toMatchObject({ risk: 'commit' });
        const done = run.world.tabs.actions.map((a) => a.name);
        for (const n of commitNames(pkg)) expect(done).not.toContain(n);
      });
    } else {
      it('act: unattended, the commit pauses for approval in the inbox and nothing is committed', async () => {
        const run = await runActCase(pkg, firstV1, { ...fill, mode: 'L1', dryRun: false });
        expect(run.result).toMatchObject({ status: 'paused', error: { code: 'PAUSED' } });
        expect(run.host.inboxItems.filter((i) => i.kind === 'approval')).toHaveLength(1);
        const done = run.world.tabs.actions.map((a) => a.name);
        for (const n of commitNames(pkg)) expect(done).not.toContain(n);
      });
    }
  }

  if (firstV2 && recipe.permissions.includes('cloud.ai')) {
    it('act: v2 with on-device AI unavailable and re-locate consent declined, nothing leaves the device', async () => {
      const run = await runActCase(pkg, firstV2, { ...fill, mode: 'L2', world: { relocateConsent: 'ask', relocateAnswer: false } });
      expect(run.result).toMatchObject({ status: 'failed', error: { code: 'TARGET_NOT_FOUND' } });
      expect(run.world.cloud.calls).toHaveLength(0);
      expect(run.world.relocateAsks).toHaveLength(runModeOf(recipe) === 'foreground' ? 1 : 0);
      expect(run.ctx.ledger.entries.some((e) => e.leftDevice && e.kind.startsWith('act.'))).toBe(false);
    });
  }
}
