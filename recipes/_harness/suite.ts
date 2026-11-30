// `recipeSuite(import.meta.url)`: the integration test every recipe folder runs (TESTING §5, F2).
// It checks the folder (recipe validates, listing, README, ≥ 10 cases, sources), then runs every case at
// L1 (device), L2 (device unavailable, cloud with consent) and, when the recipe has test bindings, L0.
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAIStep, isPlainObject, isSideEffect, type TestCase } from '@once/spec';
import { describe, expect, it } from 'vitest';
import { META_KEYS, mismatches } from './expect';
import { listingProblems } from './listing';
import { loadRecipeDir, type RecipePackage } from './load';
import type { Fill } from './reply';
import { BASELINE_FILE, PAGES, runCase, runModeOf, type CaseMode, type CaseOptions, type CaseRun } from './run-case';

export interface SuiteOptions {
  /** Free-text fields of model replies (summaries, rewrites) that `expected` can't pin down. */
  fill?: Fill;
  /** Recipe-specific tests, run inside the recipe's describe block. */
  extra?: (pkg: RecipePackage) => void;
  /** Per-case run options, e.g. act recipes: `{ dryRun: true, ctx: { tabs, locate, executors } }`. */
  caseOptions?: (tc: TestCase, mode: CaseMode) => Partial<CaseOptions>;
  /** Extra checks after each case run, e.g. act `asserts` against the fake tab driver. */
  check?: (tc: TestCase, run: CaseRun, mode: CaseMode) => void | Promise<void>;
}

export const MIN_CASES = 10;
export const MIN_HARD = 2;

/** The modes a case runs in. */
export function modesOf(pkg: RecipePackage, tc: TestCase): CaseMode[] {
  const modes: CaseMode[] = [];
  const compiled = pkg.recipe.steps.some((s) => isAIStep(s) && s.compile && pkg.bindings[s.compile.binding]);
  // Act cases read their page in the tab, so they need no html source for the L0 path.
  if (compiled && (tc.source?.htmlFile || tc.kind === 'act') && tc.deviceAvailable !== false) modes.push('L0');
  if (tc.deviceAvailable !== false) modes.push('L1');
  if (pkg.recipe.permissions.includes('cloud.ai')) modes.push('L2');
  return modes;
}

/** Level of each AI step that ran (not skipped), from the ledger. */
export function aiLevels(run: CaseRun): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of run.ctx.ledger.entries) if (e.kind.startsWith('ai.') && e.level !== 'skipped') out[e.stepId] = e.level;
  return out;
}

/** Asserts where each AI step was answered for the mode. */
export function expectLevels(pkg: RecipePackage, tc: TestCase, mode: CaseMode, run: CaseRun): void {
  const levels = aiLevels(run);
  if (mode === 'L1') {
    for (const [id, l] of Object.entries(levels)) expect(l, `step ${id}`).toBe('L1');
    expect(run.cloud.calls).toHaveLength(0);
  } else if (mode === 'L2') {
    for (const [id, l] of Object.entries(levels)) expect(l, `step ${id}`).toBe('L2');
    expect(run.device.calls).toHaveLength(0);
    for (const e of run.ctx.ledger.entries.filter((x) => x.level === 'L2')) expect(e.leftDevice).toBe(true);
  } else {
    expect(run.cloud.calls).toHaveLength(0);
    for (const s of pkg.recipe.steps) {
      if (!isAIStep(s) || !s.compile || !(s.id in levels)) continue;
      if (tc.layout === 'v1') expect(levels[s.id], `step ${s.id} on a v1 page`).toBe('L0');
      if (tc.layout === 'v2') {
        expect(levels[s.id], `step ${s.id} on a v2 page`).toBe('L1');
        expect(run.result.staleBindings).toContain(s.compile.binding);
      }
    }
  }
}

/** The first case whose AI steps run (no "$aiCalls": 0). */
const aiCase = (pkg: RecipePackage) => pkg.cases.find((c) => c.expected?.$aiCalls !== 0 && c.deviceAvailable !== false) ?? pkg.cases[0]!;

