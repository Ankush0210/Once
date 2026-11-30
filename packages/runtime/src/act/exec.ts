// Act step execution (LLD §7.4, §4.2): site lock, target resolution, sign-in detection, run-time commit
// detection, commit handling per mode (confirm, dry run, pause + inbox approval), the action itself and
// an implicit wait. Every act kind but act.sequence runs through runAct; sequence.ts loops over it.
import {
  err, ok, onceError, PRESS_KEYS, safeRegex, toText, type ErrorCode, type ImageRef, type Json, type Level, type Risk,
} from '@once/spec';
import type { ActAction, ElementHandle, PausedOp, PressKey, RunContext, StepEnv, StepResult } from '../context';
import { firstDate, firstNumber, firstPrice } from '../rules';
import { classifyRisk, isSecretElement, pageSignals, PASSWORD_CSS, type RiskVerdict } from './risk-runtime';
import type { LocateFailure, LocateInfo } from './resolve-target';

export const DEFAULT_ACT_TIMEOUT_MS = 10_000;
/** After an action: wait for the DOM to be quiet this long, at most IMPLICIT_WAIT_MS. */
export const QUIET_MS = 300;
export const IMPLICIT_WAIT_MS = 2_000;

export interface ActDeps {
  /** Stores a screenshot (IndexedDB in the extension) and returns its id for the ledger. */
  saveScreenshot?: (img: ImageRef, meta: { runId: string; stepId: string }) => Promise<string>;
}

/** One act operation: a top-level act step or one act.sequence sub-step, with resolved params. */
export interface ActOp {
  kind: string;
  target?: string;
  risk?: Risk;
  timeoutMs?: number;
  params: Record<string, Json>;
  /** The step id, or `<stepId>[i].n` for a sequence sub-step. */
  label: string;
}

/** Per-op state for commit handling. */
export interface ActState {
  /** An inbox approval for the paused op; used once, by that op's commit. */
  approved: boolean;
  /** What was approved. A commit with another label or summary is not covered and is asked about again. */
  approval?: PausedOp;
  /** Inside act.sequence: this op's sub-step and the outputs before it, saved if it pauses. */
  at?: { subStep: number; subOutputs: Json[] };
}

// ---- Site lock ----------------------------------------------------------------

const PATTERN = /^(https?):\/\/([^/]+)(\/.*)$/;
const HOST_PORT = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/;

