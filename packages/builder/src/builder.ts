import type { CaseResult, Recipe, Recording, Result, TestCase } from '@once/spec';
import type { BuilderDeps } from './call';
import { draft } from './draft';
import { fix } from './fix';
import { fromRecording, type FromRecordingResult } from './from-recording';
import { moderate, type ListingDraft, type ModerationVerdict } from './moderate';
import type { RecipePatch } from './patch';
import { plan, type BuildInput, type PageContext, type Plan } from './plan';
import type { DraftError } from './repair';
import { testCases } from './test-cases';

/** LLD §10. Every call is L2 under the build quota; failures to build come back with the last draft and its issues. */
export interface Builder {
  plan(input: BuildInput): Promise<Result<Plan>>;
  draft(plan: Plan, input: BuildInput): Promise<Result<Recipe, DraftError>>;
  fromRecording(recording: Recording, opts?: { description?: string }): Promise<Result<FromRecordingResult, DraftError>>;
  testCases(recipe: Recipe, n?: number, ctx?: { pageContext?: PageContext }): Promise<Result<TestCase[]>>;
  fix(recipe: Recipe, failing: { case: TestCase; result: CaseResult }): Promise<Result<RecipePatch, DraftError>>;
  moderate(listing: ListingDraft, recipe: Recipe): Promise<Result<ModerationVerdict>>;
}

export function createBuilder(deps: BuilderDeps): Builder {
  return {
    plan: (input) => plan(deps, input),
    draft: (p, input) => draft(deps, p, input),
    fromRecording: (recording, opts) => fromRecording(deps, recording, opts),
    testCases: (recipe, n, ctx) => testCases(deps, recipe, n, ctx),
    fix: (recipe, failing) => fix(deps, recipe, failing),
    moderate: (listing, recipe) => moderate(deps, listing, recipe),
  };
}
