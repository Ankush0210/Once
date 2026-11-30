import type { BuiltPrompt } from '@once/ai';
import type { CaseResult, OutSchema, Recipe, TestCase } from '@once/spec';
import { builtPrompt } from '../call';
import { hardRules } from '../catalog-table';
import { PATCH_ROOTS, MAX_PATCH_OPS } from '../patch';
import { repairNote, type RepairRequest } from '../repair';

/** `value` is JSON text ("" for remove), because OutSchema has no "any JSON" node. */
export const FIX_OUT: OutSchema = {
  type: 'object',
  properties: {
    ops: {
      type: 'array',
      maxItems: MAX_PATCH_OPS,
      items: {
        type: 'object',
        properties: { op: { type: 'string', enum: ['add', 'replace', 'remove'] }, path: { type: 'string' }, value: { type: 'string' } },
        required: ['op', 'path', 'value'],
      },
    },
    explanation: { type: 'string', maxLength: 500 },
  },
  required: ['ops', 'explanation'],
};

export interface FixPromptInput { recipe: Recipe; testCase: TestCase; result: CaseResult; repair?: RepairRequest }

export function buildFixPrompt({ recipe, testCase, result, repair }: FixPromptInput): BuiltPrompt {
  const userText = [
    `Recipe:\n${JSON.stringify(recipe)}`,
    `Failing test case:\n${JSON.stringify(testCase)}`,
    `What happened:\n${JSON.stringify(result)}`,
  ].join('\n\n');
  return builtPrompt([
    'You fix a Once recipe so that a failing test case passes. Reply with JSON only, matching the output schema.',
    `Return the smallest JSON Patch (RFC 6902) that fixes it: ops "add", "replace" or "remove"; paths are JSON pointers under ${PATCH_ROOTS.map((r) => `/${r}/`).join(' or ')} only `
      + '(for example /steps/2/instruction, /steps/2/examples/0, /targets/search/description). "value" is the new value as JSON text, and "" for remove. '
      + 'Prefer clearer instructions, better examples and better target descriptions. Never remove a commit mark. Explain the fix in one or two plain sentences.',
    hardRules(),
    userText,
    repair ? repairNote(repair) : '',
  ], userText);
}
