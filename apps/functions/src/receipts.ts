// reportRun (card C6, LLD §14.3, PLAN §8.4): a run receipt carries counts only. The request schema is
// strict, so any extra field (page text, outputs) is rejected before anything is written.
import { CALLABLES, runMarkId, type LevelCounts } from '@once/store-client/types';
import { db, FieldValue } from './lib/admin';
import { callable } from './lib/guards';
import { dailyIncrements, dailyRef, usableListing } from './lib/stats';

/** One receipt adds at most this many model calls to the daily L0/L1/L2 counts (rank's local share). */
export const MAX_LEVEL_CALLS_PER_RUN = 50;

/**
 * Scales a receipt's level counts down to MAX_LEVEL_CALLS_PER_RUN in total, keeping their proportions, so
 * one call can't outweigh everyone else's runs. Counts under the cap pass through unchanged.
 */
export function boundedLevels(levels: LevelCounts, cap = MAX_LEVEL_CALLS_PER_RUN): LevelCounts {
  const total = levels.L0 + levels.L1 + levels.L2;
  if (total <= cap) return levels;
  const scale = (n: number) => Math.floor((n * cap) / total);
  return { L0: scale(levels.L0), L1: scale(levels.L1), L2: scale(levels.L2) };
}

export const reportRun = callable(
  { name: 'reportRun', schema: CALLABLES.reportRun.request },
  async ({ data, caller }): Promise<{ ok: true }> => {
    const store = db();
    await usableListing(store, caller.uid, data.recipeId);

    const batch = store.batch();
    batch.set(dailyRef(store, data.recipeId), dailyIncrements({ runs: 1, success: data.ok ? 1 : 0, ...boundedLevels(data.levels) }), { merge: true });
    // Verified-run marker for reviews (C7) and seller eligibility (C10).
    batch.set(store.collection('runMarks').doc(runMarkId(caller.uid, data.recipeId)), {
      uid: caller.uid,
      recipeId: data.recipeId,
      count: FieldValue.increment(1),
      lastAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    await batch.commit();
    return { ok: true };
  },
);
