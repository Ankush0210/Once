// Run wiring for the extension (B7, LLD §4.1): builds a RunContext for an installed recipe with the router,
// the locator engine, the act executors, the host adapter, a tab driver, the ledger sink (storage +
// LEDGER_APPENDED), the run-state store (`runs:<id>`), receipts, consent and quotas. The same code serves the
// side panel (foreground and debug runs) and the offscreen document (background runs); `RunEnv` holds what differs.
import {
  createRouter, verifier, type AIClient, type ConsentAnswer, type ConsentRequest, type Policy, type QueuedStep,
} from '@once/ai';
import { heal, needsHeal, type ConfigureCtx, type PendingStore } from '@once/configure';
import {
  applyRules, createActSteps, createLocatorEngine, type HostAdapter, type LedgerEntry, type LedgerSink,
  type LocatorEngineImpl, type PendingFields, type PendingLocators, recordPendingFields, type RunContext, type RunMode, type RunReceipt, type RunResult,
  type RunState, type RunStateStore,
} from '@once/runtime';
import { err, ok, onceError, type Binding, type ImageRef, type Json, type Result } from '@once/spec';
import { createCdpDriver } from '../drivers/cdp-driver';
import { createDomDriver, type ExtTabDriver } from '../drivers/dom-driver';
import { createExtHost } from '../drivers/ext-host';
import { chromeConsentStore } from '../shared/consent-store';
import { addInboxItem } from '../shared/inbox';
import { bindingsKey, pendingKey, runKey, type InstalledRecipe } from '../shared/keys';
import { CONSENT_PREVIEW_MAX, emit, newReqId, request, send, type Ctx, type LedgerEntry as WireLedgerEntry } from '../shared/messages';
import { chromeQuotaStore } from '../shared/quota-store';
import { appendLedger, local } from '../shared/storage';

export const CONSENT_TIMEOUT_MS = 60_000;
export const QUEUE_MAX = 200;

/** What differs between the contexts that run recipes. */
export interface RunEnv {
  context: Ctx;
  /** Fresh clients per run (test builds re-read the fake script). */
  ai: () => Promise<{ device: AIClient; cloud: AIClient }>;
  policy: () => Policy;
  allowLocalhost: boolean;
  /** Side panel: its own dialogs. Elsewhere CONFIRM_REQ / CONSENT_REQ go to the panel. */
  confirm?: HostAdapter['confirm'];
  consentAsk?: (req: ConsentRequest) => Promise<ConsentAnswer>;
  show?: (content: string | Json) => Promise<void>;
  receipt?: (r: RunReceipt) => Promise<void>;
  saveScreenshot?: (img: ImageRef) => Promise<string>;
  /** Overrides for tests. */
  tabs?: (driver: 'dom' | 'cdp', runId: string, mode: RunMode) => ExtTabDriver;
  host?: (recipeId: string, runId: string) => HostAdapter;
  online?: () => boolean;
  now?: () => number;
}

export interface RunRequest {
  recipeId: string;
  mode: RunMode;
  dryRun?: boolean;
  /** Run-scope inputs; install-scope inputs come from the installed record. */
  inputs?: Record<string, Json>;
  runId?: string;
  hooks?: RunContext['hooks'];
  /** page_visit: the page that was opened ({{trigger.url}}). A foreground run of a page_visit recipe uses the active tab. */
  triggerUrl?: string;
  /** page_visit: the tab showing `triggerUrl`; code.read_page reads that tab (also from the offscreen document). */
  tabId?: number;
}

export interface PreparedRun {
  ctx: RunContext;
  installed: InstalledRecipe;
  engine: LocatorEngineImpl;
  tabs: ExtTabDriver;
  abort(): void;
  /** Saves re-located targets for heal, releases the driver and starts heal for stale bindings. */
  finish(result: RunResult): Promise<void>;
}

export const newRunId = (): string => `run_${crypto.randomUUID()}`;

export const chromeRunStateStore = (): RunStateStore => ({
  get: async (id) => (await local.get(runKey(id))) as RunState | undefined,
  set: async (s) => { await local.set(runKey(s.runId), s as unknown as Json); },
  delete: async (id) => { await local.remove(runKey(id)); },
});

/** Ledger entries go to storage (ring of 1,000) and to every context as LEDGER_APPENDED. */
export const chromeLedger = (): LedgerSink => ({
  async write(entry: LedgerEntry) {
    // Runtime and wire types differ only in `detail`/passthrough typing; the entry is plain JSON.
    const e = entry as unknown as WireLedgerEntry;
    await appendLedger([e]);
    emit('all', { t: 'LEDGER_APPENDED', entries: [e] });
  },
});

