// Studio step debugger (card D11, LLD §11.9). Runs a recipe in mode 'debug' in a visible tab with DebugHooks:
// breakpoints, Step / Continue / Pause / Stop, a highlight on the current target, a screenshot after each act step,
// and on failure: re-locate with Nano or cloud, edit target, retry, skip. Dry run is on unless the creator turns it off.
// The run lives in the side panel and the hooks are in-process closures, so no DEBUG / DEBUG_EVENT messages are needed
// (a debug run never outlives the panel that shows it).
import { buildPickPrompt, createRouter, decideConsent, PickSchema, readPicks, verifier } from '@once/ai';
import {
  applyRules, parseHtml, runRecipe, type ConfirmRequest, type HostAdapter, type LedgerEntry, type RunContext,
  type RunResult, type RunStart, type RunState, type TabDriver,
} from '@once/runtime';
import { roleCompatible } from '@once/runtime/act/fingerprint';
import { FakeHost } from '@once/runtime/testing/fake-host';
import {
  err, isActStep, ok, validateRecipe, type ActStep, type Binding, type Json, type OnceError, type Recipe, type Result, type Step,
} from '@once/spec';
import { locatorFor, type BenchEnv, type Driver } from './studio-test-runner';

export type DebugStatus = 'idle' | 'running' | 'paused' | 'failed' | 'done' | 'stopped';

export interface DebugView {
  status: DebugStatus;
  /** The step the run is at (paused before it, or running it). */
  current?: { stepId: string; index: number; item?: Json };
  breakpoints: string[];
  dryRun: boolean;
  driver: Driver;
  entries: LedgerEntry[];
  /** Last output per step id. */
  values: Record<string, Json>;
  /** Screenshot id per ledger entry index (IndexedDB, local only). */
  screenshots: Record<number, string>;
  failure?: { stepId: string; index: number; error: OnceError; target?: string };
  /** Plain-words outcome of the last re-locate, edit or problem. */
  note?: string;
  result?: RunResult;
  tabId?: number;
}

export interface DebugEnv extends BenchEnv {
  /** The panel's confirm dialog: commit steps still ask when dry run is off. */
  confirm: (req: ConfirmRequest) => Promise<boolean>;
  /** The host for code steps (the side panel's HostAdapter); defaults to an in-memory one whose confirm asks. */
  host?: HostAdapter;
  onBindings?: (b: Record<string, Binding>) => Promise<void>;
  onRecipe?: (r: Recipe) => Promise<void>;
}

export interface DebugOpts {
  recipe: Recipe;
  inputs: Record<string, Json>;
  bindings: Record<string, Binding>;
  env: DebugEnv;
  breakpoints?: string[];
  dryRun?: boolean;
  driver?: Driver;
}

/** Thrown from beforeStep when the creator presses Stop, so the paused step never executes. */
class Stopped extends Error {}

const noTabs: TabDriver = new Proxy({ driver: 'dom' } as TabDriver, {
  get: (t, k) => (k in t ? t[k as keyof TabDriver] : () => Promise.reject(new Error('the tab driver is not available in this build'))),
});

class PanelHost extends FakeHost {
  constructor(confirm: (req: ConfirmRequest) => Promise<boolean>) {
    super();
    this.confirm = async (req) => { this.confirms.push(req); return confirm(req); };
  }
}

export class DebugSession {
  private view: DebugView;
  private readonly listeners = new Set<() => void>();
  private recipe: Recipe;
  private readonly bindings: Record<string, Binding>;
  private release?: () => void;
  private stepping = true;
  private pauseAsked = false;
  private noPauseOnce = false;
  private stopAsked = false;
  private ac?: AbortController;
  private tabs?: TabDriver & { last?: number };
  private n = 0;

  constructor(private readonly o: DebugOpts) {
    this.recipe = o.recipe;
    this.bindings = structuredClone(o.bindings);
    this.view = {
      status: 'idle', breakpoints: o.breakpoints ?? [], dryRun: o.dryRun ?? true, driver: o.driver ?? 'dom',
      entries: [], values: {}, screenshots: {},
    };
  }

