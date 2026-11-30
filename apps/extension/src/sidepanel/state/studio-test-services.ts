// What the Studio Tests, Debug and Publish tabs and the creator dashboard need from the rest of the extension.
// The route owner provides it once (StudioServicesProvider); tests pass fakes. Real wiring: studio-test-wiring.ts.
import { createContext, createElement, useContext, type ReactNode } from 'react';
import type { AIClient, ConsentAnswer, ConsentRequest, ConsentStore, Policy, QuotaStore } from '@once/ai';
import type { ConfirmRequest, HostAdapter, LocatorEngine, RunContext, TabDriver } from '@once/runtime';
import type { Binding, ImageRef, Json, Recipe, Result } from '@once/spec';
import type {
  Daily, Listing, Order, PublishRecipeRequest, PublishRecipeResponse, Review, StoreError, UserProfile,
} from '@once/store-client/types';
import type { LedgerEntry } from '../../shared/messages';
import type { ConfigureSummary, Driver, Layout } from './studio-test-runner';

/** The store calls the Studio uses; bound to @once/store-client in studio-test-wiring.ts. */
export interface StudioStoreApi {
  account(): Promise<{ uid: string | null; googleLinked: boolean; profile?: UserProfile }>;
  publish(req: PublishRecipeRequest): Promise<Result<PublishRecipeResponse, StoreError>>;
  /** Gets a signed upload URL for the icon and uploads it; returns the uploadId for publish. */
  uploadIcon(recipeId: string, png: Blob): Promise<Result<string, StoreError>>;
  myListings(): Promise<Result<Listing[], StoreError>>;
  daily(recipeId: string, days: number): Promise<Result<Daily[], StoreError>>;
  reviews(recipeId: string): Promise<Result<Review[], StoreError>>;
  reply(recipeId: string, reviewerUid: string, text: string): Promise<Result<unknown, StoreError>>;
  sales(): Promise<Result<Order[], StoreError>>;
}

export interface StudioServices {
  device: AIClient;
  cloud: AIClient;
  /** The builder's cloud client (builder_model, higher token budget). */
  builderClient: AIClient;
  policy: () => Policy;
  /** Remote Config `publish_min_pass_rate`. */
  publishMinPassRate: number;
  quota: QuotaStore;
  consentStore: ConsentStore;
  /** A tab driver (dom or cdp) for act tests and the debugger; null when this build has none. */
  tabs?: (driver: Driver) => Promise<TabDriver | null>;
  /** Overrides the real locator engine the bench and debugger build per run. */
  locate?: LocatorEngine;
  /** The real act step executors (`createActSteps`); missing means the global step registry (tests). */
  executors?: RunContext['executors'];
  /** The side panel HostAdapter for debug runs, so code steps act for real when dry run is off. */
  host?: (recipeId: string, confirm: (req: ConfirmRequest) => Promise<boolean>) => HostAdapter;
  layoutUrl?: (layout: Layout) => string | null;
  screens?: { put(img: ImageRef): Promise<string>; get(id: string): Promise<ImageRef | undefined> };
  /** The configure test (LLD §8.3); missing until the configure engine is wired. */
  configureTest?: (
    recipe: Recipe, bindings: Record<string, Binding>,
    o: { inputs: Record<string, Json>; consentAsk: (req: ConsentRequest) => Promise<ConsentAnswer> },
  ) => Promise<Result<{ summary: ConfigureSummary; bindings: Record<string, Binding> }, string>>;
  store?: StudioStoreApi;
  /** Why `store` is missing (e.g. not connected). */
  storeReason?: string;
  /** The local run ledger (dashboard failure rate per step, heal events). */
  ledger: () => Promise<LedgerEntry[]>;
  /** The installed or draft recipe with this id, for step names on the dashboard. */
  localRecipe?: (id: string) => Promise<Recipe | undefined>;
  allowLocalhost: boolean;
  now?: () => number;
}

const Ctx = createContext<StudioServices | null>(null);

export function StudioServicesProvider({ value, children }: { value: StudioServices; children: ReactNode }) {
  return createElement(Ctx.Provider, { value }, children);
}

export function useStudioServices(): StudioServices {
  const s = useContext(Ctx);
  if (!s) throw new Error('StudioServicesProvider is missing');
  return s;
}
