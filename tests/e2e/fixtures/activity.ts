// Store activity for the E2E store: the daily counts tests/e2e/seed-activity.ts writes for every seeded listing (run
// by global-setup after `pnpm seed`). The numbers are a fixed function of the listing's position and the day, so the
// store home's trending order and the dashboard are predictable; specs read the docs back from the emulator.

export const ACTIVITY_DAYS = 14;
/** One daily doc this many days back: the dashboard (last 30 days) must leave it out. */
export const OLD_DAY = 40;

export interface DailyCounts { runs: number; success: number; L0: number; L1: number; L2: number; installs: number }

/** The counts for listing number `i` (0-based, ids sorted), `daysAgo` days back. Distinct per listing. */
export function dailyCounts(i: number, daysAgo: number): DailyCounts {
  if (daysAgo === OLD_DAY) return { runs: 1000, success: 1000, L0: 1000, L1: 0, L2: 0, installs: 100 };
  const runs = (i + 1) * 3 + (daysAgo % 3);
  const success = runs - (daysAgo % 4 === 0 ? 1 : 0);
  const L2 = daysAgo % 5 === 0 ? 1 : 0;
  const L1 = (i % 3) + 1;
  return { runs, success, L0: runs - L1 - L2, L1, L2, installs: daysAgo % 2 === 0 ? 1 : 0 };
}
