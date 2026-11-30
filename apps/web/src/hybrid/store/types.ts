import type { Result } from '@once/spec';
import type { CreateTestOrderResponse, CreatorSummary, Listing, ListOptions, PublishRecipeRequest, PublishRecipeResponse, ReportRunRequest, StoreError, Version } from '@once/store-client';
export type SR<T> = Promise<Result<T, StoreError>>;
export interface StoreUser { uid: string; name: string; google: boolean; sellerEligible: boolean }
export interface ListingView { listing: Listing; version: Result<Version, StoreError>; owned: boolean; mine: boolean }
export interface HybridStore {
  readonly emulators: boolean;
  user(): StoreUser | null;
  onUser(cb: (u: StoreUser | null) => void): () => void;
  signIn(email?: string, name?: string): SR<StoreUser>;   // emulator: email required; web: Google popup; extension: chrome.identity
  signOut(): Promise<void>;
  publish(req: PublishRecipeRequest): SR<PublishRecipeResponse>;
  search(text: string, o?: ListOptions): SR<Listing[]>;
  listing(id: string): SR<ListingView>;                   // owned = paid && (entitled || mine)
  buy(recipeId: string): SR<CreateTestOrderResponse>;     // test mode only
  recordInstall(recipeId: string, version: string): SR<{ ok: true }>;
  reportRun(req: ReportRunRequest): SR<{ ok: true }>;     // counts only
  creatorSummary(): SR<CreatorSummary>;                   // my listings (every status), 7-day runs from daily docs, test-mode sales
  grantSeller(): SR<{ ok: true }>;                        // local emulators only (demoStore): this account may set a fee
}
