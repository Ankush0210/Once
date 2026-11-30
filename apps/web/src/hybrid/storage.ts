// Installed automations and the run ledger, kept in localStorage on the web page and in chrome.storage in the
// extension (platform/kv.ts). Reads are validated loosely at this boundary: anything malformed is dropped, not trusted.
import type { Json, Recipe } from '@once/spec';
import type { PriceBinding } from './candidates';
import type { CatalogId, FieldValues } from './catalog';
import { hybridKV } from './platform/kv';

export type LedgerLevel = 'L0' | 'L1' | 'L2';

export interface LedgerEntry {
  id: string;
  at: number;
  installId: string;
  automation: string;
  /** setup, check, heal, decide, extract, rewrite … */
  step: string;
  level: LedgerLevel;
  ms: number;
  ok: boolean;
  result: string;
  reason: string;
  calls: { L1: number; L2: number };
  /** Exactly what was sent to the cloud, when anything was. */
  sent?: string;
  /**
   * DEV fixture only: the model answer was scripted, so no model ran and the time is not a model's. Shown with a
   * SIMULATED tag and left out of medians. Real runs never set it.
   */
  simulated?: boolean;
}

export interface LastRun { at: number; ok: boolean; level: LedgerLevel; result: string }

export interface InstallState {
  binding?: PriceBinding;
  snapshot?: string;
  /** True after an alert for the current drop; reset when the price goes back up. */
  belowNotified?: boolean;
  last?: LastRun;
  /** State an item in items/<key>/ saves for itself; only that item reads it. */
  data?: { [key: string]: Json };
}

export interface Install {
  id: string;
  catalogId: CatalogId | 'custom';
  title: string;
  fields: FieldValues;
  /** Let runs use cloud AI when Nano cannot help. Off by default. */
  allowCloud: boolean;
  paused: boolean;
  createdAt: number;
  /** Recipes built on the Create tab, or got from the store. */
  recipe?: Recipe;
  /** Set only for installs from the store: which listing and version, for install and run counts. */
  listing?: { id: string; version: string; authorName: string; price: { amount: number; currency: 'USD' } };
  state: InstallState;
  /**
   * Bumped when its page or setup changes (URL edit, setup run again). A run that started before the bump
   * belongs to the old page, so its result is logged but not saved over the new state.
   */
  configRev?: number;
}

export const LEDGER_MAX = 300;
export const KEYS = { installs: 'once.installs.v1', ledger: 'once.ledger.v1' } as const;

function read<T>(key: string, ok: (v: unknown) => v is T): T[] {
  try {
    const v: unknown = JSON.parse(hybridKV().get(key) ?? '[]');
    return Array.isArray(v) ? v.filter(ok) : [];
  } catch {
    return [];
  }
}

function write(key: string, value: unknown): void {
  try { hybridKV().set(key, JSON.stringify(value)); } catch { /* storage full or blocked: the page still works this session */ }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInstall = (v: unknown): v is Install =>
  isObj(v) && typeof v.id === 'string' && typeof v.catalogId === 'string' && typeof v.title === 'string' && isObj(v.fields) && isObj(v.state);
const isEntry = (v: unknown): v is LedgerEntry =>
  isObj(v) && typeof v.id === 'string' && typeof v.at === 'number' && typeof v.level === 'string' && isObj(v.calls);

/** Another context (the extension's background runs) changed `key`. Web: never fires. */
export const onStoredChange = (fn: (key: string) => void): (() => void) => hybridKV().subscribe(fn);

export const loadInstalls = (): Install[] => read(KEYS.installs, isInstall);
export const saveInstalls = (all: Install[]) => write(KEYS.installs, all);
export const loadLedger = (): LedgerEntry[] => read(KEYS.ledger, isEntry).slice(-LEDGER_MAX);
export const saveLedger = (all: LedgerEntry[]) => write(KEYS.ledger, all.slice(-LEDGER_MAX));

/** Appends and keeps the newest LEDGER_MAX entries. */
export const appendLedger = (all: LedgerEntry[], e: LedgerEntry): LedgerEntry[] => [...all, e].slice(-LEDGER_MAX);

export interface LedgerSummary { runs: number; noModel: number; nanoCalls: number; cloudCalls: number; simulated: number }

export function summarizeLedger(all: LedgerEntry[]): LedgerSummary {
  return {
    runs: all.length,
    simulated: all.filter((e) => e.simulated).length,
    noModel: all.filter((e) => e.calls.L1 + e.calls.L2 === 0).length,
    nanoCalls: all.reduce((n, e) => n + e.calls.L1, 0),
    cloudCalls: all.reduce((n, e) => n + e.calls.L2, 0),
  };
}

export const uid = (prefix: string) =>
  `${prefix}-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)}`;
