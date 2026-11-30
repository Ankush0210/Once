// Following one run from the side panel (E6 dry run, E7 run now) and grouping the ledger by run (E8).
// A run's ledger entries arrive through chrome.storage (written by whichever context runs it). Its RunResult comes
// as a RUN_RESULT message from the offscreen document, or, for runs inside this panel, as a window event: Chrome
// does not deliver runtime.sendMessage back to the page that sent it.
import type { LedgerEntry, RunResultMsg } from '../../../shared/messages';
import { local } from '../../../shared/storage';

/** Dispatched on the panel's window by run/panel.ts when an in-panel run or resume ends (detail: RunResult). */
export const RUN_RESULT_EVENT = 'once:run-result';

export interface RunWatch {
  entries?(entries: LedgerEntry[]): void;
  result?(result: RunResultMsg): void;
}

const isRunResult = (raw: unknown, runId: string): RunResultMsg | undefined => {
  const msg = (raw as { msg?: { t?: unknown; result?: RunResultMsg } } | undefined)?.msg;
  return msg?.t === 'RUN_RESULT' && msg.result?.runId === runId ? msg.result : undefined;
};

/** Calls back with the run's ledger entries (every change) and its result (once). Returns an unsubscribe. */
export function watchRun(runId: string, cb: RunWatch): () => void {
  let live = true;
  let done = false;
  const mine = (all: LedgerEntry[] | undefined) => (all ?? []).filter((e) => e.runId === runId);
  const finish = (r: RunResultMsg) => { if (live && !done) { done = true; cb.result?.(r); } };
  void local.get('ledger').then((l) => { if (live) cb.entries?.(mine(l)); }, () => undefined);
  const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (live && area === 'local' && changes.ledger) cb.entries?.(mine(changes.ledger.newValue as LedgerEntry[] | undefined));
  };
  const onMessage = (raw: unknown): boolean => {
    const r = isRunResult(raw, runId);
    if (r) finish(r);
    return false;
  };
  const onEvent = (e: Event) => {
    const r = (e as CustomEvent<RunResultMsg>).detail;
    if (r?.runId === runId) finish(r);
  };
  chrome.storage.onChanged.addListener(onChanged);
  chrome.runtime.onMessage.addListener(onMessage);
  addEventListener(RUN_RESULT_EVENT, onEvent);
  return () => {
    live = false;
    chrome.storage.onChanged.removeListener(onChanged);
    chrome.runtime.onMessage.removeListener(onMessage);
    removeEventListener(RUN_RESULT_EVENT, onEvent);
  };
}

export interface RunGroup { runId: string; recipeId: string; at: number; entries: LedgerEntry[]; dryRun: boolean; leftDevice: boolean }

/** The ledger as runs, newest first; entries in the order they happened. */
export function groupRuns(ledger: LedgerEntry[] = []): RunGroup[] {
  const map = new Map<string, RunGroup>();
  for (const e of ledger) {
    const g = map.get(e.runId) ?? { runId: e.runId, recipeId: e.recipeId, at: e.at, entries: [], dryRun: false, leftDevice: false };
    g.entries.push(e);
    g.at = Math.max(g.at, e.at);
    g.dryRun ||= !!e.dryRun;
    g.leftDevice ||= e.leftDevice;
    map.set(e.runId, g);
  }
  return [...map.values()].sort((a, b) => b.at - a.at);
}

/** "Left this device" filter: only runs with cloud calls, and only those entries. */
export function leftDeviceOnly(groups: RunGroup[]): RunGroup[] {
  return groups.filter((g) => g.leftDevice).map((g) => ({ ...g, entries: g.entries.filter((e) => e.leftDevice) }));
}
