// Creator dashboard numbers (card D14). Store counts come from the daily docs and listing stats (receipts are
// counts only, LLD §14.3); per-step failures and re-locates come from the local ledger, i.e. runs on this computer.
import type { Daily, Listing, Order } from '@once/store-client/types';
import type { LedgerEntry } from '../../../shared/messages';

export interface DailyTotals { runs: number; success: number; L0: number; L1: number; L2: number; installs: number }

export function sumDaily(days: Daily[]): DailyTotals {
  const t: DailyTotals = { runs: 0, success: 0, L0: 0, L1: 0, L2: 0, installs: 0 };
  for (const d of days) for (const k of Object.keys(t) as (keyof DailyTotals)[]) t[k] += d[k];
  return t;
}

export const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
export const pct = (r: number | null): string => (r === null ? '–' : `${Math.round(r * 100)}%`);

/** Share of step answers per level; null when nothing ran. */
export function levelShare(t: Pick<DailyTotals, 'L0' | 'L1' | 'L2'>): { L0: number; L1: number; L2: number } | null {
  const total = t.L0 + t.L1 + t.L2;
  return total > 0 ? { L0: t.L0 / total, L1: t.L1 / total, L2: t.L2 / total } : null;
}

export interface StepFailures { stepId: string; runs: number; failures: number }

/**
 * Per step, over runs of one recipe on this computer: in how many runs it ran, and in how many it was the step
 * the run ended on without reaching `lastStepId` (or its AI answer failed checks).
 */
export function stepFailures(entries: LedgerEntry[], recipeId: string, lastStepId?: string): StepFailures[] {
  const byRun = new Map<string, LedgerEntry[]>();
  for (const e of entries) if (e.recipeId === recipeId) byRun.set(e.runId, [...(byRun.get(e.runId) ?? []), e]);
  const rows = new Map<string, StepFailures>();
  const row = (id: string) => rows.get(id) ?? rows.set(id, { stepId: id, runs: 0, failures: 0 }).get(id)!;
  for (const run of byRun.values()) {
    const ran = run.filter((e) => e.level !== 'skipped');
    const failed = new Set(ran.filter((e) => e.verdict === 'fail').map((e) => e.stepId));
    const end = ran.at(-1);
    if (end && lastStepId && end.stepId !== lastStepId && !run.some((e) => e.stepId === lastStepId)) failed.add(end.stepId);
    for (const id of new Set(ran.map((e) => e.stepId))) {
      const r = row(id);
      r.runs++;
      if (failed.has(id)) r.failures++;
    }
  }
  return [...rows.values()];
}

/** Act targets that L0 locators missed and a model re-located: each one marks the binding for heal (LLD §8.2). */
export const relocateEvents = (entries: LedgerEntry[], recipeId: string): number =>
  entries.filter((e) => e.recipeId === recipeId && e.located && e.located.level !== 'L0').length;

/** Test-mode revenue per recipe, in cents. */
export function revenueByRecipe(orders: Order[]): Record<string, { orders: number; cents: number }> {
  const out: Record<string, { orders: number; cents: number }> = {};
  for (const o of orders) {
    const r = (out[o.recipeId] ??= { orders: 0, cents: 0 });
    r.orders++;
    r.cents += o.amount;
  }
  return out;
}

export const successRate7d = (l: Listing): number | null => ratio(l.stats.success7d, l.stats.runs7d);
