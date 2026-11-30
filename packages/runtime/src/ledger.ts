// The run ledger (LLD §4.3): one entry per step execution, so every level choice and model call is explainable.
import type { Level, Risk } from '@once/spec';

export interface LedgerEntry {
  runId: string; recipeId: string; recipeVersion: string; stepId: string; item?: number; at: number;
  kind: string; level: Level | 'code' | 'skipped';
  attempt: number;                     // 1 device, 2 device retry, 3 cloud
  reason: string;                      // "binding rule failed (price not found) → Nano passed"
  ms: number; verdict?: 'pass' | 'fail'; failedChecks?: string[];
  risk?: Risk; detectedCommit?: boolean; dryRun?: boolean;
  target?: string; located?: { level: Level; score: number; name: string };
  leftDevice: boolean; sentPreview?: string;        // first 500 chars of exactly what was sent
  screenshotId?: string;                            // IndexedDB key, local only
  inputChars?: number;
}

export interface LedgerSink { write(entry: LedgerEntry): Promise<void> }

/** The extension keeps 1,000 entries in chrome.storage.local. */
export const LEDGER_LIMIT = 1000;

/** Appends to a ring buffer: the newest `limit` items are kept. */
export function pushRing<T>(list: T[], items: T[], limit: number): T[] {
  const next = list.concat(items);
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/** In-memory sink for tests and the eval page. */
export function memoryLedger(limit = LEDGER_LIMIT): LedgerSink & { entries: LedgerEntry[] } {
  const sink = {
    entries: [] as LedgerEntry[],
    async write(entry: LedgerEntry) { sink.entries = pushRing(sink.entries, [entry], limit); },
  };
  return sink;
}
