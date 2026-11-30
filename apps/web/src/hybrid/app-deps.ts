// What the Once page needs from its host. main.tsx wires the real Firebase AI Logic clients and browser APIs;
// tests pass fakes.
import type { DemoPageState } from '../../../demo-apps/server/pages';
import type { RunDeps } from './configure-price';
import type { SiteAccess } from './site-bridge';
import type { HybridStore } from './store/types';

export type NanoState = 'available' | 'downloadable' | 'downloading' | 'unavailable';
export interface NanoStatus { state: NanoState; reason?: string }

export interface AppDeps extends Omit<RunDeps, 'notify'> {
  nano: {
    status(): Promise<NanoStatus>;
    /** Downloads the model. Call from a click (Chrome needs a user gesture). */
    prepare(onProgress: (fraction: number) => void): Promise<void>;
  };
  cloudStatus(): Promise<{ ok: boolean; reason?: string }>;
  /** Browser notifications; absent when the browser has none. */
  notifications?: {
    permission(): NotificationPermission;
    request(): Promise<NotificationPermission>;
    /** A click opens `url` where the platform can (the extension); the web page ignores it. */
    show(title: string, body: string, url?: string): void;
  };
  /** The local demo pages' controls; absent where there are none (release extension builds). */
  demo?: {
    get(): Promise<DemoPageState>;
    set(patch: Partial<DemoPageState> | { reset: true }): Promise<DemoPageState>;
  };
  /** DEV fixture only: the AI clients are scripted, so every run that asks a model is marked simulated. */
  simulated?: boolean;
  /** Other sites are read through the Once extension, after the person allows each one; absent in tests of demo pages. */
  sites?: SiteAccess;
  /**
   * The store (listings, publish, test-mode orders); absent where Firebase is not connected and in most tests. The DEV
   * fixture keeps it, but sends no run receipts (App onManual) and labels a publish's report "fake AI (local)".
   */
  store?: HybridStore;
  /** Dev only: appends to .build/hybrid-runs.json. */
  log?: (entry: unknown) => void;
}

export type { DemoPageState };
