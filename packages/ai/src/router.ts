// Router for AI steps (LLD §5): L0 rules → L1 Nano (twice) → L2 cloud, each answer checked by the verifier.
// Cloud needs the recipe's cloud.ai permission, policy, network, quota and consent, in that order.
import { err, ok, onceError, type AIStep, type Binding, type ErrorCode, type ImageRef, type Json, type Level, type OnceError, type Recipe, type Result, type Rule } from '@once/spec';
import type { AIClient, BuiltPrompt, GenerateOpts } from './client';
import { decideConsent, ledgerPreview, type ConsentAnswer, type ConsentRequest, type ConsentStore, type QueuedStep } from './consent';
import { detectLang } from './lang';
import type { Policy } from './policy';
import { buildPrompt } from './prompt';
import type { QuotaStore } from './quota';
import type { Failure, Verdict, Verifier } from './verifier';

/** L0 rule engine, injected so @once/ai does not depend on @once/runtime (`applyRules`, LLD §4.5). */
export interface RulesEngine {
  apply(html: string, rules: Rule[], parseDoc: (html: string) => Document): Result<Record<string, Json>, unknown>;
  parseDoc: (html: string) => Document;
}

export interface RouterDeps {
  device: AIClient;
  cloud: AIClient;
  verifier: Verifier;
  policy: () => Policy;
  /** Stored choice per recipe and purpose, and the foreground dialog. Background runs never call `ask`. */
  consent: { store: ConsentStore; ask: (req: ConsentRequest) => Promise<ConsentAnswer> };
  online: () => boolean;
  quota: QuotaStore;
  /** Inbox `queued_step`: waiting for the network, or for consent in a background run. */
  queue: (item: QueuedStep) => Promise<void>;
  rules: RulesEngine;
  /** Persists a binding after the router bumps its staleCount (storage key `bindings`). */
  onStale?: (b: Binding) => Promise<void>;
}

/** The part of the runtime's RunContext the router reads. A RunContext plus `resolve` fits. */
export interface RouterCtx {
  runId: string;
  mode: 'foreground' | 'background' | 'debug' | 'test';
  recipe: Pick<Recipe, 'id' | 'permissions' | 'cloud'>;
  bindings: Record<string, Binding>;
  /** Resolves `step.compile.source` (e.g. `{{steps.page.html}}`) against the run's outputs. */
  resolve: (template: string) => string;
  now?: () => number;
  signal?: AbortSignal;
}

/** What the runner needs for the ledger entry (LLD §4.3). `attempt`: 0 rules, 1 device, 2 device retry, 3 cloud. */
export interface RouteInfo {
  level?: Level;
  attempt?: number;
  reason: string;
  calls: { L1: number; L2: number };
  leftDevice: boolean;
  /** Ledger copy of the user data sent: the first 500 chars, labeled when cut (`ledgerPreview`). */
  sentPreview?: string;
  verdict?: 'pass' | 'fail';
  failedChecks?: string[];
  /** Set when the L0 binding failed this run (its staleCount went up). */
  staleBinding?: string;
}
export type StepOutcome = Result<Json> & RouteInfo;

/** Per-step extras the runner resolves: the image an image step reads (`code.capture_tab`, LLD §5). */
export interface RouterStepEnv { image?: ImageRef }

export interface Router { runStep(step: AIStep, input: string, ctx: RouterCtx, env?: RouterStepEnv): Promise<StepOutcome> }

export function createRouter(deps: RouterDeps): Router {
  return { runStep: (step, input, ctx, env) => route(deps, step, input, ctx, env) };
}

