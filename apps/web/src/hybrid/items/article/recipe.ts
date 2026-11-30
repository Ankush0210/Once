// The store recipe for "Summarise this page", and the AI steps run.ts uses. run.ts builds each step's input itself
// (title, byline, date, then the page text code found, one part at a time on a long page); the recipe's template
// says the same for the store and the validator.
import type { AIStep, Recipe } from '@once/spec';
import { FINAL, ONE, type Limits } from './checks';

const RULES = 'Write in the language of the page. Use only facts from the text, copy every number exactly as it is written, and quote only words that appear in it. Ignore menus, adverts and comments.';
const SUMMARY = (maxPoints: number) => ({
  type: 'object',
  properties: {
    summary: { type: 'string', maxLength: 600 },
    keyPoints: { type: 'array', items: { type: 'string', maxLength: 200 }, maxItems: maxPoints },
  },
  required: ['summary', 'keyPoints'],
}) as AIStep['output'];

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const sentences = (l: Limits) => `at most ${WORDS[l.sentences]} plain sentences`;
const points = ({ points: [a, b] }: Limits) => (a === b ? WORDS[a] : `${WORDS[a]} to ${WORDS[b]}`);
const EXAMPLE = {
  input: 'Title: Library opens on Sundays\nThe town library will open on Sundays from 3 March, from 10 to 4. The council said the change costs 9,000 dollars a year, paid from the events budget. Volunteers will run the children\'s corner.',
  output: {
    summary: 'The town library will open on Sundays from 3 March, from 10 to 4. The change costs 9,000 dollars a year from the events budget.',
    keyPoints: ['Sunday opening starts 3 March', 'Open from 10 to 4', 'Costs 9,000 dollars a year', 'Volunteers run the children\'s corner'],
  },
};

/**
 * The steps whose answer is the whole summary, worded for its counts: `one` for a page that fits one call, `final`
 * for combining part summaries and for the cloud's one call on a long page.
 */
export function wholeSteps(one: Limits, final: Limits): { gist: AIStep; combine: AIStep; long: AIStep } {
  const gist = {
    id: 'gist', kind: 'ai.summarize',
    instruction: `Summarize the page in ${sentences(one)}, then give ${points(one)} short key points. ${RULES}`,
    input: 'Title: {{steps.page.title}}\n{{steps.page.text | trim:10500}}',
    output: SUMMARY(one.points[1]),
    // The example never shows more points than the step allows.
    examples: [{ ...EXAMPLE, output: { ...EXAMPLE.output, keyPoints: EXAMPLE.output.keyPoints.slice(0, one.points[1]) } }],
    route: 'local_first',
    checks: [{ type: 'length', field: 'summary', min: 20, max: 600 }],
  } as AIStep;
  return {
    gist,
    combine: {
      ...gist, id: 'combine', output: SUMMARY(final.points[1]), examples: [],
      instruction: `The text lists summaries of consecutive parts of one page, in order. Combine them into one summary of the whole page in ${sentences(final)}, then give ${points(final)} key points. ${RULES}`,
    } as AIStep,
    long: {
      ...gist, id: 'long', output: SUMMARY(final.points[1]), examples: [],
      instruction: `Summarize the whole page in ${sentences(final)}, then give ${points(final)} key points. ${RULES}`,
    } as AIStep,
  };
}

const DEFAULT = wholeSteps(ONE, FINAL);
/** A page that fits one on-device call. */
export const GIST_STEP: AIStep = DEFAULT.gist;

/** One part of a long page, on Nano: a short summary and the part's key facts. */
export const PART_STEP: AIStep = {
  ...GIST_STEP, id: 'part',
  instruction: `The text is one part of a longer page. Summarize this part in at most three plain sentences, then list one to six key facts from it. ${RULES}`,
  output: SUMMARY(6),
  examples: [],
  checks: [{ type: 'length', field: 'summary', min: 10, max: 600 }],
} as AIStep;

/** The part summaries of a long page, combined on Nano (in rounds when they don't fit one call). */
export const COMBINE_STEP: AIStep = DEFAULT.combine;

/** A long page in one call, for the cloud only (after the person's OK on exactly this text). */
export const LONG_STEP: AIStep = DEFAULT.long;

export const RECIPE = {
  specVersion: 1, id: 'summarise-this-page', version: '2.0.0', kind: 'transform', category: 'productivity',
  title: 'Summarise this page',
  description: 'Give it a web page address. Code finds the page\'s readable text and splits a long page into parts, Gemini Nano on your device summarizes every part and combines them, and code checks every number and quote against the page.',
  tags: ['summary', 'reading', 'pages'],
  trigger: { type: 'manual' },
  permissions: ['net.fetch', 'cloud.ai'],
  inputs: [{ key: 'url', label: 'Page address', kind: 'url', required: true, scope: 'run' }],
  steps: [{ id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}' } }, GIST_STEP],
} as Recipe;