export function recipeSuite(metaUrl: string, opts: SuiteOptions = {}): void {
  const pkg = loadRecipeDir(dirname(fileURLToPath(metaUrl)));
  const { recipe } = pkg;
  const stepIds = new Set(recipe.steps.map((s) => s.id));
  const base = (tc: TestCase, mode: CaseMode): CaseOptions => ({ ...(opts.fill && { fill: opts.fill }), ...opts.caseOptions?.(tc, mode), mode });

  describe(`recipe ${recipe.id}`, () => {
    it('folder: id matches, listing valid, README, ≥ 10 cases with hard ones, sources all used', () => {
      expect(pkg.dir.endsWith(recipe.id)).toBe(true);
      expect(listingProblems(pkg.listing)).toEqual([]);
      expect((pkg.listing as { category: string }).category).toBe(recipe.category);
      expect(pkg.readme?.length ?? 0).toBeGreaterThan(200);
      expect(pkg.cases.length).toBeGreaterThanOrEqual(MIN_CASES);
      expect(pkg.cases.filter((c) => c.hard).length).toBeGreaterThanOrEqual(MIN_HARD);
      expect(new Set(pkg.cases.map((c) => c.id)).size).toBe(pkg.cases.length);
      const pages = (c: TestCase) => Object.values(isPlainObject(c.inputs?.[PAGES]) ? c.inputs[PAGES] : {});
      const used = new Set(pkg.cases.flatMap((c) => [c.source?.htmlFile, c.source?.imageFile, c.inputs?.[BASELINE_FILE], ...pages(c)].filter(Boolean)));
      expect(pkg.sources.filter((s) => !used.has(s)), 'unused files in sources/').toEqual([]);
    });

    it('expected keys name real steps or known $ keys; inputs name real inputs', () => {
      const inputKeys = new Set(recipe.inputs.map((i) => i.key));
      for (const c of pkg.cases) {
        for (const k of Object.keys(c.expected ?? {})) {
          if (k.startsWith('$')) expect(META_KEYS as readonly string[], `case ${c.id}`).toContain(k);
          else expect(stepIds.has(k.split('.')[0]!), `case ${c.id}: ${k}`).toBe(true);
        }
        for (const k of Object.keys(c.inputs ?? {})) if (!k.startsWith('$')) expect(inputKeys.has(k), `case ${c.id}: input ${k}`).toBe(true);
        for (const i of recipe.inputs) if (i.required && i.default === undefined) expect(c.inputs?.[i.key], `case ${c.id}: ${i.key}`).toBeDefined();
      }
    });

    describe.each(pkg.cases.map((c) => [`${c.id} ${c.name}`, c] as const))('case %s', (_name, tc) => {
      it.each(modesOf(pkg, tc))('%s', async (mode) => {
        const run = await runCase(pkg, tc, base(tc, mode));
        expect(mismatches(tc.expected, run)).toEqual([]);
        expectLevels(pkg, tc, mode, run);
        expect(run.queued).toEqual([]);
        expect(run.consentAsked).toBe(0);
        await opts.check?.(tc, run, mode);
      });
    });

    // Recipes without AI steps (some act recipes) only use the cloud to re-locate targets: act.ts tests that.
    if (recipe.permissions.includes('cloud.ai') && recipe.steps.some(isAIStep)) {
      it('device unavailable and no consent: nothing leaves the device', async () => {
        const tc = aiCase(pkg);
        const run = await runCase(pkg, tc, { ...base(tc, 'L2'), consent: 'ask', ask: false });
        expect(run.cloud.calls).toHaveLength(0);
        if (runModeOf(recipe) === 'foreground') {
          expect(run.result).toMatchObject({ status: 'stopped', error: { code: 'CONSENT_DECLINED' } });
          expect(run.consentAsked).toBe(1);
        } else {
          // Background runs never prompt: the step waits in the inbox queue for consent.
          expect(run.result).toMatchObject({ status: 'queued', error: { code: 'OFFLINE_QUEUED' } });
          expect(run.consentAsked).toBe(0);
          expect(run.queued).toHaveLength(1);
        }
        expect(run.host.notifications.length + run.host.downloads.length + run.host.clipboard.length).toBe(0);
      });
    }

    if (recipe.steps.some((s) => !isAIStep(s) && isSideEffect(s))) {
      it('dry run: side effects are recorded as "would …" and none is performed', async () => {
        const run = await runCase(pkg, aiCase(pkg), { ...base(aiCase(pkg), 'L1'), dryRun: true });
        expect(run.result.status).toBe('ok');
        expect(run.host.confirms).toEqual([]);
        expect(run.host.downloads.length + run.host.clipboard.length).toBe(0);
        const se = run.ctx.ledger.entries.filter((e) => recipe.steps.some((s) => s.id === e.stepId && !isAIStep(s) && isSideEffect(s)));
        expect(se.length).toBeGreaterThan(0);
        for (const e of se) expect(e).toMatchObject({ dryRun: true, reason: expect.stringMatching(/^would /) });
      });

      it('declined confirm: the run stops and nothing is saved or copied', async () => {
        const run = await runCase(pkg, aiCase(pkg), { ...base(aiCase(pkg), 'L1'), dryRun: false, confirm: false });
        expect(run.result).toMatchObject({ status: 'stopped', error: { code: 'CONFIRM_DECLINED' } });
        expect(run.host.confirms.length).toBe(1);
        expect(run.host.downloads.length + run.host.clipboard.length).toBe(0);
      });
    }

    opts.extra?.(pkg);
  });
}