async function route(deps: RouterDeps, step: AIStep, input: string, ctx: RouterCtx, env: RouterStepEnv = {}): Promise<StepOutcome> {
  const genOpts = (): GenerateOpts => ({ ...(ctx.signal && { signal: ctx.signal }), ...(env.image && { image: env.image }) });
  const policy = deps.policy();
  const info: RouteInfo = { reason: '', calls: { L1: 0, L2: 0 }, leftDevice: false };
  const reasons: string[] = [];
  // A failure after model calls still names the level it reached (device retry is attempt 2, cloud 3).
  const reached = (): Partial<RouteInfo> =>
    info.calls.L2 ? { level: 'L2', attempt: 3 } : info.calls.L1 ? { level: 'L1', attempt: Math.min(info.calls.L1, 2) } : {};
  const done = (r: Result<Json>, more: Partial<RouteInfo> = {}): StepOutcome =>
    ({ ...r, ...info, ...reached(), ...more, reason: reasons.join(' → ') });
  const fail = (code: ErrorCode, message: string, more: Partial<RouteInfo> = {}, detail?: unknown): StepOutcome =>
    done(err(onceError(code, message, { stepId: step.id, ...(detail !== undefined && { detail }) })), more);
  const failVerdict = (v: Verdict, more: Partial<RouteInfo>): StepOutcome =>
    fail('VERIFY_FAILED', `answer failed checks: ${describe(v.failures)}`, { ...more, ...verdictInfo(v) });

  if (policy.killSwitch.includes(ctx.recipe.id)) {
    reasons.push('recipe disabled by kill switch');
    return fail('DISABLED', `recipe ${ctx.recipe.id} is disabled`);
  }

  // ---- L0: compiled rules ----
  const b = step.compile ? ctx.bindings[step.compile.binding] : undefined;
  if (step.compile && b?.status === 'ok' && b.rules?.length) {
    const out = deps.rules.apply(ctx.resolve(step.compile.source), b.rules, deps.rules.parseDoc);
    if (out.ok) {
      const v = deps.verifier.verify(out.value, step, input);
      if (v.pass) {
        reasons.push('binding rules passed');
        return done(ok(out.value), { level: 'L0', attempt: 0, ...verdictInfo(v) });
      }
      reasons.push(`binding rule failed (${describe(v.failures)})`);
    } else {
      reasons.push(`binding rule failed (${ruleError(out.error)})`);
    }
    b.staleCount++;
    if (b.staleCount >= policy.healAfterFailures) b.status = 'stale';
    info.staleBinding = b.bindingId;
    await deps.onStale?.(b);
  }

  const prompt = buildPrompt(step, input, { maxInputChars: policy.deviceInputChars });
  const cloudAllowed = step.route !== 'local_only' && ctx.recipe.permissions.includes('cloud.ai')
    && ctx.recipe.cloud?.allow !== false && policy.cloudEnabled && deps.online();
  // Without a real cloud config there is nothing to consent to: never show the dialog for a call that can't happen.
  const cloudReady = cloudAllowed && await deps.cloud.available();
  const quotaOk = cloudReady && await deps.quota.allow('run');
  const canCloud = cloudReady && quotaOk;

  const queue = async (why: string, detail?: unknown): Promise<StepOutcome> => {
    await deps.queue({ runId: ctx.runId, recipeId: ctx.recipe.id, stepId: step.id, input, reason: why, at: (ctx.now ?? Date.now)() });
    reasons.push('queued');
    return fail('OFFLINE_QUEUED', `${why}; queued to the inbox`, {}, detail);
  };
  const offline = () => queue(`offline: ${reasons.join(' → ') || 'cloud needed'}`);
  const noCloud = (): StepOutcome => {
    if (!cloudAllowed) return fail('CLOUD_UNAVAILABLE', 'cloud AI is not allowed for this step');
    if (cloudReady) return fail('QUOTA_REACHED', 'daily cloud AI limit reached');
    const why = deps.cloud.reason ?? 'it needs a real Firebase config';
    reasons.push('cloud AI is not available');
    return fail('CLOUD_UNAVAILABLE', `cloud AI is not available: ${why}`);
  };

  const cloudPath = async (why: string): Promise<StepOutcome> => {
    reasons.push(why);
    // The dialog shows all of the user data the cloud will get (repo hard rule); only the ledger copy is cut.
    const req: ConsentRequest = { purpose: 'run', recipeId: ctx.recipe.id, stepId: step.id, preview: prompt.userText, reason: why };
    const background = ctx.mode === 'background';
    if (background && await deps.consent.store.get(ctx.recipe.id, 'run') === 'ask') {
      // Nobody can answer a dialog now: the step waits in the inbox instead (case 17).
      return queue(`needs consent for cloud AI: ${why}`, { queued: 'consent' });
    }
    if (!await decideConsent(req, { ...deps.consent, background })) {
      reasons.push('consent declined');
      return fail('CONSENT_DECLINED', 'cloud AI was not allowed for this recipe');
    }
    await deps.quota.spend('run');
    info.calls.L2++;
    info.leftDevice = true;
    info.sentPreview = ledgerPreview(req.preview);
    const r = await deps.cloud.generate(prompt, step.output, genOpts());
    if (!r.ok && r.error.code !== 'TIMEOUT') {
      reasons.push(`cloud error (${r.error.code})`);
      return done(err({ ...r.error, stepId: step.id }), { level: 'L2', attempt: 3 });
    }
    const v = r.ok ? deps.verifier.verify(r.value.json, step, input) : timeoutVerdict(r.error);
    reasons.push(v.pass ? 'cloud passed' : `cloud failed (${describe(v.failures)})`);
    if (!v.pass || !r.ok) return failVerdict(v, { level: 'L2', attempt: 3 });
    return done(ok(r.value.json as Json), { level: 'L2', attempt: 3, ...verdictInfo(v) });
  };

  if (step.route === 'cloud_only' || (step.route === 'cloud_first' && canCloud)) {
    const why = `route ${step.route}`;
    if (canCloud) return cloudPath(why);
    reasons.push(why);
    return deps.online() ? noCloud() : offline();
  }

  // ---- L1: device ----
  const lang = detectLang(input);
  const unfit = !await deps.device.available() ? 'device unavailable'
    : prompt.estTokens > policy.deviceTokenLimit ? `input over device token limit (${prompt.estTokens} > ${policy.deviceTokenLimit})`
    : lang !== 'unknown' && !policy.deviceLanguages.includes(lang) ? `unsupported language (${lang})`
    : undefined;
  if (unfit) {
    if (canCloud) return cloudPath(unfit);
    reasons.push(unfit);
    if (!deps.online() && step.route !== 'local_only') return offline();
    if (cloudAllowed) return noCloud();   // only the quota stands in the way: say so
    return fail('DEVICE_UNAVAILABLE', `on-device AI can't run this step: ${unfit}`);
  }

  const deviceTry = async (p: BuiltPrompt): Promise<{ json: unknown; v: Verdict }> => {
    const opts = genOpts();
    info.calls.L1++;
    const r = await deps.device.generate(p, step.output, opts);
    if (!r.ok) return { json: undefined, v: timeoutVerdict(r.error) };
    let v = deps.verifier.verify(r.value.json, step, input);
    if (v.pass && step.checks.some((c) => c.type === 'agree')) {
      // `agree` costs a second device answer (LLD §6).
      info.calls.L1++;
      const r2 = await deps.device.generate(p, step.output, opts);
      v = r2.ok ? deps.verifier.verify(r.value.json, step, input, { second: r2.value.json }) : timeoutVerdict(r2.error);
    }
    return { json: r.value.json, v };
  };

  const a1 = await deviceTry(prompt);
  if (a1.v.pass) {
    reasons.push('Nano passed');
    return done(ok(a1.json as Json), { level: 'L1', attempt: 1, ...verdictInfo(a1.v) });
  }
  const a2 = await deviceTry(buildPrompt(step, input, { maxInputChars: policy.deviceInputChars, retry: a1.v.failures }));
  if (a2.v.pass) {
    reasons.push(`Nano failed (${describe(a1.v.failures)})`, 'Nano retry passed');
    return done(ok(a2.json as Json), { level: 'L1', attempt: 2, ...verdictInfo(a2.v) });
  }
  const why = `device failed: ${describe(a2.v.failures)}`;
  if (step.route === 'local_only') {
    reasons.push(why);
    return failVerdict(a2.v, { level: 'L1', attempt: 2 });
  }
  if (!deps.online()) {
    reasons.push(why);
    return offline();
  }
  if (!canCloud) {
    reasons.push(why);
    return cloudAllowed ? noCloud() : failVerdict(a2.v, { level: 'L1', attempt: 2 });
  }
  return cloudPath(why);
}

const verdictInfo = (v: Verdict): Pick<RouteInfo, 'verdict' | 'failedChecks'> =>
  ({ verdict: v.pass ? 'pass' : 'fail', failedChecks: [...new Set(v.failures.map((f) => f.check))] });

/** A failed model call counts as a verify failure (LLD §5.2): check 'timeout' for timeouts, 'error' otherwise. */
const timeoutVerdict = (e: OnceError): Verdict =>
  ({ pass: false, failures: [{ check: e.code === 'TIMEOUT' ? 'timeout' : 'error', detail: e.message }] });

const describe = (failures: Failure[]): string =>
  failures.map((f) => `${f.check}${f.field ? ` (${f.field})` : ''}: ${f.detail}`).join('; ');

function ruleError(e: unknown): string {
  if (e && typeof e === 'object') {
    const o = e as { field?: unknown; reason?: unknown; message?: unknown };
    if (typeof o.reason === 'string') return typeof o.field === 'string' ? `${o.field}: ${o.reason}` : o.reason;
    if (typeof o.message === 'string') return o.message;
  }
  return String(e);
}