/** True when `url` matches one of the recipe's `sites` match patterns (same rules as validator rule 9). */
export function siteAllowed(url: string, sites: readonly string[] | undefined): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (sites ?? []).some((pattern) => {
    const m = PATTERN.exec(pattern);
    const hp = m && HOST_PORT.exec(m[2]!);
    if (!m || !hp || u.protocol !== `${m[1]}:`) return false;
    const host = hp[1]!.toLowerCase();
    if (hp[2] !== undefined && u.port !== hp[2]) return false;
    const hostOk = host.startsWith('*.') ? u.hostname === host.slice(2) || u.hostname.endsWith(host.slice(1)) : u.hostname === host;
    const glob = new RegExp(`^${m[3]!.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    return hostOk && glob.test(u.pathname + u.search);
  });
}

const hostOf = (url: string) => {
  try { return new URL(url).host; } catch { return url.slice(0, 80); }
};

// ---- Helpers ------------------------------------------------------------------

type Meta = Omit<StepResult, 'ok' | 'value' | 'error'>;

/** A failed result; the ledger reason keeps how the target was found (meta.reason) and adds why the step failed. */
const failWith = (code: ErrorCode, message: string, meta: Meta = {}, detail?: unknown): StepResult =>
  failed(onceError(code, message, detail === undefined ? undefined : { detail }), meta);

const failed = (e: ReturnType<typeof onceError>, meta: Meta): StepResult =>
  ({ ...err(e), ...meta, ...(meta.reason ? { reason: `${meta.reason} → ${e.message}` } : {}) });

const text = (p: Record<string, Json>, k: string) => toText(p[k] ?? null);
const quote = (s: string) => `"${s.slice(0, 60)}"`;

const ATTEMPT: Record<Level, number> = { L0: 0, L1: 1, L2: 3 };

function summaryOf(op: ActOp, name: string): string {
  switch (op.kind) {
    case 'act.click': return `click ${quote(name)}`;
    case 'act.type': return `type into ${quote(name)}${op.params.submit === true ? ' and submit' : ''}`;
    case 'act.select': return `choose ${quote(text(op.params, 'option'))} in ${quote(name)}`;
    case 'act.check': return `${op.params.checked === false ? 'uncheck' : 'check'} ${quote(name)}`;
    case 'act.press': return `press ${text(op.params, 'key')}`;
    case 'act.download': return `download from ${quote(name)}`;
    default: return `${op.kind.slice(4)} ${quote(name)}`;
  }
}

function actionOf(op: ActOp): ActAction | string {
  const p = op.params;
  switch (op.kind) {
    case 'act.click': case 'act.download': return { type: 'click' };
    case 'act.type': return { type: 'type', text: text(p, 'text'), clear: p.clear !== false, submit: p.submit === true };
    case 'act.select': return { type: 'select', option: text(p, 'option') };
    case 'act.check': return { type: 'check', checked: p.checked !== false };
    case 'act.press': {
      const key = text(p, 'key');
      return (PRESS_KEYS as readonly string[]).includes(key) ? { type: 'press', key: key as PressKey } : `unknown key "${key}"`;
    }
    case 'act.scroll': {
      const to = text(p, 'to') || 'target';
      return to === 'top' || to === 'bottom' || to === 'target' ? { type: 'scroll', to } : `unknown scroll "${to}"`;
    }
    default: return `${op.kind} is not an action`;
  }
}

function parseValue(v: Json, parse: string | undefined): Json {
  if (!parse || parse === 'text' || parse === 'match') return v;
  if (Array.isArray(v)) return v.map((x) => parseValue(x, parse));
  const s = toText(v);
  if (parse === 'number') return firstNumber(s);
  if (parse === 'price') return firstPrice(s);
  if (parse === 'date') return firstDate(s);
  return s.trim() !== '';    // present
}

const NAVIGATES = new Set(['act.click', 'act.type', 'act.press', 'act.download', 'act.open', 'act.navigate']);

// ---- The operation --------------------------------------------------------------

/** Runs one act operation in the run's tab. Never throws for page problems; returns typed errors. */
export async function runAct(op: ActOp, env: StepEnv, state: ActState, deps: ActDeps = {}): Promise<StepResult> {
  const { ctx } = env;
  const { tabs, recipe } = ctx;
  const meta: Meta = {};
  const timeoutMs = op.timeoutMs ?? DEFAULT_ACT_TIMEOUT_MS;
  const showHighlight = ctx.mode !== 'background';

  const lock = (url: string): StepResult | null => (siteAllowed(url, recipe.sites)
    ? null
    : failWith('SITE_LOCK', `${hostOf(url)} is not one of the sites this recipe may use`, meta, { url: url.slice(0, 200) }));

  // act.open makes the tab; everything else needs it.
  if (op.kind === 'act.open') {
    const url = text(op.params, 'url');
    const locked = lock(url);
    if (locked) return locked;
    const reuse = op.params.reuse === true && env.tab.id !== undefined ? { reuseTabId: env.tab.id } : {};
    const { tabId } = await tabs.open(url, { background: ctx.mode === 'background', ...reuse });
    env.tab.id = tabId;
    const now = await tabs.url(tabId);
    return lock(now) ?? { ...ok({ tabId, url: now }), ...meta };
  }
  const tabId = env.tab.id;
  if (tabId === undefined) return failWith('STEP_FAILED', 'no tab is open (the recipe needs act.open first)', meta);
  const locked = lock(await tabs.url(tabId));
  if (locked) return locked;

  const screenshot = async (): Promise<string | undefined> => {
    try {
      const img = await tabs.screenshot(tabId);
      if (!img || !deps.saveScreenshot) return undefined;
      return await deps.saveScreenshot(img, { runId: ctx.runId, stepId: op.label });
    } catch {
      return undefined;   // a screenshot is evidence, never a reason to fail
    }
  };

  // Resolve the target (L0 → L1 → L2). A miss on a page with a password field means "sign in first".
  type Found = { h: ElementHandle; all: ElementHandle[] };
  const notFound = async (r: { error: { code: ErrorCode; message: string; detail?: unknown } }): Promise<StepResult> => {
    if ((await tabs.query(tabId, { css: PASSWORD_CSS })).length > 0) {
      const site = hostOf(await tabs.url(tabId));
      await ctx.host.inbox({
        kind: 'sign_in', recipeId: recipe.id, runId: ctx.runId, title: `Please sign in to ${site}`,
        body: `${recipe.title} needs you to sign in to ${site}. Sign in, then run it again.`,
      });
      return failWith('SIGN_IN_REQUIRED', `please sign in to ${site}, then retry`, meta);
    }
    meta.screenshotId = await screenshot();
    if (!meta.screenshotId) delete meta.screenshotId;
    return failed(onceError(r.error.code, r.error.message, r.error.detail === undefined ? undefined : { detail: r.error.detail }), meta);
  };
  const resolve = async (): Promise<Found | { miss: { error: { code: ErrorCode; message: string; detail?: unknown } } }> => {
    const key = op.target!;
    meta.target = key;
    const r = await ctx.locate.resolve(key, ctx, tabId);
    const info = (r.ok ? r.value : (r.error.detail ?? {})) as Partial<LocateInfo & LocateFailure>;
    if (info.calls) meta.calls = { L1: (meta.calls?.L1 ?? 0) + info.calls.L1, L2: (meta.calls?.L2 ?? 0) + info.calls.L2 };
    if (info.leftDevice) meta.leftDevice = true;
    if (info.sentPreview) meta.sentPreview = info.sentPreview;
    if (info.reason) meta.reason = info.reason;
    if (!r.ok) return { miss: r };
    const located = r.value;
    meta.level = located.level;
    meta.attempt = ATTEMPT[located.level];
    meta.located = { level: located.level, score: Math.round(located.score * 100) / 100, name: located.name };
    const h = located.handles[0];
    return h ? { h, all: located.handles } : { miss: err(onceError('TARGET_NOT_FOUND', `"${key}" matched nothing`)) };
  };
  const body = async (): Promise<ElementHandle | null> => (await tabs.query(tabId, { css: 'body' }))[0] ?? null;

  switch (op.kind) {
    case 'act.navigate': {
      const url = new URL(text(op.params, 'url'), await tabs.url(tabId)).href;
      const bad = lock(url);
      if (bad) return bad;
      await tabs.navigate(tabId, url);
      const now = await tabs.url(tabId);
      return lock(now) ?? { ...ok({ url: now }), ...meta };
    }
    case 'act.close': {
      await tabs.close(tabId);
      env.tab.id = undefined;
      return { ...ok({}), ...meta };
    }
    case 'act.screenshot': {
      const img = await tabs.screenshot(tabId);
      if (img && deps.saveScreenshot) meta.screenshotId = await deps.saveScreenshot(img, { runId: ctx.runId, stepId: op.label });
      return { ...ok({ image: img as unknown as Json }), ...meta, ...(img ? {} : { reason: 'the tab is not visible' }) };
    }
    case 'act.wait': {
      const s = text(op.params, 'state');
      const value = text(op.params, 'value');
      if (s === 'url' || s === 'text') {
        const r = await tabs.waitFor(tabId, s === 'url' ? { state: 'url', pattern: value } : { state: 'text', text: value }, timeoutMs);
        return r.ok ? { ...ok({}), ...meta } : failWith('TIMEOUT', `waited ${timeoutMs / 1000} s for ${s} "${value.slice(0, 60)}"`, meta);
      }
      if (!op.target) return failWith('STEP_FAILED', `act.wait ${s} needs a target`, meta);
      const t = recipe.targets?.[op.target];
      const entry = t && ctx.bindings[t.binding]?.locators?.[op.target];
      if (s === 'visible') {
        // Wait with the stored locator (the driver polls; no model call, the binding isn't marked stale while
        // waiting). Then resolve once: L0 on a hit, or a re-locate if the page changed and the wait ran out.
        await tabs.waitFor(tabId, entry ? { state: 'visible', locator: entry.locator } : { state: 'stable', quietMs: QUIET_MS }, timeoutMs);
        const f = await resolve();
        return 'h' in f ? { ...ok({}), ...meta } : failWith('TIMEOUT', `"${op.target}" did not appear within ${timeoutMs / 1000} s`, meta);
      }
      if (!entry) return failWith('STEP_FAILED', `act.wait hidden needs a configured locator for "${op.target}"`, meta);
      meta.target = op.target;
      const r = await tabs.waitFor(tabId, { state: 'hidden', locator: entry.locator }, timeoutMs);
      return r.ok ? { ...ok({}), ...meta } : failWith('TIMEOUT', `"${op.target}" did not go away`, meta);
    }
    case 'act.read': {
      const as = (text(op.params, 'as') || 'text') as 'text' | 'value' | 'list';
      let from: ElementHandle | { css: string } = { css: text(op.params, 'css') || 'body' };
      if (op.target) {
        const f = await resolve();
        if (!('h' in f)) return notFound(f.miss);
        if (as === 'value' && await isSecretElement(tabs, tabId, f.h)) return failWith('PERMISSION_DENIED', 'Once never reads password or card fields', meta);
        // A `many` target read as a list gives one entry per matched element (e.g. every search result).
        if (as === 'list' && recipe.targets?.[op.target]?.many) {
          const list: Json[] = [];
          for (const h of f.all) {
            const v = toText(await tabs.readText(tabId, h, 'text')).trim();
            if (v) list.push(v);
          }
          return { ...ok({ value: parseValue(list, typeof op.params.parse === 'string' ? op.params.parse : undefined) }), ...meta };
        }
        from = f.h;
      }
      const v = await tabs.readText(tabId, from, as);
      return { ...ok({ value: parseValue(v, typeof op.params.parse === 'string' ? op.params.parse : undefined) }), ...meta };
    }
    case 'act.assert': {
      const p = op.params;
      let h: ElementHandle | null = null;
      if (op.target) {
        const f = await resolve();
        if (p.exists === false) {
          return 'h' in f ? failWith('ASSERT_FAILED', `"${op.target}" should not be on the page`, meta) : { ...ok({}), ...meta, reason: `"${op.target}" is absent, as expected` };
        }
        if (!('h' in f)) return notFound(f.miss);
        h = f.h;
      }
      const failed: string[] = [];
      if (typeof p.textContains === 'string') {
        const t = toText(await tabs.readText(tabId, h ?? { css: 'body' }, 'text'));
        if (!t.toLowerCase().includes(p.textContains.toLowerCase())) failed.push(`text does not contain "${p.textContains.slice(0, 60)}"`);
      }
      if (typeof p.urlMatches === 'string') {
        const url = await tabs.url(tabId);
        const re = safeRegex(p.urlMatches);
        if (!(re.ok ? re.value.test(url) : url.includes(p.urlMatches))) failed.push(`URL does not match "${p.urlMatches.slice(0, 60)}"`);
      }
      if (typeof p.valueEquals === 'string') {
        if (!h) failed.push('valueEquals needs a target');
        else if (toText(await tabs.readText(tabId, h, 'value')) !== p.valueEquals) failed.push(`value is not "${p.valueEquals.slice(0, 60)}"`);
      }
      return failed.length ? failWith('ASSERT_FAILED', failed.join('; '), meta) : { ...ok({}), ...meta };
    }
    default:
      break;
  }

  // Actions: click, type, select, check, press, scroll, download.
  const action = actionOf(op);
  if (typeof action === 'string') return failWith('STEP_FAILED', action, meta);
  let h: ElementHandle | null = null;
  if (op.target) {
    const f = await resolve();
    if (!('h' in f)) return notFound(f.miss);
    h = f.h;
  } else if (op.kind === 'act.press' || op.kind === 'act.scroll') {
    h = await body();
  } else {
    return failWith('STEP_FAILED', `${op.kind} needs a target`, meta);
  }
  if (!h) return failWith('TARGET_NOT_FOUND', 'the page has no body', meta);

  if ((action.type === 'type' || action.type === 'select') && await isSecretElement(tabs, tabId, h)) {
    return failWith('PERMISSION_DENIED', `Once never ${action.type === 'type' ? 'types into' : 'selects in'} password or card fields`, meta);
  }

  const name = h.fingerprint.name || h.fingerprint.text || op.target || 'the page';
  const el = op.target || op.kind === 'act.press'
    ? { fingerprint: h.fingerprint, signals: await pageSignals(tabs, tabId, op.target ? h : null, ctx.policy().commitWords) }
    : null;
  const verdict: RiskVerdict = classifyRisk(op, recipe, el, { submit: op.params.submit === true, key: text(op.params, 'key') }, ctx.policy().commitWords);
  meta.risk = verdict.risk;
  if (verdict.detectedCommit) meta.detectedCommit = true;
  const summary = summaryOf(op, name);

  if (verdict.risk === 'commit') {
    const stop = await commitGate(op, env, state, h, summary, verdict, meta, screenshot);
    if (stop) return stop;
  } else if (showHighlight) {
    await tabs.highlight(tabId, op.target ? h : null, op.target);
  }

  const r = await tabs.act(tabId, h, action);
  if (!r.ok) return failed(r.error, meta);
  await tabs.waitFor(tabId, { state: 'stable', quietMs: QUIET_MS }, Math.min(IMPLICIT_WAIT_MS, timeoutMs));
  if (NAVIGATES.has(op.kind)) {
    const bad = lock(await tabs.url(tabId));
    if (bad) return bad;
  }
  const value: Json = op.kind === 'act.download' ? { filename: name } : {};
  return { ...ok(value), ...meta };
}

/**
 * Commit handling (LLD §4.2). Returns the result to use instead of acting, or null to go on and act:
 * an inbox approval for this step → act; dry run → record "would …"; background → save the run and
 * ask in the inbox (PAUSED); otherwise the confirm dialog with the element highlighted.
 */
async function commitGate(
  op: ActOp, env: StepEnv, state: ActState, h: ElementHandle, summary: string, verdict: RiskVerdict, meta: Meta,
  screenshot: () => Promise<string | undefined>,
): Promise<StepResult | null> {
  const { ctx } = env;
  const tabId = env.tab.id!;
  const why = verdict.why ? ` (${verdict.why})` : '';
  let note = '';
  if (state.approved) {
    state.approved = false;
    const want = state.approval;
    if (!want || (want.label === op.label && want.summary === summary)) {
      meta.reason = `approved in the inbox: ${summary}`;
      return null;
    }
    // The page changed since the pause: this is not the commit that was approved, so ask again.
    note = `the approval was for ${want.summary}, not this; `;
  }
  if (ctx.dryRun) {
    if (ctx.mode !== 'background') await ctx.tabs.highlight(tabId, h, op.target);
    return { ...ok({ dryRun: true }), ...meta, dryRun: true, reason: `${note}would ${summary}${why}` };
  }
  if (ctx.mode === 'background') {
    await pause(ctx, env, tabId, state, { label: op.label, summary });
    const screenshotId = await screenshot();
    if (screenshotId) meta.screenshotId = screenshotId;
    const ttl = ctx.policy().approvalTtlHours;
    await ctx.host.inbox({
      kind: 'approval', recipeId: ctx.recipe.id, runId: ctx.runId, title: `Approve: ${summary}`,
      body: `${ctx.recipe.title} stopped before it would ${summary}${why}. Approve to let it finish, or reject to stop.`,
      action: { type: 'resume_run', runId: ctx.runId },
      ...(ttl > 0 ? { expiresAt: ctx.now() + ttl * 3_600_000 } : {}), ...(screenshotId ? { screenshotId } : {}),
    });
    return { ...err(onceError('PAUSED', `waiting for your approval to ${summary}`)), ...meta, reason: `${note}paused for approval: ${summary}` };
  }
  await ctx.tabs.highlight(tabId, h, op.target);
  const screenshotId = await screenshot();
  if (screenshotId) meta.screenshotId = screenshotId;
  let yes = false;
  try {
    yes = await ctx.host.confirm({
      runId: ctx.runId, recipeId: ctx.recipe.id, stepId: op.label, kind: op.kind, summary: `${summary}${why}`, risk: 'commit',
      ...(op.target ? { target: op.target } : {}), ...(screenshotId ? { screenshotId } : {}),
    });
  } catch {
    yes = false;    // a broken dialog is a no
  }
  if (!yes) return failWith('CONFIRM_DECLINED', `you declined: ${summary}`, meta);
  meta.reason = `${note}confirmed: ${summary}`;
  return null;
}

/**
 * Saves the paused run (storage key `runs:<runId>`) so resumeRun continues exactly at this op: its step,
 * forEach item and sequence sub-step, with the outputs so far, and the op the approval is for.
 */
async function pause(ctx: RunContext, env: StepEnv, tabId: number, state: ActState, approval: PausedOp): Promise<void> {
  await ctx.state.set({
    runId: ctx.runId, recipeId: ctx.recipe.id, stepIndex: env.stepIndex, outputs: { ...env.outputs },
    inputs: ctx.inputs, tabId, pausedAt: ctx.now(), approval,
    ...(env.item === undefined ? {} : { item: env.item, collected: [...(env.collected ?? [])] }),
    ...(state.at ? { subStep: state.at.subStep, subOutputs: [...state.at.subOutputs] } : {}),
  });
}
