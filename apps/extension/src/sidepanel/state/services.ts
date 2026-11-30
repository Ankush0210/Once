// What side panel pages need from the rest of the extension, behind one React context so pages are testable:
// the store (store-client bound to this context's Firebase handle), a run starter, the builder, the configurer,
// the dialog host and toasts. Real wiring: wiring.ts. Tests pass fakes (test/shell-fixtures.tsx).
import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { Builder } from '@once/builder';
import type { Binding, ImageRef, Json, Recipe, Result } from '@once/spec';
import {
  adminAction, createTestOrder, currentUid, demoControl, ensureSignedIn, getDemoState, getIconUploadUrl, getListing,
  getListings, getReview, getRunMark, getUserProfile, getVersion, hasEntitlement, homeShelves, iconUrl, listByCategory,
  listByOwner, listDaily, listMyOrders, listNew, listReports, listReviews, listTop, listTrending, listVersions, loadRemoteConfig,
  onUserChanged, publishRecipe, recordInstall, replyReview, reportListing, reportRun, searchListings,
  signInLocalGoogle, signInWithChromeIdentity, signOut, submitReview, type OnceFirebase,
} from '@once/store-client';
import { send, type Pong } from '../../shared/messages';
import type { ConsentAsk, DialogHost } from './dialogs';
import type { StudioServices } from './studio-test-services';
import type { Toaster } from './toasts';

// ---- Store ------------------------------------------------------------------------------------------

const STORE_FNS = {
  getListing, getListings, listTop, listByCategory, listTrending, listNew, listByOwner, homeShelves, searchListings,
  getVersion, listVersions, hasEntitlement, listReviews, getReview, getRunMark, listDaily, getUserProfile, listMyOrders, listReports,
  getDemoState, iconUrl, publishRecipe, recordInstall, reportRun, submitReview, replyReview, createTestOrder,
  reportListing, adminAction, getIconUploadUrl, demoControl, ensureSignedIn, signInWithChromeIdentity,
  signInLocalGoogle, signOut, currentUid, onUserChanged, loadRemoteConfig,
};
export type StoreFnName = keyof typeof STORE_FNS;
export const STORE_FN_NAMES = Object.keys(STORE_FNS) as StoreFnName[];

type Bound<F> = F extends (fb: never, ...a: infer A) => infer R ? (...a: A) => R : never;

/**
 * @once/store-client with this context's Firebase handle already applied: `store.getListing(id)` is
 * `getListing(fb, id)`. Every read and callable returns Result<T, StoreError> and never throws.
 */
export type StoreApi = { readonly fb: OnceFirebase; readonly local: boolean } & { [K in StoreFnName]: Bound<(typeof STORE_FNS)[K]> };

export function bindStore(fb: OnceFirebase): StoreApi {
  const fns = Object.fromEntries(STORE_FN_NAMES.map((k) => [k, (...a: unknown[]) => (STORE_FNS[k] as (...x: unknown[]) => unknown)(fb, ...a)]));
  return { ...fns, fb, local: fb.local } as StoreApi;
}

// ---- Runs, configure ----------------------------------------------------------------------------------

/** `triggerUrl`: a page_visit recipe's page, when a retry runs it again (otherwise the active tab). */
export interface RunOpts { mode: 'foreground' | 'background'; dryRun?: boolean; inputs?: Record<string, Json>; triggerUrl?: string }

/** Starts installed recipes and resumes paused ones. The result of a run arrives later as RUN_RESULT. */
export interface RunStarter {
  start(recipeId: string, opts: RunOpts): Promise<Result<{ runId: string }>>;
  resume(runId: string, decision: 'approve' | 'reject'): Promise<Result<{ runId: string }>>;
}

/** Default starter: RUN / RESUME to the service worker, which hands them to the offscreen runner (B3). */
export function messageRunStarter(): RunStarter {
  return {
    start: (recipeId, o) => send('sw', {
      t: 'RUN', recipeId, mode: o.mode, ...(o.dryRun !== undefined ? { dryRun: o.dryRun } : {}), ...(o.inputs ? { inputs: o.inputs } : {}),
      ...(o.triggerUrl ? { triggerUrl: o.triggerUrl } : {}),
    }),
    resume: (runId, decision) => send('sw', { t: 'RESUME', runId, decision }),
  };
}

/** A configure problem shown on the install screen (LLD §8.1), with "retry" and "skip, use on-device AI each run". */
export interface ConfigureIssue { bindingId: string; message: string; level?: 'L1' | 'L2' }

/**
 * LLD §8 Configurer with its ConfigureCtx (tabs, host, AI clients, consent, quota, policy) already bound by the
 * wiring, so pages only pass the recipe. Missing until the configure engine (D4) lands.
 */
export interface BoundConfigurer {
  configure(recipe: Recipe, inputs: Record<string, Json>, opts?: { onProgress?: (bindingId: string, level: 'L1' | 'L2') => void }): Promise<Result<Record<string, Binding>, ConfigureIssue[]>>;
  heal(binding: Binding, recipe: Recipe): Promise<Result<Binding>>;
}

// ---- The context ---------------------------------------------------------------------------------------

export interface AppServices {
  /** null when this context has no Firebase handle; `storeReason` says why. */
  store: StoreApi | null;
  storeReason?: string;
  runs: RunStarter;
  /** The Studio builder (every call L2 under the build quota, consent through `dialogs.buildConsent`). */
  builder: Builder | null;
  builderReason?: string;
  configurer: BoundConfigurer | null;
  configurerReason?: string;
  /**
   * Foreground heal of an installed binding with its install inputs and pending re-locates (run/deps healBinding).
   * The Inbox's "Repair now" prefers it over `configurer.heal`, which knows neither.
   */
  heal?: (recipeId: string, bindingId: string) => Promise<{ ok: boolean; via?: string; message: string; inboxId?: string }>;
  /** Services for the Studio Tests/Debug/Publish tabs and the dashboard (studio-test-services.ts). */
  studio: StudioServices | null;
  studioReason?: string;
  dialogs: DialogHost;
  toasts: Toaster;
  /** Remaining cloud quota for a consent dialog. */
  quotaFor?: (ask: ConsentAsk) => Promise<{ used: number; limit: number } | undefined>;
  /** The installed or draft recipe's title, for dialogs. */
  recipeTitle?: (recipeId: string) => Promise<string | undefined>;
  /** Screenshots (IndexedDB) for confirm dialogs and Activity. */
  screens?: { get(id: string): Promise<ImageRef | undefined> };
  /** Health check shown in the footer (E2E-01). */
  ping?: () => Promise<Result<Pong>>;
  /** Dev and test builds: show the eval page (#/eval). */
  devPages: boolean;
}

const Ctx = createContext<AppServices | null>(null);

export function AppServicesProvider({ value, children }: { value: AppServices; children: ReactNode }) {
  return createElement(Ctx.Provider, { value }, children);
}

export function useServices(): AppServices {
  const s = useContext(Ctx);
  if (!s) throw new Error('AppServicesProvider is missing');
  return s;
}

/** The dialog on screen (re-renders on change). */
export function useCurrentDialog(host: DialogHost) {
  return useSyncExternalStore(host.subscribe, host.current);
}

export function useToastList(toaster: Toaster) {
  return useSyncExternalStore(toaster.subscribe, toaster.list);
}
