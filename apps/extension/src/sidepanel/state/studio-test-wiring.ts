// Real StudioServices for the side panel. The Firebase handle comes from the caller (one init per context, LLD
// §11.6); without it the store is unavailable and AI falls back to clients that explain why. Policy and the publish
// pass rate come from Remote Config (shared/rc.ts); act steps use the real executors and the panel's HostAdapter.
import type { Policy } from '@once/ai';
import { configureRecipe } from '@once/configure';
import { createActSteps, type LocatorEngine, type TabDriver } from '@once/runtime';
import { err, ok, type Level } from '@once/spec';
import {
  currentUid, getIconUploadUrl, getUserProfile, isGoogleLinked, listByOwner, listDaily, listMyOrders, listReviews,
  publishRecipe, REMOTE_DEFAULTS, replyReview, storeError, uploadIcon, type OnceFirebase,
} from '@once/store-client';
import { createExtHost } from '../../drivers/ext-host';
import { chromeConsentStore } from '../../shared/consent-store';
import { ALLOW_LOCALHOST, DEMO_BASE_URL, cloudConfigStatus } from '../../shared/env';
import { aiClients } from '../../shared/firebase';
import { createScreenStore } from '../../shared/idb';
import { chromeQuotaStore } from '../../shared/quota-store';
import { policy as rcPolicy, rcValues } from '../../shared/rc';
import { local } from '../../shared/storage';
import type { StudioServices, StudioStoreApi } from './studio-test-services';
import type { Driver } from './studio-test-runner';

export function storeApi(fb: OnceFirebase): StudioStoreApi {
  const notSignedIn = () => err(storeError('UNAUTHENTICATED', 'Sign in to use the store.'));
  return {
    async account() {
      const uid = currentUid(fb);
      if (!uid) return { uid: null, googleLinked: false };
      const p = await getUserProfile(fb, uid);
      return { uid, googleLinked: isGoogleLinked(fb.auth.currentUser), ...(p.ok ? { profile: p.value } : {}) };
    },
    publish: (req) => publishRecipe(fb, req),
    async uploadIcon(recipeId, png) {
      const u = await getIconUploadUrl(fb, { recipeId });
      return u.ok ? uploadIcon(u.value, png) : u;
    },
    async myListings() {
      const uid = currentUid(fb);
      return uid ? listByOwner(fb, uid) : notSignedIn();
    },
    daily: (recipeId, days) => listDaily(fb, recipeId, days),
    reviews: (recipeId) => listReviews(fb, recipeId, 50),
    reply: (recipeId, reviewerUid, text) => replyReview(fb, { recipeId, reviewerUid, text }),
    sales: () => listMyOrders(fb, 'seller'),
  };
}

export interface WiringOpts {
  fb?: OnceFirebase;
  policy?: () => Policy;
  /** The tab driver factory (apps/extension/src/drivers) once it exists. */
  tabs?: (driver: Driver) => Promise<TabDriver | null>;
  locate?: LocatorEngine;
  configureTest?: StudioServices['configureTest'];
  /** Remote Config `publish_min_pass_rate`, when loaded. */
  publishMinPassRate?: number;
}

export async function createStudioServices(o: WiringOpts = {}): Promise<StudioServices> {
  const policy = o.policy ?? rcPolicy;
  // Same clients as runs (shared/firebase.ts): fakes in test builds, Firebase AI Logic with a handle, else
  // clients that say why (e.g. the demo- project has no cloud AI).
  const status = cloudConfigStatus();
  const reason = status.ok ? 'Firebase is not initialized in this context' : status.reason;
  const clients = await aiClients({ ...(o.fb ? { fb: o.fb } : {}), reason, policy });
  if (!clients.ok) throw new Error(clients.error.message);
  const { device, cloud, builder: builderClient } = clients.value;
  const screens = createScreenStore();
  const quota = chromeQuotaStore(() => policy().quotas);
  const consentStore = chromeConsentStore();
  const tabs = o.tabs;
  // The configure test (LLD §8.3): the real setup flow in Studio mode against the case's pages.
  const configureTest: StudioServices['configureTest'] = o.configureTest ?? (tabs ? async (recipe, _bindings, t) => {
    const driver = await tabs('dom');
    if (!driver) return err('the tab driver is not available in this build');
    const r = await configureRecipe(recipe, t.inputs, {
      tabs: driver, host: createExtHost({ recipeId: recipe.id, context: 'panel' }), device, cloud,
      consent: { store: consentStore, ask: t.consentAsk }, quota, policy, mode: 'studio', installId: recipe.id,
      allowLocalhost: ALLOW_LOCALHOST, parseDoc: (html) => new DOMParser().parseFromString(html, 'text/html'),
    });
    if (r.issues.length) return err(r.issues.map((i) => `${i.bindingId}: ${i.message}`).join('; '));
    const level: Level = r.total.L2Calls ? 'L2' : r.total.L1Calls ? 'L1' : 'L0';
    return ok({ summary: { ok: Object.keys(r.bindings).length, level, L2Calls: r.total.L2Calls }, bindings: r.bindings });
  } : undefined);
  return {
    device, cloud, builderClient, policy,
    publishMinPassRate: o.publishMinPassRate ?? rcValues().publish_min_pass_rate ?? REMOTE_DEFAULTS.publish_min_pass_rate,
    quota,
    consentStore,
    ...(tabs ? { tabs } : {}),
    ...(o.locate ? { locate: o.locate } : {}),
    executors: createActSteps({ saveScreenshot: (img) => screens.put(img) }),
    host: (recipeId, confirm) => createExtHost({ recipeId, context: 'panel', confirm }),
    ...(configureTest ? { configureTest } : {}),
    layoutUrl: (layout) => `${DEMO_BASE_URL}/demo/control?layout=${layout}`,
    screens,
    ...(o.fb ? { store: storeApi(o.fb) } : { storeReason: 'Not connected to the store in this context.' }),
    ledger: async () => (await local.get('ledger')) ?? [],
    localRecipe: async (id) => (await local.get('installed'))?.[id]?.recipe
      ?? Object.values((await local.get('drafts')) ?? {}).find((d) => d.recipe.id === id)?.recipe,
    allowLocalhost: ALLOW_LOCALHOST,
  };
}
