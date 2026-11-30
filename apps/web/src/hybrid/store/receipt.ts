// A run receipt for a store install (LLD §14 reportRun): counts only, so no page text or output leaves the device.
import type { ReportRunRequest } from '@once/store-client';
import type { Install, LedgerEntry } from '../storage';

const MAX_MS = 3_600_000;

export function receiptFor(inst: Install, entry: LedgerEntry): ReportRunRequest | null {
  if (!inst.listing) return null;
  return {
    recipeId: inst.listing.id,
    version: inst.listing.version,
    ok: entry.ok,
    levels: { L0: 0, L1: 0, L2: 0, [entry.level]: 1 },
    ms: Number.isFinite(entry.ms) ? Math.min(Math.max(entry.ms, 0), MAX_MS) : 0,
  };
}
