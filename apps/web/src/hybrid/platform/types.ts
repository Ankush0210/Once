// What the Once app needs from the place it runs: the web page (localStorage, in-tab timers) or the Once extension's
// side panel (chrome.storage shared with background runs, chrome.alarms). Type-only imports, so no runtime cycle.
import type { ComponentType, ReactNode } from 'react';
import type { Tone } from '@once/ui';
import type { ScheduleInfo } from '../components/MyAutomations';
import type { Install } from '../storage';

/** Synchronous key-value store behind storage.ts. Web: localStorage. Extension: a chrome.storage.local cache loaded before render. */
export interface HybridKV {
  get(key: string): string | null;
  /** Fire-and-forget. A write that fails leaves the page working this session. */
  set(key: string, value: string): void;
  /** `key` changed (another context, or another writer in this one). Web: never fires. */
  subscribe(fn: (key: string) => void): () => void;
}

export interface ScheduleWant { id: string; everyMs: number; paused: boolean }

/** Runs installs on a schedule. Web: in-tab timers (createScheduler). Extension: chrome.alarms, then the offscreen document. */
export interface ScheduleHost {
  /** Called with every runnable install whenever installs change; `paused` also holds an install while its setup dialog is open. */
  sync(wanted: ScheduleWant[]): void;
  /** Runs now in this page, unless the install is already running anywhere (then it is ignored). */
  runNow(id: string): Promise<void>;
  info(): Record<string, ScheduleInfo>;
  subscribe(fn: () => void): () => void;
  stop(): void;
}

/** A note the place it runs adds to one install's card (the extension: "Needs your OK"). */
export interface CardFlag {
  text: string;
  tone: 'warn' | 'neutral';
  /** The person must act: also counted on the My automations tab. */
  needsYou?: boolean;
}

export interface MineSlotProps {
  installs: Install[];
  patch(id: string, p: Partial<Install>): void;
  runNow(id: string): void;
  toast(tone: Tone, text: string): void;
}

/** What App needs beyond AppDeps. Every field optional; the defaults are the web page's. */
export interface AppHost {
  /** `task` is App's own run of one install (records it, saves state, toasts). Default: webSchedules. */
  schedules?: (task: (id: string) => Promise<void>) => ScheduleHost;
  /** Replaces the header's "Back to the site" link. */
  headerLink?: ReactNode;
  /** Above My automations. Web: MoveToExtension. Extension: NeedsYou (pending OKs plus the import confirm). */
  MineTop?: ComponentType<MineSlotProps>;
  /** Replaces My automations' "runs while this tab is open". */
  scheduleNote?: string;
  /** A hook: notes for install cards, by install id. Web: none. */
  useCardFlags?: () => Record<string, CardFlag>;
}