  get(): DebugView { return this.view; }
  currentRecipe(): Recipe { return this.recipe; }
  currentBindings(): Record<string, Binding> { return this.bindings; }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<DebugView>) {
    this.view = { ...this.view, ...patch };
    for (const fn of this.listeners) fn();
  }

  private get busy() { return this.view.status === 'running' || this.view.status === 'paused'; }

  toggleBreakpoint(stepId: string) {
    const bp = this.view.breakpoints;
    this.set({ breakpoints: bp.includes(stepId) ? bp.filter((b) => b !== stepId) : [...bp, stepId] });
  }

  /** Takes effect on the next start, retry or skip; never in the middle of a step. */
  setDryRun(dryRun: boolean) { if (!this.busy) this.set({ dryRun }); }

  setDriver(driver: Driver) {
    if (this.busy || driver === this.view.driver) return;
    this.tabs = undefined;
    this.set({ driver });
  }

  /** Starts from the first step: `stepping` pauses before it, otherwise it runs to the next breakpoint. */
  start(stepping: boolean): Promise<void> {
    if (this.busy) return Promise.resolve();
    this.stepping = stepping;
    this.set({ entries: [], values: {}, screenshots: {}, failure: undefined, note: undefined, result: undefined, current: undefined });
    return this.runFrom(undefined);
  }

  step() { this.resume(true); }
  continue() { this.resume(false); }
  pause() { if (this.view.status === 'running') this.pauseAsked = true; }

  stop() {
    if (!this.busy) return;
    this.stopAsked = true;
    this.ac?.abort();
    this.release?.();
  }

  private resume(stepping: boolean) {
    if (this.view.status !== 'paused') return;
    this.stepping = stepping;
    this.set({ status: 'running' });
    this.release?.();
  }

  /** Runs the failed step again (after a re-locate or an edit). */
  retry(): Promise<void> {
    const f = this.view.failure;
    if (this.view.status !== 'failed' || !f) return Promise.resolve();
    this.noPauseOnce = true;
    return this.runFrom({ stepIndex: f.index, outputs: { ...this.view.result?.outputs }, tabId: this.tabs?.last ?? this.view.tabId });
  }

  /** Skips the failed step: its output is null and the run goes on with the next one. */
  skip(): Promise<void> {
    const f = this.view.failure;
    if (this.view.status !== 'failed' || !f) return Promise.resolve();
    return this.runFrom({ stepIndex: f.index + 1, outputs: { ...this.view.result?.outputs, [f.stepId]: null }, tabId: this.tabs?.last ?? this.view.tabId });
  }

  /** Changes a target's description (the creator's "Edit target"); the draft is saved through onRecipe. */
  async editTarget(key: string, description: string): Promise<Result<Recipe, string>> {
    if (this.busy) return err('Stop or wait for the run before editing.');
    const t = this.recipe.targets?.[key];
    if (!t) return err(`There is no target "${key}".`);
    const next = { ...this.recipe, targets: { ...this.recipe.targets, [key]: { ...t, description } } };
    const v = validateRecipe(next, { allowLocalhost: this.o.env.allowLocalhost === true });
    if (!v.ok) return err(v.error.map((i) => `${i.path}: ${i.message}`).join('; '));
    this.recipe = v.value;
    await this.o.env.onRecipe?.(v.value);
    this.set({ note: `Target "${key}" updated. Retry the step to try it.` });
    return ok(v.value);
  }

  /**
   * Finds the failed step's target again on the current page with Nano (L1) or cloud (L2), highlights it and
   * saves the new locator in the creator binding. Cloud asks consent (purpose 'relocate') and uses build quota.
   */
  async relocate(level: 'L1' | 'L2'): Promise<Result<string, string>> {
    const { env } = this.o;
    const note = (m: string): Result<string, string> => { this.set({ note: m }); return err(m); };
    const f = this.view.failure;
    if (this.view.status !== 'failed' || !f) return note('Re-locate works on a failed step.');
    const step = this.recipe.steps[f.index];
    const key = f.target ?? (step && isActStep(step) ? step.target : undefined);
    const t = key ? this.recipe.targets?.[key] : undefined;
    const tabId = this.tabs?.last ?? this.view.tabId;
    if (!key || !t) return note('This step has no target to re-locate.');
    if (!this.tabs || tabId === undefined) return note('There is no open tab to look in.');
    try {
      const outline = await this.tabs.outline(tabId, 'interactive');
      const prev = this.bindings[t.binding]?.locators?.[key]?.fingerprint;
      const prompt = buildPickPrompt({
        outline,
        items: [{ key, description: t.description, ...(t.role ? { role: t.role } : {}), ...(prev ? { previous: { name: prev.name, role: prev.role, near: prev.near } } : {}) }],
      });
      const client = level === 'L1' ? env.device : env.cloud;
      if (!(await client.available())) return note(level === 'L1' ? 'On-device AI (Nano) is not available here.' : 'Cloud AI is not available here.');
      if (level === 'L1' && prompt.estTokens > env.policy().deviceTokenLimit) return note('The page is too big for on-device AI; try cloud.');
      if (level === 'L2') {
        if (!(await env.quota.allow('build'))) return note('You have used today\'s build limit.');
        const yes = await decideConsent(
          { purpose: 'relocate', recipeId: this.recipe.id, stepId: f.stepId, preview: prompt.userText, reason: `Find "${t.description}" on the changed page` },
          { store: env.consent.store, background: false, ask: env.consent.ask },
        );
        if (!yes) return note('Not sent: you declined cloud AI.');
        await env.quota.spend('build');
      }
      const r = await client.generate(prompt, PickSchema, { temperature: 0 });
      if (!r.ok) return note(`The model could not answer: ${r.error.message}`);
      const picks = readPicks(r.value.json, outline, [key]);
      const cid = picks.ok ? picks.value[key] : 'none';
      if (!cid || cid === 'none') return note(`Nothing on the page fits "${t.description}".`);
      const found = await this.tabs.fingerprintOf(tabId, cid);
      if (!roleCompatible(t.role, found.fingerprint.role)) return note(`The model picked a ${found.fingerprint.role}, not a ${t.role}.`);
      const who = level === 'L1' ? 'Nano' : 'cloud';
      await this.tabs.highlight(tabId, found.handle, `${key} (found with ${who})`);
      const now = (env.now ?? Date.now)();
      const b: Binding = this.bindings[t.binding] ?? {
        recipeId: this.recipe.id, recipeVersion: this.recipe.version, bindingId: t.binding, url: outline.url,
        createdAt: now, createdBy: level, tested: { at: now, pageHash: '' }, status: 'ok', staleCount: 0,
      };
      this.bindings[t.binding] = { ...b, locators: { ...b.locators, [key]: { locator: found.locator, fingerprint: found.fingerprint } }, status: 'ok', staleCount: 0 };
      await env.onBindings?.(this.bindings);
      const msg = `Found "${found.fingerprint.name}" with ${who}. Retry to continue.`;
      this.set({ note: msg });
      return ok(msg);
    } catch (e) {
      return note(`Re-locate failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private async tabsFor(): Promise<TabDriver & { last?: number }> {
    if (this.tabs) return this.tabs;
    const d = await this.o.env.tabs?.(this.view.driver);
    if (!d) return noTabs;
    const t = Object.create(d) as TabDriver & { last?: number };
    t.open = async (url, opts) => {
      const r = await d.open(url, { ...opts, background: false });   // debug runs in a visible tab
      t.last = r.tabId;
      this.set({ tabId: r.tabId });
      return r;
    };
    this.tabs = t;
    return t;
  }

  private async highlightTarget(step: Step) {
    const key = isActStep(step) ? (step as ActStep).target : undefined;
    const t = key ? this.recipe.targets?.[key] : undefined;
    const entry = t ? this.bindings[t.binding]?.locators?.[key!] : undefined;
    const tabId = this.tabs?.last ?? this.view.tabId;
    if (!this.tabs || !entry || tabId === undefined) return;
    try {
      const [h] = await this.tabs.query(tabId, entry.locator);
      if (h) await this.tabs.highlight(tabId, h, `${step.id}: ${key}`);
    } catch { /* a highlight is a hint; the step itself reports real problems */ }
  }

  private async runFrom(start: RunStart | undefined): Promise<void> {
    const { env } = this.o;
    this.stopAsked = false;
    this.pauseAsked = false;
    this.ac = new AbortController();
    this.set({ status: 'running', failure: undefined, note: undefined });
    const tabs = await this.tabsFor();
    const states = new Map<string, RunState>();
    const indexOf = (id: string) => this.recipe.steps.findIndex((s) => s.id === id);
    const ctx: RunContext = {
      runId: `debug_${this.recipe.id}_${++this.n}`, mode: 'debug', dryRun: this.view.dryRun, recipe: this.recipe, inputs: this.o.inputs,
      bindings: this.bindings,
      ai: createRouter({
        device: env.device, cloud: env.cloud, verifier, policy: env.policy, consent: env.consent, online: () => true,
        quota: env.quota, queue: async () => {}, rules: { apply: applyRules, parseDoc: parseHtml },
      }),
      locate: locatorFor(env, env.device),
      ...(env.executors ? { executors: env.executors } : {}),
      host: env.host ?? new PanelHost(env.confirm),
      tabs,
      ledger: { write: async (e) => { this.set({ entries: [...this.view.entries, e] }); } },
      state: { get: async (id) => states.get(id), set: async (s) => void states.set(s.runId, s), delete: async (id) => void states.delete(id) },
      policy: env.policy, now: env.now ?? Date.now, signal: this.ac.signal, allowLocalhost: env.allowLocalhost === true,
      hooks: {
        beforeStep: async (step, item) => {
          if (this.stopAsked) throw new Stopped();
          this.set({ current: { stepId: step.id, index: indexOf(step.id), ...(item === undefined ? {} : { item }) } });
          await this.highlightTarget(step);
          const pause = !this.noPauseOnce && (this.stepping || this.pauseAsked || this.view.breakpoints.includes(step.id));
          this.noPauseOnce = false;
          if (pause) {
            this.pauseAsked = false;
            this.set({ status: 'paused' });
            await new Promise<void>((done) => { this.release = done; });
            this.release = undefined;
            if (this.stopAsked) throw new Stopped();
          }
        },
        afterStep: async (step, r, entry) => {
          const at = this.view.entries.lastIndexOf(entry);
          const patch: Partial<DebugView> = r.ok ? { values: { ...this.view.values, [step.id]: r.value } } : {};
          const tabId = this.tabs?.last;
          let shot = entry.screenshotId;
          if (!shot && isActStep(step) && this.tabs && tabId !== undefined && env.screens) {
            const img = await this.tabs.screenshot(tabId).catch(() => null);
            if (img) shot = await env.screens.put(img).catch(() => undefined);
          }
          if (shot && at >= 0) patch.screenshots = { ...this.view.screenshots, [at]: shot };
          this.set(patch);
        },
      },
    };

    let result: RunResult;
    try {
      result = await runRecipe(ctx, start);
    } catch (e) {
      if (e instanceof Stopped) { this.set({ status: 'stopped', current: undefined }); return; }
      this.set({ status: 'failed', note: `The run crashed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }
    if (this.stopAsked) { this.set({ status: 'stopped', result, current: undefined }); return; }
    if (result.status === 'failed' || result.status === 'stopped') {
      const stepId = result.error?.stepId ?? this.view.current?.stepId ?? '';
      const last = [...this.view.entries].reverse().find((e) => e.stepId === stepId);
      this.set({
        status: 'failed', result,
        failure: { stepId, index: indexOf(stepId), error: result.error ?? { code: 'STEP_FAILED', message: 'failed' }, ...(last?.target ? { target: last.target } : {}) },
      });
      return;
    }
    this.set({ status: 'done', result, current: undefined });
  }
}
