// Runtime interfaces (LLD §4.1). Everything a run touches comes in through RunContext, so every seam has a fake.
import type { Policy } from '@once/ai';
import type {
  AIStep, Binding, Fingerprint, ImageRef, Json, Level, Locator, OnceError, PRESS_KEYS, Recipe, Result, Risk, Role, Step,
  TemplateScope,
} from '@once/spec';
import type { LedgerEntry, LedgerSink } from './ledger';

export type RunMode = 'foreground' | 'background' | 'debug' | 'test';

export interface RunContext {
  runId: string;
  mode: RunMode;
  dryRun: boolean;                     // commit actions are skipped and recorded
  recipe: Recipe; inputs: Record<string, Json>;
  bindings: Record<string, Binding>;   // by binding id
  ai: Router; locate: LocatorEngine;
  host: HostAdapter; tabs: TabDriver;
  ledger: LedgerSink; state: RunStateStore;
  policy: () => Policy; now: () => number; signal: AbortSignal;
  hooks?: DebugHooks;                  // debug mode only
  /** The page URL for page_visit runs (`{{trigger.url}}`). */
  triggerUrl?: string;
  /** Eval and test builds (VITE_ALLOW_LOCALHOST=1): loopback URLs pass validation and fetch. */
  allowLocalhost?: boolean;
  /** Called once when a run ends ok, failed or stopped (not paused, queued or in test mode). Counts only. */
  receipt?: (r: RunReceipt) => Promise<void>;
  /**
   * Per-run step executors by kind, checked before the global registry (registry.ts). This is how a run
   * gets the act executor without a global registration (tests, eval); AI kinds always go through `ai`.
   */
  executors?: Readonly<Partial<Record<string, StepHandler>>>;
}

/** The `reportRun` payload (LLD §14.3): counts only, never content. */
export interface RunReceipt { recipeId: string; version: string; ok: boolean; levels: { L0: number; L1: number; L2: number }; ms: number }

export interface RunResult {
  runId: string;
  status: 'ok' | 'stopped' | 'failed' | 'queued' | 'paused';
  error?: OnceError; outputs: Record<string, Json>;
  calls: { L1: number; L2: number }; levels: Record<string, Level | 'code'>;
  staleBindings: string[]; ms: number;
}

// ---- Step results ---------------------------------------------------------

/** Ledger facts a step executor reports along with its result; the runner fills in the rest. */
export type StepMeta = Partial<Pick<LedgerEntry,
  'attempt' | 'reason' | 'verdict' | 'failedChecks' | 'risk' | 'detectedCommit' | 'dryRun' | 'target' | 'located'
  | 'leftDevice' | 'sentPreview' | 'screenshotId' | 'inputChars'>> & {
  level?: Level | 'code';
  /** Exact model calls made, when the executor knows them (otherwise estimated from level and attempt). */
  calls?: { L1: number; L2: number };
};
export type StepResult = Result<Json> & StepMeta;

/** What a step handler gets besides its resolved params. */
export interface StepEnv {
  ctx: RunContext;
  step: Step;
  scope: TemplateScope;
  signal: AbortSignal;
  stepIndex: number;
  item?: number;
  outputs: Readonly<Record<string, Json>>;
  /** The run's tab, shared by act steps (act.open sets it). */
  tab: { id?: number };
  /** True for the first step of a run resumed with an approval (the paused commit step). */
  approved: boolean;
  /** Outputs of this step's earlier forEach items, saved if the run pauses here. */
  collected?: readonly Json[];
  /** Only on the first execution of a resumed run: what was approved and where an act.sequence continues. */
  resume?: ResumePoint;
}

/** The commit a paused run waits on. An inbox approval covers this op and no other. */
export interface PausedOp { label: string; summary: string }

/** Where inside a step a resumed act.sequence continues, and the approved op. */
export interface ResumePoint { approval?: PausedOp; subStep?: number; subOutputs?: Json[] }

/** Where inside its step a run paused (LLD §4.2): the forEach item and act.sequence sub-step, with their outputs so far. */
export interface PausePoint extends ResumePoint { item?: number; collected?: Json[] }

/** Executes one step kind. Code kinds are built in; act kinds are added with `registerStep` (registry.ts). */
export type StepHandler = (params: Record<string, Json>, env: StepEnv) => Promise<StepResult>;

/** What the router sees: the run context plus a resolver for `step.compile.source` against the run's outputs. */
export type AIRunContext = RunContext & { resolve: (template: string) => string };

/** Resolved values the router can't get from the step itself. */
export interface AIStepEnv { image?: ImageRef }

/**
 * AI step execution (LLD §5.1). `createRouter` from @once/ai fits this structurally (its RouterCtx is a
 * subset of AIRunContext). L0 compile is handled there.
 */
export interface Router {
  runStep(step: AIStep, input: string, ctx: AIRunContext, env?: AIStepEnv): Promise<Result<Json> & StepMeta>;
}

// ---- Locator engine (LLD §7.1, implemented in act/resolve-target.ts) -------

export interface Located { handles: ElementHandle[]; level: Level; score: number; name: string }
export interface LocatorEngine {
  resolve(targetKey: string, ctx: RunContext, tabId: number): Promise<Result<Located>>;
}

// ---- Host ------------------------------------------------------------------

