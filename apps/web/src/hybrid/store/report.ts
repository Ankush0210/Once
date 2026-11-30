// The Create tab's Nano runs become the listing's test report (counts, levels and check names only; never the
// pasted inputs or the model's answers), and the publishRecipe request around it. The server re-checks all of it.
import { contentHash, type CaseResult, type Category, type Level, type Recipe, type StepLevel, type TestReport } from '@once/spec';
import { priceCents } from '@once/store-client/listing-form';
import type { PublishRecipeRequest } from '@once/store-client/types';
import type { RunReport, StepRecord } from '../engine';

export interface PublishForm {
  title: string;
  description: string;
  category: Category;
  /** Dollars as typed; empty is free. */
  price: string;
}

const RANK: Record<StepLevel, number> = { skipped: 0, code: 1, L0: 2, L1: 3, L2: 4 };
const stepLevel = (l: StepRecord['level']): StepLevel => (l === 'none' ? 'skipped' : l);

/** A case's level: the highest model level it needed (code-only counts as L0), as the Studio bench counts it. */
function caseLevel(levels: Record<string, StepLevel>): Level {
  const vs = Object.values(levels);
  return vs.includes('L2') ? 'L2' : vs.includes('L1') ? 'L1' : 'L0';
}

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

function caseFrom(run: RunReport, i: number): CaseResult {
  const levels: Record<string, StepLevel> = {};
  for (const s of run.steps) {
    const l = stepLevel(s.level);
    const prev = levels[s.stepId];
    if (!prev || RANK[l] > RANK[prev]) levels[s.stepId] = l;
  }
  const failedChecks = run.ok ? [] : [...new Set(run.steps.flatMap((s) => s.failedChecks ?? []))];
  return { id: `run-${i + 1}`, pass: run.ok, levels, failedChecks, ms: run.ms };
}

export async function testReportFromRuns(recipe: Recipe, runs: RunReport[], now: number): Promise<TestReport> {
  const cases = runs.map(caseFrom);
  const levels = { L0: 0, L1: 0, L2: 0 };
  const ms: Record<Level, number[]> = { L0: [], L1: [], L2: [] };
  for (const c of cases) {
    const l = caseLevel(c.levels);
    levels[l]++;
    ms[l].push(c.ms);
  }
  const medianMs: TestReport['medianMs'] = {};
  for (const l of ['L0', 'L1', 'L2'] as const) {
    const m = median(ms[l]);
    if (m !== undefined) medianMs[l] = Math.round(m);
  }
  return {
    id: recipe.id, version: recipe.version, n: cases.length, levels, pass: cases.filter((c) => c.pass).length, medianMs,
    cases, contentHash: await contentHash(recipe), at: now,
  };
}

/** No testCases: the pasted inputs stay on this device. Simulated (scripted) runs are labelled fake AI. */
export function publishRequestFrom(recipe: Recipe, form: PublishForm, report: TestReport, simulated: boolean): PublishRecipeRequest {
  return {
    recipe,
    listing: {
      title: form.title.trim(), description: form.description.trim(), category: form.category,
      tags: recipe.tags ?? [], // the recipe schema already caps them at 5 of up to 30 characters
      price: { amount: priceCents(form.price) ?? 0, currency: 'USD' }, changelog: 'First version',
    },
    testReport: report,
    provenance: simulated ? { source: 'fake-ai-local' } : { source: 'studio', model: report.levels.L2 > 0 ? 'Gemini Nano + cloud' : 'Gemini Nano' },
  };
}
