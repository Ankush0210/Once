import type { BuiltPrompt } from '@once/ai';
import type { OutSchema, Recipe } from '@once/spec';
import { builtPrompt } from '../call';
import { catalogTable, hardRules } from '../catalog-table';
import type { RecordedAction, RecordingSummary } from '../from-recording';
import { repairNote, type RepairRequest } from '../repair';

export const RECORDING_OUT: OutSchema = { type: 'object', properties: { recipe: { type: 'string' } }, required: ['recipe'] };

// Recorded text is untrusted page data: one line per field, quoted.
const q = (s: string | undefined, max = 80) => JSON.stringify((s ?? '').replace(/\s+/g, ' ').trim().slice(0, max));

function actionLine(a: RecordedAction, n: number): string {
  const fp = a.fingerprint;
  const el = fp ? `${fp.role} ${q(fp.name)} (${fp.region})` : a.locator ? `element ${q(a.locator.css)}` : '';
  const what = a.kind === 'navigate' ? `go to ${a.url}` : a.kind === 'type' ? `type ${q(a.value, 200)} into ${el}` : `${a.kind} ${el}${a.value !== undefined && a.kind !== 'click' ? ` value ${q(a.value)}` : ''}`;
  const flags = [a.submit && 'submits', a.commit && 'COMMIT', a.navigatesTo && `then the page becomes ${a.navigatesTo}`].filter(Boolean);
  return `${n}. ${what}${flags.length ? ` — ${flags.join(', ')}` : ''}`;
}

/** The code-made recording summary that the plan and recording prompts carry. */
export function recordingText(s: RecordingSummary): string {
  const lines = [`Recording (made by code) starting at ${s.startUrl}:`, ...s.actions.map((a, i) => actionLine(a, i + 1))];
  if (s.loop) {
    const { start, length, times, values } = s.loop;
    lines.push(`Actions ${start + 1}-${start + length} repeat ${times} times over typed values ${JSON.stringify(values)}: use a forEach over a list input.`);
  }
  if (s.masked) lines.push(`${s.masked} protected field event(s) (password, card or hidden) were dropped. Never type into those fields.`);
  lines.push(`Sites: ${s.sites.join(', ')}`);
  return lines.join('\n');
}

export interface RecordingPromptInput {
  summary: RecordingSummary;
  skeleton: Recipe;
  description?: string;
  repair?: RepairRequest;
}

export function buildRecordingPrompt({ summary, skeleton, description, repair }: RecordingPromptInput): BuiltPrompt {
  const userText = [description ? `Creator's description: ${description}` : '', recordingText(summary)].filter(Boolean).join('\n\n');
  return builtPrompt([
    'You turn a recorded browser session into a Once recipe. Reply with JSON only: {"recipe": "<the whole recipe as a JSON string>"}.',
    hardRules(),
    catalogTable(),
    userText,
    'Draft made by code from the recording. Keep its structure, step kinds, target keys, inputs, sites and every "commit" mark. '
      + 'Write a clear title, description and category, input labels, and target descriptions a person would understand (say what the control does, not its exact words). '
      + 'You may add act.assert or act.wait steps where a page must change. Do not add steps the recording did not show.',
    JSON.stringify(skeleton),
    repair ? repairNote(repair) : '',
  ], userText);
}
