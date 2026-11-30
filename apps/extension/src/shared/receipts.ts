// Run receipts (LLD §14.3 reportRun): counts only, never content. Best-effort store statistics: a failed or
// offline report is dropped and never changes a run's result.
import type { RunReceipt } from '@once/runtime';
import { ensureSignedIn, reportRun, type OnceFirebase } from '@once/store-client';
import { ReportRunRequestSchema } from '@once/store-client/types';
import { logStoreFailure } from './log';

export function receiptSender(fb: OnceFirebase | undefined, online: () => boolean = () => navigator.onLine): (r: RunReceipt) => Promise<void> {
  return async (r) => {
    if (!fb || !online()) return;
    // Strict schema: only these count fields can leave the device.
    const req = ReportRunRequestSchema.safeParse({ recipeId: r.recipeId, version: r.version, ok: r.ok, levels: r.levels, ms: Math.round(r.ms) });
    if (!req.success) return;
    const user = await ensureSignedIn(fb);
    if (!user.ok) return;
    const res = await reportRun(fb, req.data);
    if (!res.ok) logStoreFailure('run receipt not sent', res.error);
  };
}
