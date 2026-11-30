// Installed recipes in chrome.storage.local (LLD §11.4) for the Install, Library, Activity and Inbox pages: a hook
// that follows storage changes from any context, the Library's changes (on/off, unattended, driver, inputs) and
// uninstall. Every change that can move a schedule tells the service worker (SCHEDULES_CHANGED → syncAlarms).
import { useEffect, useState } from 'react';
import type { Binding, Json, Level } from '@once/spec';
import { bindingsKey, pendingKey, type InstalledRecipe, type LocalShape } from '../../../shared/keys';
import { emit, type LedgerEntry } from '../../../shared/messages';
import { local } from '../../../shared/storage';
import { askFor, releasePermissions, type PermissionAsk } from '../install/permissions';

type Key = keyof LocalShape & string;

/** One storage key, kept current with chrome.storage.onChanged. `undefined` while loading. */
export function useLocalKey<K extends Key>(key: K): { value: LocalShape[K] | undefined; loaded: boolean } {
  const [state, setState] = useState<{ value: LocalShape[K] | undefined; loaded: boolean }>({ value: undefined, loaded: false });
  useEffect(() => {
    let live = true;
    void local.get(key).then((value) => { if (live) setState({ value, loaded: true }); }, () => { if (live) setState({ value: undefined, loaded: true }); });
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && key in changes) setState({ value: changes[key]!.newValue as LocalShape[K] | undefined, loaded: true });
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => { live = false; chrome.storage.onChanged.removeListener(onChanged); };
  }, [key]);
  return state;
}

export const useInstalled = () => useLocalKey('installed');

/** A stopped result for a paused run: the service worker then closes the run's tab in the run window (sw/router.ts). */
function endPausedRun(runId: string): void {
  emit('all', {
    t: 'RUN_RESULT',
    result: {
      runId, status: 'stopped', error: { code: 'DISABLED', message: 'the automation was uninstalled' },
      outputs: {}, calls: { L1: 0, L2: 0 }, levels: {}, staleBindings: [], ms: 0,
    },
  });
}

/** Alarms follow `installed` (sw/alarms.ts syncAlarms). Fire-and-forget: the service worker may be asleep. */
export const schedulesChanged = (): void => emit('sw', { t: 'SCHEDULES_CHANGED' });

export async function getInstalled(id: string): Promise<InstalledRecipe | undefined> {
  return (await local.get('installed'))?.[id];
}

/** Changes one installed record. Returns the new record, or undefined when it is not installed. */
export async function patchInstalled(id: string, patch: Partial<InstalledRecipe>): Promise<InstalledRecipe | undefined> {
  let next: InstalledRecipe | undefined;
  await local.update('installed', (all = {}) => {
    const cur = all[id];
    if (!cur) return all;
    next = { ...cur, ...patch };
    return { ...all, [id]: next };
  });
  if (next && ('enabled' in patch || 'unattended' in patch || 'recipe' in patch)) schedulesChanged();
  return next;
}

export const setEnabled = (id: string, enabled: boolean) => patchInstalled(id, { enabled });
export const setUnattended = (id: string, unattended: boolean) => patchInstalled(id, { unattended });
export const setDriver = (id: string, driver: InstalledRecipe['driver']) => patchInstalled(id, { driver });
export const saveInputs = (id: string, inputs: Record<string, Json>) => patchInstalled(id, { inputs });

export async function saveBindings(id: string, bindings: Record<string, Binding>): Promise<void> {
  await local.set(bindingsKey(id), bindings);
}

export interface UninstallReport { removedKeys: string[]; released: PermissionAsk }

/**
 * Removes everything the recipe left on this device: the installed record, bindings, snapshots, its key/value
 * store, pending re-locates, consent choices, its schedule and alarm, queued steps and open inbox items, paused runs
 * (their tabs close), and the Chrome permissions no other installed recipe needs. The ledger stays (it is the
 * person's history).
 */
export async function uninstall(id: string): Promise<UninstallReport> {
  const all = (await local.get('installed')) ?? {};
  const inst = all[id];
  const rest = Object.fromEntries(Object.entries(all).filter(([k]) => k !== id));
  await local.set('installed', rest);
  const stored = await chrome.storage.local.get(null);
  // Paused runs (`runs:<runId>`, waiting for an approval) end too: nothing could resume them once the approval is gone.
  const pausedRuns = Object.keys(stored).filter((k) => k.startsWith('runs:') && (stored[k] as { recipeId?: unknown } | null)?.recipeId === id);
  const removedKeys = Object.keys(stored).filter((k) =>
    k === bindingsKey(id) || k === pendingKey(id) || k.startsWith(`snap:${id}:`) || k.startsWith(`store:${id}:`) || pausedRuns.includes(k));
  if (removedKeys.length) await chrome.storage.local.remove(removedKeys);
  for (const k of pausedRuns) endPausedRun(k.slice('runs:'.length));
  await local.update('schedules', (s = {}) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== id)));
  await local.update('consent', (c = {}) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== id)));
  await local.update('queue', (q = []) => q.filter((x) => x.recipeId !== id));
  await local.update('inbox', (items = []) => items.map((x) => (x.recipeId === id && x.status === 'open' ? { ...x, status: 'dismissed' as const } : x)));
  try { await chrome.alarms.clear(`recipe:${id}`); } catch { /* the service worker resyncs below */ }
  schedulesChanged();
  const released = inst
    ? await releasePermissions(askFor(inst.recipe, inst.inputs), Object.values(rest).map((o) => askFor(o.recipe, o.inputs)))
    : { permissions: [], origins: [] };
  return { removedKeys, released };
}

// ---- Ledger summaries -------------------------------------------------------------------------------

const RANK: Record<string, number> = { skipped: 0, code: 1, L0: 1, L1: 2, L2: 3 };

/** The highest model level a set of entries used ('code' and L0 both mean no model). */
export function highestLevel(entries: Pick<LedgerEntry, 'level'>[]): Level | 'code' | undefined {
  let best: LedgerEntry['level'] | undefined;
  for (const e of entries) if (e.level !== 'skipped' && (best === undefined || RANK[e.level]! > RANK[best]!)) best = e.level;
  return best === 'skipped' ? undefined : best;
}

export interface LastRun { runId: string; at: number; level: Level | 'code' | undefined; failed: boolean; dryRun: boolean }

/** The newest run of each recipe in the ledger. */
export function lastRuns(ledger: LedgerEntry[] = []): Record<string, LastRun> {
  const out: Record<string, LastRun> = {};
  const byRun = new Map<string, LedgerEntry[]>();
  for (const e of ledger) byRun.set(e.runId, [...(byRun.get(e.runId) ?? []), e]);
  for (const [runId, es] of byRun) {
    const at = Math.max(...es.map((e) => e.at));
    const id = es[0]!.recipeId;
    if (out[id] && out[id].at > at) continue;
    out[id] = { runId, at, level: highestLevel(es), failed: es.some((e) => e.verdict === 'fail'), dryRun: es.some((e) => e.dryRun) };
  }
  return out;
}