/**
 * Consent asked from a context without dialogs: CONSENT_REQ to the side panel; no answer in 60 s is a no.
 * The preview is never cut (the person approves exactly what is sent); one too big for the message is a no.
 */
export function consentByMessage(context: Ctx): (req: ConsentRequest) => Promise<ConsentAnswer> {
  return async (req) => {
    if (req.preview.length > CONSENT_PREVIEW_MAX) return { ok: false };
    const r = await request(context, 'panel', {
      t: 'CONSENT_REQ', reqId: newReqId(), recipeId: req.recipeId, purpose: req.purpose,
      preview: req.preview, reason: req.reason.slice(0, 2000),
    }, CONSENT_TIMEOUT_MS);
    if (!r.ok) return { ok: false };
    return { ok: r.value.ok, ...(r.value.remember ? { remember: r.value.remember } : {}) };
  };
}

/** A step waiting for the network or for consent: kept in `queue` and shown in the inbox (retry later). */
/** `inputs`: the run's own inputs (e.g. polite-reply's draft), so the retry runs with them again. Local only. */
export async function queueStep(item: QueuedStep, inputs?: Record<string, Json>): Promise<void> {
  await local.update('queue', (q = []) => [...q, item].slice(-QUEUE_MAX));
  await addInboxItem({
    kind: 'queued_step', recipeId: item.recipeId, runId: item.runId, stepId: item.stepId.slice(0, 32),
    title: 'A step is waiting to run', body: item.reason.slice(0, 2000),
    data: { type: 'retry', recipeId: item.recipeId, ...(inputs && Object.keys(inputs).length ? { inputs } : {}) },
  });
}

const parseDoc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

async function hasDebugger(): Promise<boolean> {
  const r = await send('sw', { t: 'PERM_HAS', permissions: ['debugger'] });
  return r.ok && r.value;
}

/** LLD §7.4: the installed driver choice, used only when the recipe declares act.driver.cdp and Chrome granted it. */
export async function chooseDriver(inst: InstalledRecipe): Promise<'dom' | 'cdp'> {
  if (inst.driver !== 'cdp' || !inst.recipe.permissions.includes('act.driver.cdp')) return 'dom';
  return (await hasDebugger()) ? 'cdp' : 'dom';
}

const defaultTabs = (driver: 'dom' | 'cdp', runId: string, mode: RunMode): ExtTabDriver => {
  const o = mode === 'background' ? { runId } : {};
  return driver === 'cdp' ? createCdpDriver(o) : createDomDriver(o);
};

export async function saveBinding(recipeId: string, b: Binding): Promise<void> {
  await local.update(bindingsKey(recipeId), (prev = {}) => ({ ...prev, [b.bindingId]: b }));
}

/** What heal can rebuild from without a model: re-located targets and L1/L2 field values of recent runs. */
interface Pending { locators: PendingLocators; fields: Record<string, PendingFields> }
async function loadPending(recipeId: string): Promise<Pending> {
  const p = await local.get(pendingKey(recipeId));
  return { locators: (p?.locators ?? {}) as PendingLocators, fields: (p?.fields ?? {}) as unknown as Record<string, PendingFields> };
}
const savePending = (recipeId: string, p: Pending) => local.set(pendingKey(recipeId), { locators: p.locators as never, fields: p.fields as never });

/** The active tab's http(s) URL, where this context can see tabs (the side panel). */
async function activeTabUrl(): Promise<string | undefined> {
  if (typeof chrome.tabs?.query !== 'function') return undefined;
  try {
    const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return t?.url && /^https?:\/\//i.test(t.url) ? t.url : undefined;
  } catch {
    return undefined;
  }
}

/** Shared pieces both runs and heal need. */
async function common(recipeId: string, runId: string, env: RunEnv, page?: { tabId: number; url: string }) {
  const { device, cloud } = await env.ai();
  const consent = { store: chromeConsentStore(), ask: env.consentAsk ?? consentByMessage(env.context) };
  const quota = chromeQuotaStore(() => env.policy().quotas, env.now);
  const online = env.online ?? (() => navigator.onLine);
  const host = env.host?.(recipeId, runId) ?? createExtHost({
    recipeId, context: env.context, online, approvalTtlHours: () => env.policy().approvalTtlHours,
    ...(env.confirm ? { confirm: env.confirm } : {}), ...(env.show ? { show: env.show } : {}), ...(page ? { page } : {}),
  });
  return { device, cloud, consent, quota, online, host };
}

