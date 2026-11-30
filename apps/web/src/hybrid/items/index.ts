// Store items that live in their own folder: items/<key>/ holds the catalog entry, setup and run logic, its card and
// result components; its tests are apps/web/test/items-<key>*.test.ts(x). This file is the ONE place they are
// registered: catalog.ts (CATALOG, catalogItem), App, MyAutomations, StoreTab, the site and runs.ts read it.
// The four built-ins (price-drop, results-watch, bill-reminder, polite-reply) stay in catalog.ts and runs.ts.
//
// Contract. A folder exports one `ItemModule`:
// - `item`: the CatalogItem. `item.id` is the folder key and the saved installs' catalogId, so it never changes
//   once shipped; add it to `ItemId` below. Its recipe must validate (test/items-registry.test.ts checks).
// - `plan`, `specs`: the store row's run plan and spec table (same on the site and in the app).
// - Scheduled items (`item.scheduled`) need `run`; `needsSetup` holds them off the schedule until setup is done.
// - Manual items run `runText` on pasted text, or the recipe's AI steps (runs.ts runTransform) when it is absent.
//   `input` labels the text box; `Result` shows a passed run. Side effects only on the person's click.
// - `setup` runs in the install dialog after the fields validate; absent means install saves the fields. Any cloud
//   call goes through `deps.confirmCloud` with the exact text, and the result's `entry` lands in the ledger.
// - `Card` adds a line to the installed card. Saved state the item owns goes in `InstallState.data` (JSON).
// - `run` may execute in the extension's offscreen document with no page open: no React, no localStorage, no
//   window.open; there `deps.cloud` reports unavailable and `confirmCloud` is absent. Act items never run unattended.
// Load order: catalog.ts and runs.ts import this file, so an item never imports them at runtime (`import type` is
// fine); demo page URLs come from ../../demo-origin. The registry test enforces this.
import type { ComponentType, ReactNode } from 'react';
import type { Json } from '@once/spec';
import type { CatalogItem } from '../catalog';
import type { RunDeps, SetupPhase } from '../configure-price';
import type { RunOutcome } from '../runs';
import type { Install, InstallState, LedgerEntry, LedgerLevel } from '../storage';
import { actForm, actShop } from './act';
import { article } from './article';
import { docs } from './docs';
import { posts } from './posts';

/** Setup → every run → if the page changes, with the level each uses; `null`: that moment never happens. */
export interface RunPlanLevels { setup: LedgerLevel | null; every: LedgerLevel; changed: LedgerLevel | null }

export interface ItemSetupContext {
  /** Includes `notify` and `confirmCloud` (shows exactly what is sent; true on Allow). */
  deps: RunDeps;
  /** The install being created or set up again, with its validated, parsed fields. */
  inst: Install;
  /** Adds a line to the dialog's progress list. */
  phase(p: SetupPhase): void;
  /** Aborted when the person cancels: stop, and send nothing more. */
  signal: AbortSignal;
}

export type ItemSetupResult =
  | { ok: true; state: InstallState; message: string; note?: string; entry?: LedgerEntry }
  | { ok: false; error: string; entry?: LedgerEntry };

export interface ItemResultProps {
  inst: Install;
  entry: LedgerEntry;
  output: Json;
  /** Announces the outcome of an action (saved, copied, could not …) under the result. */
  say(message: string): void;
}

export interface ItemCardProps {
  inst: Install;
  entries: LedgerEntry[];
  /** For a card's own run on the person's click: the app's deps, with confirmCloud where the page can ask. */
  deps?: RunDeps;
  /** Adds the run's ledger entry and saves its state on the install. */
  record?(o: RunOutcome): void;
}

/** An item's own run panel, shown in place of the shared text box (for input it cannot paste, like a photo). */
export interface ItemRunProps {
  inst: Install;
  /** The app's deps with notify and no confirmCloud: the panel asks for consent itself, with what is sent in view. */
  deps: RunDeps;
  /** Adds the run's ledger entry and saves its state on the install. */
  record(o: RunOutcome): void;
  disabled?: string | undefined;
  /** The card's other controls (Settings, Remove). */
  actions?: ReactNode;
}

export interface ItemModule {
  item: CatalogItem;
  plan: RunPlanLevels;
  /** [label, value] rows: "You give", then what it checks or outputs. */
  specs: [string, string][];
  setup?(ctx: ItemSetupContext): Promise<ItemSetupResult>;
  /** Overrides the dialog's progress wording for this item's setup. */
  phaseText?: Partial<Record<SetupPhase, string>>;
  /** One scheduled run. */
  run?(deps: RunDeps, inst: Install): Promise<RunOutcome>;
  needsSetup?(inst: Install): boolean;
  /**
   * A run's state is saved over the install's state as it is then: keeps what the person added meanwhile (a card's
   * own result) that the run, started before it, does not have. Absent: the run's state as it is.
   */
  keep?(now: InstallState, run: InstallState): InstallState;
  /** A scheduled item's cells on the schedule board: when it alerts, and what the last read found. */
  board?(inst: Install): { when: string; last?: string };
  /** One manual run on pasted text. */
  runText?(deps: RunDeps, inst: Install, text: string): Promise<RunOutcome>;
  /** `runText` can fall back to the cloud with consent, so a run may start while Nano is not ready (cloud help on). */
  cloudFallback?: boolean;
  input?: { label: string; sample?: string };
  Result?: ComponentType<ItemResultProps>;
  Card?: ComponentType<ItemCardProps>;
  Run?: ComponentType<ItemRunProps>;
}

/** The registered items' ids, one per module in ITEMS. */
export type ItemId = 'posts' | 'docs' | 'article' | 'act' | 'act-form';

/** Store order after the built-ins. */
export const ITEMS: readonly ItemModule[] = [posts, docs, article, actShop, actForm];

export const itemFor = (id: string): ItemModule | undefined => ITEMS.find((m) => m.item.id === id);
