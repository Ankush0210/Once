// Storage keys and their shapes (LLD §11.4). chrome.storage.local unless marked session.
import type { Binding, Json, Recipe, TestCase, TestReport } from '@once/spec';
import type { ConsentState, QueuedStep, QuotaState } from '@once/ai';
import type { LedgerEntry } from './messages';
import type { InboxItem } from './inbox';

export interface InstalledRecipe {
  recipe: Recipe;
  hash: string;
  version: string;
  inputs: Record<string, Json>;
  installedAt: number;
  enabled: boolean;
  unattended: boolean;
  driver: 'dom' | 'cdp';
}

/** A newer store version that was not applied on its own, and why. */
export interface UpdateFlag { version: string; reasons: string[] }

export interface ScheduleEntry { lastRunAt?: number; nextAt: number; running?: boolean }
export interface Snapshot { hash: string; text: string; at: number }   // text ≤ 20k chars
export interface Draft { recipe: Recipe; testCases: TestCase[]; lastReport?: TestReport; updatedAt: number }

export const SNAPSHOT_MAX_CHARS = 20_000;

export interface LocalShape {
  installed: Record<string, InstalledRecipe>;
  schedules: Record<string, ScheduleEntry>;
  ledger: LedgerEntry[];
  inbox: InboxItem[];
  consent: ConsentState;
  quota: QuotaState;
  queue: QueuedStep[];
  drafts: Record<string, Draft>;
  schemaVersion: number;
  /** Store update check (PLAN §8.1): when it last ran and the updates that wait for the person (more access, new settings). */
  updates: { checkedAt: number; flagged: Record<string, UpdateFlag> };
  /** When the starter pack (PLAN §9, recipes 1–6) was pre-installed; set once so an uninstall sticks. */
  starterPackAt: number;
  /**
   * Product pages the person allowed the web store to read (site-access window), per site pattern. READ_PAGE reads
   * only these exact pages. `onlyHere`: Chrome's grant for the site came from that window, not from a recipe install,
   * so page_visit triggers ignore it (sw/page-visit.ts).
   */
  readSites: Record<string, { urls: string[]; onlyHere: boolean }>;
  /** Test builds only: the FakeAIClient script (fakeClientsFromJson input). */
  __fakeAiScript: unknown;
  /** Test builds only: every prompt the fake clients received, so E2E can compare it with what the UI showed. */
  __fakeAiCalls: { level: 'L1' | 'L2'; text: string; userText: string; at: number }[];
  [k: `bindings:${string}`]: Record<string, Binding>;
  [k: `creatorBindings:${string}`]: Record<string, Binding>;
  [k: `snap:${string}`]: Snapshot;
  [k: `store:${string}`]: Json;
  /** Re-located targets and L1/L2 field values per binding from recent runs, for heal (B7; @once/configure PendingStore). */
  [k: `pending:${string}`]: { locators?: Record<string, Record<string, unknown>>; fields?: Record<string, Record<string, unknown>> };
  /** RunState of a paused run (owned by @once/runtime). */
  [k: `runs:${string}`]: Json;
  /** The Once app's installs, run ledger and "needs your OK" list, as JSON strings (apps/web/src/hybrid/storage.ts shapes). */
  'once.installs.v1': string;
  'once.ledger.v1': string;
  'once.pending.v1': string;
  /** Its schedules (sw/once.ts): one alarm `hy:<id>` per entry that is not paused. */
  hySchedules: Record<string, HySchedule>;
}

export interface HySchedule { everyMs: number; paused: boolean; lastRunAt?: number; nextAt: number | null }
export interface HyImport { id: string; origin: string; installs: unknown[]; at: number; state: 'waiting' | 'done' | 'cancelled' }

/** chrome.storage.session: survives service-worker restarts, cleared when the browser closes. */
export interface SessionShape {
  runWindowId: number;
  /** Tabs the service worker opened per run, closed when the run ends. */
  runTabs: Record<string, number[]>;
  /** Tabs being recorded (Studio recorder); re-armed after navigation. */
  recTabs: number[];
  [k: `notif:${string}`]: { url?: string };
  /**
   * A page the side panel should show once (the web store's OPEN_INSTALL): the panel navigates there and removes it.
   * The panel's default path never changes, so later toolbar clicks still open the usual home page.
   */
  panelRoute: { path: string; at: number };
  /** The Once app's tab to show once (a notification click, a move from the web page): shared/once-route.ts. */
  onceRoute: { path: string; at: number };
  /** The one open site-access window, and when each site was last asked for (ASK_SITE limits both). */
  siteAccess: { windowId?: number; asks: Record<string, number> };
  /** Once app installs running now, and where; an entry older than five minutes is stale. */
  hyRunning: Record<string, { owner: 'panel' | 'offscreen'; at: number }>;
  /** Installs the Once web page asked to move here (IMPORT_INSTALLS), until the person answers in the panel. */
  hyImport: HyImport;
  /** Whether Gemini Nano answers in the offscreen document [VERIFY]; scheduled runs that need it go to an open panel otherwise. */
  hyOffscreenNano: { ok: boolean; reason?: string; at: number };
}

export const KEYS = {
  installed: 'installed', schedules: 'schedules', ledger: 'ledger', inbox: 'inbox', consent: 'consent',
  quota: 'quota', queue: 'queue', drafts: 'drafts', schemaVersion: 'schemaVersion', fakeAiScript: '__fakeAiScript',
} as const satisfies Record<string, keyof LocalShape>;

export const bindingsKey = (recipeId: string) => `bindings:${recipeId}` as const;
export const creatorBindingsKey = (draftId: string) => `creatorBindings:${draftId}` as const;
export const snapKey = (recipeId: string, key: string) => `snap:${recipeId}:${key}` as const;
export const storeKey = (recipeId: string, key: string) => `store:${recipeId}:${key}` as const;
export const pendingKey = (recipeId: string) => `pending:${recipeId}` as const;
export const runKey = (runId: string) => `runs:${runId}` as const;
export const notifKey = (id: string) => `notif:${id}` as const;