export async function prepareRun(req: RunRequest, env: RunEnv): Promise<Result<PreparedRun>> {
  const installed = (await local.get('installed'))?.[req.recipeId];
  if (!installed) return err(onceError('INVALID_RECIPE', `${req.recipeId} is not installed`));
  if (!installed.enabled && req.mode === 'background') return err(onceError('DISABLED', `${req.recipeId} is turned off`));
  const runId = req.runId ?? newRunId();
  const triggerUrl = req.triggerUrl
    ?? (installed.recipe.trigger.type === 'page_visit' && req.mode !== 'background' ? await activeTabUrl() : undefined);
  const page = req.tabId !== undefined && triggerUrl ? { tabId: req.tabId, url: triggerUrl } : undefined;
  const { device, cloud, consent, quota, online, host } = await common(req.recipeId, runId, env, page);
  const bindings = (await local.get(bindingsKey(req.recipeId))) ?? {};
  const onStale = (b: Binding) => saveBinding(req.recipeId, b);
  const pending = await loadPending(req.recipeId);
  const engine = createLocatorEngine({ device, cloud, consent, quota, online, onStale, pending: pending.locators });
  const router = recordPendingFields(createRouter({
    device, cloud, verifier, policy: env.policy, consent, online, quota, queue: (item) => queueStep(item, req.inputs),
    rules: { apply: applyRules, parseDoc }, onStale,
  }), pending.fields, env.now ?? Date.now);
  const driver = installed.recipe.kind === 'act' ? await chooseDriver(installed) : 'dom';
  const tabs = (env.tabs ?? defaultTabs)(driver, runId, req.mode);
  const ac = new AbortController();
  const ctx: RunContext = {
    runId, mode: req.mode, dryRun: req.dryRun ?? req.mode === 'test',
    recipe: installed.recipe, inputs: { ...installed.inputs, ...req.inputs }, bindings,
    ai: router, locate: engine, host, tabs, ledger: chromeLedger(), state: chromeRunStateStore(),
    policy: env.policy, now: env.now ?? Date.now, signal: ac.signal, allowLocalhost: env.allowLocalhost,
    executors: createActSteps(env.saveScreenshot ? { saveScreenshot: (img) => env.saveScreenshot!(img) } : {}),
    ...(env.receipt ? { receipt: env.receipt } : {}),
    ...(req.hooks ? { hooks: req.hooks } : {}),
    ...(triggerUrl ? { triggerUrl } : {}),
  };
  return ok({
    ctx, installed, engine, tabs,
    abort: () => ac.abort(),
    async finish(result) {
      await savePending(req.recipeId, { locators: engine.pending, fields: pending.fields });
      await tabs.release().catch(() => undefined);
      for (const id of result.staleBindings) {
        const b = ctx.bindings[id];
        if (b && needsHeal(b, env.policy())) await healBinding(req.recipeId, id, env, { background: req.mode === 'background' });
      }
    },
  });
}

export interface HealResult { ok: boolean; via?: string; message: string; inboxId?: string }

/**
 * Heals one binding (LLD §8.2): pending re-locates first, then the models. In the background it only runs with
 * heal consent 'always'; otherwise @once/configure posts a heal item to the inbox, whose action calls this again
 * in the foreground.
 */
export async function healBinding(recipeId: string, bindingId: string, env: RunEnv, o: { background: boolean }): Promise<HealResult> {
  const installed = (await local.get('installed'))?.[recipeId];
  const binding = (await local.get(bindingsKey(recipeId)))?.[bindingId];
  if (!installed || !binding) return { ok: false, message: `nothing to heal for ${recipeId}/${bindingId}` };
  const runId = `heal_${crypto.randomUUID()}`;
  const { device, cloud, consent, quota, online, host } = await common(recipeId, runId, env);
  const pending: PendingStore = await loadPending(recipeId);
  const tabs = (env.tabs ?? defaultTabs)('dom', runId, o.background ? 'background' : 'foreground');
  const cctx: ConfigureCtx = {
    tabs, host, device, cloud, consent, quota, policy: env.policy, mode: 'heal', background: o.background,
    installId: recipeId, online, allowLocalhost: env.allowLocalhost, parseDoc, inputs: installed.inputs, pending,
    ...(env.now ? { now: env.now } : {}),
  };
  try {
    const r = await heal(binding, installed.recipe, cctx);
    await savePending(recipeId, { locators: pending.locators ?? {}, fields: pending.fields ?? {} });
    if (r.ok) {
      await saveBinding(recipeId, r.value);
      return { ok: true, via: r.via, message: r.healed.length ? `healed ${r.healed.join(', ')}` : 'nothing needed healing' };
    }
    const inboxId = (r.error.detail as { inboxId?: string } | undefined)?.inboxId;
    return { ok: false, message: r.error.message, ...(inboxId ? { inboxId } : {}) };
  } finally {
    await tabs.release().catch(() => undefined);
  }
}