export interface PageContent { text: string; html: string; title: string; url: string }
/** `url` is where the fetch ended after redirects, when the host knows it (the fetch step re-checks its host). */
export interface FetchedPage { text: string; html: string; title: string; status: number; url?: string }
export interface TabInfo { id: number; title: string; url: string; lastAccessed: number }

export type InboxKind = 'approval' | 'heal' | 'sign_in' | 'queued_step' | 'pending_ai' | 'info';
/** `expiresAt`: an approval lapses after approval_ttl_hours. `screenshotId`: the page when the run stopped. */
export interface InboxItemInput {
  kind: InboxKind; recipeId: string; runId?: string; title: string; body: string; action?: Json;
  expiresAt?: number; screenshotId?: string;
}

/** A confirm dialog: what will happen, in plain words. */
export interface ConfirmRequest {
  runId: string; recipeId: string; stepId: string; kind: string;
  summary: string;
  preview?: string;
  risk?: Risk;
  target?: string;
  screenshotId?: string;
}

export interface HostAdapter {
  readPage(selector?: string): Promise<PageContent>;
  readSelection(): Promise<{ text: string }>;
  fetchPage(url: string): Promise<FetchedPage>;
  store: { get(k: string): Promise<Json | undefined>; set(k: string, v: Json): Promise<void> };
  notify(n: { title: string; body: string; url?: string }): Promise<void>;
  inbox(item: InboxItemInput): Promise<string>;
  show(content: string | Json): Promise<void>;
  confirm(req: ConfirmRequest): Promise<boolean>;          // foreground/debug: dialog; background: never called
  download(file: { name: string; mime: string; data: string }): Promise<void>;
  copy(text: string): Promise<void>;
  listTabs(scope: 'current' | 'all'): Promise<TabInfo[]>;
  closeTabs(ids: number[]): Promise<void>;
  /** The visible tab as an image (code.capture_tab); null when there is none. */
  captureTab(): Promise<ImageRef | null>;
  online(): boolean;
}

// ---- Tabs (LLD §4.1, §4.6, §11.3) ----------------------------------------

export interface Candidate {
  cid: string; role: Role; name: string; text: string; label?: string;
  region: Fingerprint['region']; near: string; kind: 'interactive' | 'value';
}
export interface Outline { url: string; title: string; candidates: Candidate[]; truncated: boolean; estTokens: number }

/** A content-script-local element id (`h_<n>`) with the element's fingerprint. */
export interface ElementHandle { id: string; fingerprint: Fingerprint }

export type PressKey = (typeof PRESS_KEYS)[number];
export type ActAction =
  | { type: 'click' }
  | { type: 'type'; text: string; clear?: boolean; submit?: boolean }
  | { type: 'select'; option: string }
  | { type: 'check'; checked: boolean }
  | { type: 'press'; key: PressKey }
  | { type: 'scroll'; to: 'top' | 'bottom' | 'target' };

export type WaitCond =
  | { state: 'visible' | 'hidden'; locator: Locator }
  | { state: 'url'; pattern: string }
  | { state: 'text'; text: string }
  | { state: 'stable'; quietMs: number };

export interface TabDriver {
  open(url: string, opts: { background: boolean; reuseTabId?: number }): Promise<{ tabId: number }>;
  navigate(tabId: number, url: string): Promise<void>;
  url(tabId: number): Promise<string>;
  outline(tabId: number, kind: 'interactive' | 'fields', opts?: { maxCandidates?: number }): Promise<Outline>;
  query(tabId: number, loc: Locator): Promise<ElementHandle[]>;
  fingerprintOf(tabId: number, cid: string): Promise<{ handle: ElementHandle; fingerprint: Fingerprint; locator: Locator }>;
  act(tabId: number, h: ElementHandle, a: ActAction): Promise<Result<void>>;
  waitFor(tabId: number, cond: WaitCond, timeoutMs: number): Promise<Result<void>>;
  readText(tabId: number, h: ElementHandle | { css: string }, as: 'text' | 'value' | 'list'): Promise<Json>;
  highlight(tabId: number, h: ElementHandle | null, label?: string): Promise<void>;
  /** The element's own form (closest('form')), or null. Optional: without it, run-time risk checks Enter page-wide. */
  closestForm?(tabId: number, h: ElementHandle): Promise<ElementHandle | null>;
  screenshot(tabId: number): Promise<ImageRef | null>;
  html(tabId: number): Promise<string>;
  close(tabId: number): Promise<void>;
  driver: 'dom' | 'cdp';
}

// ---- Run state and debugging ------------------------------------------------

/** Storage key `runs:<runId>`: a paused run waiting for approval (LLD §4.2). */
export interface RunState extends PausePoint {
  runId: string; recipeId: string;
  stepIndex: number; outputs: Record<string, Json>;
  inputs: Record<string, Json>;
  tabId?: number; pausedAt: number;
}
export interface RunStateStore {
  get(runId: string): Promise<RunState | undefined>;
  set(state: RunState): Promise<void>;
  delete(runId: string): Promise<void>;
}

/** Where `runRecipe` starts when it continues a paused run (used by resumeRun). */
export interface RunStart extends PausePoint { stepIndex: number; outputs: Record<string, Json>; tabId?: number; approved?: boolean }

export interface DebugHooks {
  beforeStep(step: Step, item: Json | undefined): Promise<void>;   // waits for STEP/CONTINUE, honors breakpoints
  afterStep(step: Step, r: StepResult, entry: LedgerEntry): Promise<void>;
}
