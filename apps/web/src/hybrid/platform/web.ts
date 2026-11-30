// The web page's platform: the real Firebase AI Logic clients (L1 Gemini Nano, L2 Gemini in the cloud), App Check
// (debug token via initOnce), the same-origin demo pages, other sites through the Once extension (site-bridge.ts),
// browser notifications, in-tab schedules, and the store (Firestore reads, Cloud Functions callables, Google sign-in).
// main.tsx renders the app with these.
import { createElement } from 'react';
import { createQuotaStore, type QuotaState } from '@once/ai';
import { BUILDER_MAX_OUTPUT_TOKENS, BUILDER_TIMEOUT_MS, FirebaseAIClient } from '@once/ai/firebase-client';
import { initOnce, optionsFromEnv } from '@once/store-client';
import type { AppDeps, DemoPageState } from '../app-deps';
import { snapshotSender } from '../dev-snapshot';
import { createHybridStore } from '../store/firebase';
import { renderDoc } from '../page-doc';
import { createSiteBridge, extensionIdFrom } from '../site-bridge';
import { fetchSameOrigin } from './fetch-same';
import { MoveToExtension } from './MoveToExtension';
import { nanoControls } from './nano';
import { remotePolicy } from './remote-policy';
import type { AppHost, MineSlotProps } from './types';

const env = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const QUOTA_KEY = 'once.quota.v1';

async function demoJson(init?: RequestInit): Promise<DemoPageState> {
  const res = await fetch('/demo-pages/__state', { cache: 'no-store', ...init });
  const body = await res.json() as DemoPageState & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `the server answered ${res.status}`);
  return body;
}

export function createWebDeps(): { deps: AppDeps; extensionId: string | undefined } {
  // Each variable is read as a literal `import.meta.env.NAME`, so Vite inlines only these. Passing `import.meta.env`
  // itself would inline every VITE_ value, the App Check debug token included. The token is dev only: in a
  // production build `import.meta.env.DEV` is false and the bundler drops it with the dead branch.
  const fb = initOnce(optionsFromEnv({
    DEV: import.meta.env.DEV,
    VITE_FIREBASE_API_KEY: env(import.meta.env.VITE_FIREBASE_API_KEY),
    VITE_FIREBASE_PROJECT_ID: env(import.meta.env.VITE_FIREBASE_PROJECT_ID),
    VITE_FIREBASE_AUTH_DOMAIN: env(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
    VITE_FIREBASE_STORAGE_BUCKET: env(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET),
    VITE_FIREBASE_APP_ID: env(import.meta.env.VITE_FIREBASE_APP_ID),
    VITE_FIREBASE_MESSAGING_SENDER_ID: env(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID),
    VITE_USE_EMULATORS: env(import.meta.env.VITE_USE_EMULATORS),
    VITE_RECAPTCHA_ENTERPRISE_KEY: env(import.meta.env.VITE_RECAPTCHA_ENTERPRISE_KEY),
    VITE_APPCHECK_DEBUG: import.meta.env.DEV ? env(import.meta.env.VITE_APPCHECK_DEBUG) : undefined,
  }));
  // Remote Config: defaults until the fetch lands, then the store's values (its kill switch included).
  const { policy } = remotePolicy(fb);
  const device = new FirebaseAIClient('L1', { app: fb.app });
  const cloud = new FirebaseAIClient('L2', { app: fb.app, model: () => policy().cloudModel });
  const builderCloud = new FirebaseAIClient('L2', {
    app: fb.app, model: () => policy().builderModel, fallbackModel: () => policy().cloudModel, maxOutputTokens: BUILDER_MAX_OUTPUT_TOKENS, timeoutMs: BUILDER_TIMEOUT_MS,
  });
  const quota = createQuotaStore({
    limits: () => policy().quotas,
    load: async () => {
      try { return (JSON.parse(localStorage.getItem(QUOTA_KEY) ?? 'null') as QuotaState | null) ?? undefined; } catch { return undefined; }
    },
    save: async (s) => { try { localStorage.setItem(QUOTA_KEY, JSON.stringify(s)); } catch { /* counts stay in memory */ } },
  });
  // VITE_EXTENSION_ID, or on the dev server `?ext=<id>` from chrome://extensions, else the dev build's fixed id.
  const extensionId = extensionIdFrom(env(import.meta.env.VITE_EXTENSION_ID), import.meta.env.DEV, location.search);
  const bridge = createSiteBridge({ extensionId, pageOrigin: location.origin, fetchSame: fetchSameOrigin });

  const deps: AppDeps = {
    device, cloud, builderCloud, quota,
    // A getter, as in the extension: each run's copy of deps ({ ...deps, notify }) takes the policy current then.
    get policy() { return policy(); },
    store: createHybridStore(fb),
    fetchPage: bridge.fetchPage,
    readPage: bridge.readPage,
    renders: bridge.renders,
    sites: bridge.sites,
    loadDoc: renderDoc,
    nano: nanoControls(device),
    cloudStatus: async () => (await cloud.available() ? { ok: true } : { ok: false, ...(cloud.reason && { reason: cloud.reason }) }),
    ...(typeof Notification !== 'undefined' && {
      notifications: {
        permission: () => Notification.permission,
        request: () => Notification.requestPermission(),
        show: (title: string, body: string) => { try { new Notification(title, { body }); } catch { /* the in-app toast still shows */ } },
      },
    }),
    demo: {
      get: () => demoJson(),
      set: (patch) => demoJson({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }),
    },
    // Dev server only: pages where no price was found go to .build/page-snapshots (see vite.config.ts).
    ...(import.meta.env.DEV && { snapshot: snapshotSender(import.meta.env.DEV) }),
    // Dev server only: each entry is appended to .build/hybrid-runs.json (see vite.config.ts).
    ...(import.meta.env.DEV && {
      log: (entry: unknown) => {
        void fetch('/__hybrid-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ at: new Date().toISOString(), ...(entry as object) }) }).catch(() => {});
      },
    }),
  };
  return { deps, extensionId };
}

/** In-tab schedules (the default), plus "Move to the Once extension" above My automations. */
export function createWebHost(extensionId: string | undefined): AppHost {
  return { MineTop: (p: MineSlotProps) => createElement(MoveToExtension, { ...p, extensionId }) };
}
