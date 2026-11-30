import { candidateLine, type BuiltPrompt } from '@once/ai';
import { builtPrompt } from '../call';
import { catalogTable, hardRules } from '../catalog-table';
import { preprocessRecording } from '../from-recording';
import type { BuildInput, PageContext } from '../plan';
import { recordingText } from './recording';

/** LLD §10: the page context in a prompt is at most 3,000 chars of outline. */
export const PAGE_CONTEXT_CHARS = 3_000;
export const MAX_DESCRIPTION_CHARS = 2_000;

export function pageContextText(p: PageContext): string {
  const text = [
    `Example page: ${p.title} (${p.url})`,
    `Elements (id|role|name|region|near):\n${p.candidates.map(candidateLine).join('\n')}`,
    p.text ? `Page text:\n${p.text}` : '',
  ].filter(Boolean).join('\n');
  return text.length > PAGE_CONTEXT_CHARS ? `${text.slice(0, PAGE_CONTEXT_CHARS)}…` : text;
}

/** The creator's input as it appears in the prompt; also the consent preview. */
export function inputText(input: BuildInput): string {
  return [
    `Creator's description: ${input.description.slice(0, MAX_DESCRIPTION_CHARS)}`,
    input.pageContext ? pageContextText(input.pageContext) : '',
    input.recording ? recordingText(preprocessRecording(input.recording)) : '',
  ].filter(Boolean).join('\n\n');
}

export function buildPlanPrompt(input: BuildInput, minScheduleMinutes?: number): BuiltPrompt {
  const userText = inputText(input);
  return builtPrompt([
    'You plan a Once recipe: a small automation that runs in the browser. Reply with JSON only, matching the output schema.',
    'Plan the recipe: its kind (watch: check something on a schedule; transform: change text the user gives; act: use a website), trigger, inputs, targets and steps. '
      + 'Use the fewest steps. For each step say what it does in one sentence. List the permissions the steps need. Ask questions only when the description is unclear.',
    hardRules(minScheduleMinutes),
    catalogTable(),
    userText,
  ], userText);
}
