// The Studio fallback runner (LLD §15): runRecipe from @once/runtime in the foreground, inside the web page.
// There are no tabs here (foregroundCheck blocks act steps and tab permissions before Run), so the tab driver
// and the locator only explain that. Sending data to the cloud asks first, through the page's confirm dialog.
import {
  createQuotaStore, createRouter, memoryConsentStore, policyFrom, verifier,
  type AIClient, type ConsentAnswer, type ConsentRequest, type ConsentStore, type Policy, type QuotaState, type QuotaStore, type RcKey,
} from '@once/ai';
import { createFirebaseClients } from '@once/ai/firebase-client';
import { err, onceError } from '@once/spec';
import { loadRemoteConfig, type OnceFirebase } from '@once/store-client';
import { applyRules, memoryRunStateStore, parseHtml, runRecipe, type HostAdapter, type LocatorEngine, type TabDriver } from '@once/runtime';
import type { ForegroundRunner } from './foreground';

export const NO_TABS = 'This needs the Once extension; the web Studio has no access to your tabs.';

const noTab = async (): Promise<never> => { throw new Error(NO_TABS); };

/** A TabDriver with no tabs: every call fails with NO_TABS. */
export const noTabs: TabDriver = {
  open: noTab, navigate: noTab, url: noTab, outline: noTab, query: noTab, fingerprintOf: noTab,
  act: async () => err(onceError('STEP_FAILED', NO_TABS)),
  waitFor: async () => err(onceError('STEP_FAILED', NO_TABS)),
  readText: noTab, highlight: async () => {}, screenshot: async () => null, html: noTab, close: async () => {},
  driver: 'dom',
};

const noLocator: LocatorEngine = { resolve: async () => err(onceError('TARGET_NOT_FOUND', NO_TABS)) };

/** The consent dialog for the web page: the host's confirm, never auto-approved, showing everything that will be sent. */
export function askThroughHost(host: HostAdapter, runId: string, cloudModel: string): (req: ConsentRequest) => Promise<ConsentAnswer> {
  return async (req) => ({
    ok: await host.confirm({
      runId, recipeId: req.recipeId, stepId: req.stepId ?? '', kind: 'consent',
      summary: `send this to Gemini in the cloud (${cloudModel}). ${req.reason}`,
      preview: req.preview,
    }),
  });
}

/** Typed Remote Config values → Policy (the strings policyFrom parses), as in the extension's shared/rc.ts. */
export const policyFromValues = (v: Record<string, unknown>): Policy =>
  policyFrom((k: RcKey) => {
    const x = v[k];
    return x === undefined ? undefined : typeof x === 'string' ? x : typeof x === 'number' || typeof x === 'boolean' ? String(x) : JSON.stringify(x);
  });

const QUOTA_KEY = 'once.web.quota.v1';

/** Cloud quotas counted in this browser (localStorage); counts stay in memory when storage is blocked. */
export function browserQuota(policy: () => Policy, storage?: Storage): QuotaStore {
  const s = () => storage ?? globalThis.localStorage;
  return createQuotaStore({
    limits: () => policy().quotas,
    load: async () => {
      try { return (JSON.parse(s().getItem(QUOTA_KEY) ?? 'null') as QuotaState | null) ?? undefined; } catch { return undefined; }
    },
    save: async (q) => { try { s().setItem(QUOTA_KEY, JSON.stringify(q)); } catch { /* memory only */ } },
  });
}

export interface WebRunnerDeps {
  device: AIClient;
  cloud: AIClient;
  policy: () => Policy;
  quota: QuotaStore;
  /** Per recipe and purpose; defaults to this page's memory (ask again after a reload). */
  consent?: ConsentStore;
  allowLocalhost: boolean;
  now?: () => number;
}

/**
 * What main.tsx passes as deps.runner: the Firebase AI Logic clients of `fb.app` (L1 Gemini Nano, L2 Gemini
 * Developer API) with Remote Config policy once it loads. A local config (demo-once) has no AI Logic backend, so
 * both clients report unavailable with the reason and code-only recipes still run.
 */
export function studioRunner(fb: Pick<OnceFirebase, 'app' | 'local'>, o: { allowLocalhost: boolean; storage?: Storage }): ForegroundRunner {
  let policy = policyFrom();
  void loadRemoteConfig(fb).then((rc) => { policy = policyFromValues(rc.values); });
  const { device, cloud } = createFirebaseClients(fb.app, () => policy);
  return webRunner({ device, cloud, policy: () => policy, quota: browserQuota(() => policy, o.storage), allowLocalhost: o.allowLocalhost });
}

export function webRunner(deps: WebRunnerDeps): ForegroundRunner {
  const consent = deps.consent ?? memoryConsentStore();
  const now = deps.now ?? Date.now;
  let n = 0;
  return ({ recipe, inputs, host, signal }) => {
    const runId = `web_${recipe.id}_${now()}_${++n}`;
    const ai = createRouter({
      device: deps.device, cloud: deps.cloud, verifier, policy: deps.policy,
      consent: { store: consent, ask: askThroughHost(host, runId, deps.policy().cloudModel) },
      online: () => host.online(), quota: deps.quota,
      // Waiting for the network: there is no inbox page on the web, so say so where the output goes.
      queue: async (item) => { await host.inbox({ kind: 'queued_step', recipeId: item.recipeId, runId: item.runId, title: 'Step waiting', body: item.reason }); },
      rules: { apply: applyRules, parseDoc: parseHtml },
    });
    return runRecipe({
      runId, mode: 'foreground', dryRun: false, recipe, inputs, bindings: {},
      ai, locate: noLocator, host, tabs: noTabs,
      ledger: { write: async () => {} },
      state: memoryRunStateStore(),
      policy: deps.policy, now, signal, allowLocalhost: deps.allowLocalhost,
    });
  };
}
