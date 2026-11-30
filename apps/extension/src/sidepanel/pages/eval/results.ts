// The eval results file (LLD §12, `eval/results/YYYY-MM-DD.json`). Per recipe it keeps the LLD fields (n, levels,
// pass, medianMs, configure, cases) plus what TESTING §12 asks to record: per-level pass rates for data recipes,
// layout and device robustness for act recipes, and model calls. The numbers come only from runs; nothing here
// invents or adjusts one.
import type { CaseResult, Level, OnceError, Recipe, StepLevel } from '@once/spec';

/**
 * Data cases: `L0` the binding rules alone (models off), `L1` ONLY_ON_DEVICE (no binding, cloud off, with the
 * router's retry rule), `L2` ONLY_IN_CLOUD (no binding, device off). The case itself is the full ladder.
 * Act cases (dry run): `v1`, `v2`, `v1-nodevice`, `v2-nodevice`; the case itself is the variant matching its own
 * layout and deviceAvailable.
 */
export const DATA_VARIANTS = ['L0', 'L1', 'L2'] as const;
export const ACT_VARIANTS = ['v1', 'v2', 'v1-nodevice', 'v2-nodevice'] as const;
export type VariantKey = (typeof DATA_VARIANTS)[number] | (typeof ACT_VARIANTS)[number];

export interface Calls { L1: number; L2: number }

export interface VariantResult {
  pass: boolean;
  levels: Record<string, StepLevel>;
  failedChecks: string[];
  ms: number;
  calls: Calls;
  error?: Pick<OnceError, 'code' | 'message' | 'stepId'>;
  /** Bindings the run reported stale (act: a stored locator failed and a model re-located the target). */
  stale?: string[];
}

/** A case's result without outputs or screenshot ids (they stay on this computer). */
export type EvalCase = Omit<CaseResult, 'outputs' | 'screenshotId'> & {
  name: string;
  hard?: boolean;
  calls: Calls;
  variants: Partial<Record<VariantKey, VariantResult>>;
};

export interface VariantSummary { n: number; pass: number; medianMs?: number }

export interface ConfigureResult {
  /** 1 when configure made every binding, else 0 (LLD §12 example). */
  ok: number;
  /** The highest level configure needed. */
  level: Level;
  L1Calls: number;
  L2Calls: number;
  ms: number;
  issues?: string[];
}

export type BindingSource = 'configure' | 'test-rules' | 'none';

export interface EvalRecipe {
  id: string;
  version: string;
  kind: Recipe['kind'];
  contentHash: string;
  n: number;
  /** Cases by the highest model level the case needed (code only counts as L0). */
  levels: Record<Level, number>;
  pass: number;
  medianMs: Partial<Record<Level, number>>;
  configure?: ConfigureResult;
  /** Where each binding of the case runs came from. */
  bindings: Record<string, BindingSource>;
  variants: Partial<Record<VariantKey, VariantSummary>>;
  calls: Calls;
  cases: EvalCase[];
  /** Cases the live eval can't run, with the reason; they are not in `n`. */
  skipped?: { id: string; reason: string }[];
}

export interface EvalFile {
  date: string;
  chrome: string;
  sdk: string;
  cloudModel: string;
  machine: string;
  /** What the models reported before the run. */
  deviceAvailable: boolean;
  cloudAvailable: boolean;
  startedAt: number;
  finishedAt: number;
  /** false when the run was stopped before every selected recipe finished. */
  complete: boolean;
  recipes: EvalRecipe[];
}

export const median = (xs: number[]): number | undefined => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2);
};

export const addCalls = (a: Calls, b: Calls): Calls => ({ L1: a.L1 + b.L1, L2: a.L2 + b.L2 });

/** Pass count, size and median time of each variant over the cases that ran it. */
export function summarizeVariants(cases: EvalCase[]): Partial<Record<VariantKey, VariantSummary>> {
  const out: Partial<Record<VariantKey, VariantSummary>> = {};
  for (const key of [...DATA_VARIANTS, ...ACT_VARIANTS]) {
    const runs = cases.map((c) => c.variants[key]).filter((v): v is VariantResult => v !== undefined);
    if (!runs.length) continue;
    const m = median(runs.map((r) => r.ms));
    out[key] = { n: runs.length, pass: runs.filter((r) => r.pass).length, ...(m !== undefined ? { medianMs: m } : {}) };
  }
  return out;
}

/** Local date as YYYY-MM-DD (the results file name). */
export function localDate(t: number = Date.now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const resultsFileName = (file: Pick<EvalFile, 'date'>): string => `${file.date}.json`;

export const resultsJson = (file: EvalFile): string => `${JSON.stringify(file, null, 2)}\n`;

/** "Chrome/139.0.7258.5" from a user agent; empty when there is none. */
export function chromeVersion(userAgent: string): string {
  const m = /Chrome\/([\d.]+)/.exec(userAgent);
  return m ? m[1]! : '';
}
