// @once/configure — public API. See docs/LLD.md §8.
import { configure } from './configure';
import { heal } from './heal';

export {
  configure, configureBinding, configureRecipe, setupCostSummary, targetPage,
  type BindingOutcome, type ConfigureCtx, type ConfigureIssue, type ConfigureMode, type ConfigureReport, type IssueCode,
  type PendingFields, type PendingStore, type SetupCost,
} from './configure';
export { heal, needsHeal, rollback, type HealOutcome } from './heal';
export { DEFAULT_MATCH_WORDS, negatedMatch, newBinding, ruleFor, ruleSelector, targetLocator, withPrevious, type BindingParts } from './build-binding';
export { testFieldRule, testTarget, type PickedTarget, type TestPage } from './live-test';
export { buildConfigurePrompt, fieldItems, SKIP_LABEL, targetItems } from './prompts';

/** LLD §8 Configurer. */
export interface Configurer {
  configure: typeof configure;
  heal: typeof heal;
}
export const configurer: Configurer = { configure, heal };
