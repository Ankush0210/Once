import type { BuiltPrompt } from '@once/ai';
import type { OutSchema, Recipe } from '@once/spec';
import { builtPrompt } from '../call';
import type { PageContext } from '../plan';
import { pageContextText } from './plan';

/** Test cases have free-form inputs and expected values, so they travel as JSON text. */
export const TESTS_OUT: OutSchema = { type: 'object', properties: { cases: { type: 'string' } }, required: ['cases'] };

const DATA_FORMAT = 'Each case: {"name", "inputs"?: {"<input key>": value}, "source": {"text": "<the page text or user text the recipe reads>"}, '
  + '"expected": {"<step id>.<field>": value or {"anyOf": [values]}}, "hard"?: true}. Cover normal pages, odd number and date formats, missing values and noise. '
  + 'Mark 2 or 3 cases "hard": true when they are meant to need cloud help.';
const ACT_FORMAT = 'Each case: {"name", "inputs": {"<input key>": value}, "startUrl": "<a URL on the recipe\'s sites>", "layout"?: "v1"|"v2", '
  + '"asserts": [{"textContains"?, "urlMatches"?, "exists"?, "target"?, "valueEquals"?}]}. Include cases with layout "v2" (the site\'s changed layout). '
  + 'Never expect a commit step to be performed: tests run as a dry run.';

export function buildTestsPrompt(recipe: Recipe, n: number, pageContext?: PageContext): BuiltPrompt {
  const userText = [`Recipe:\n${JSON.stringify(recipe)}`, pageContext ? pageContextText(pageContext) : ''].filter(Boolean).join('\n\n');
  return builtPrompt([
    'You write test cases for a Once recipe. Reply with JSON only: {"cases": "<a JSON array of test cases, as a string>"}.',
    `Write ${n} cases. Invent all data: no real people, addresses, accounts, emails or brand names.`,
    recipe.kind === 'act' ? ACT_FORMAT : DATA_FORMAT,
    userText,
  ], userText);
}
