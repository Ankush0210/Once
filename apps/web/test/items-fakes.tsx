// Two made-up items that use every hook of the ItemModule contract, for items-contract.test.tsx. Not real store items.
import { vi } from 'vitest';
import type { Recipe } from '@once/spec';
import type { CatalogItem } from '../src/hybrid/catalog';
import type { ItemModule } from '../src/hybrid/items';
import type { RunOutcome } from '../src/hybrid/runs';
import type { Install } from '../src/hybrid/storage';

const recipe = (id: string, kind: 'watch' | 'transform') => ({ specVersion: 1, id, version: '1.0.0', kind, title: id, steps: [] }) as unknown as Recipe;

function outcome(inst: Install, result: string, output?: RunOutcome['output']): RunOutcome {
  const entry = { id: `run-${inst.id}`, at: 1, installId: inst.id, automation: inst.title, step: 'check', level: 'L0' as const, ms: 1, ok: true, result, reason: 'fake', calls: { L1: 0, L2: 0 } };
  return { entry, state: { ...inst.state, last: { at: 1, ok: true, level: 'L0', result } }, ...(output !== undefined && { output }) };
}

const item = (id: string, title: string, scheduled: boolean): CatalogItem => ({
  id: id as CatalogItem['id'], title, blurb: `${title} blurb.`, kind: scheduled ? 'watch' : 'transform', scheduled,
  howItRuns: 'Fake', setupNote: 'Fake setup note.', fields: [], recipe: recipe(id, scheduled ? 'watch' : 'transform'),
});

export const fakeWatch = {
  item: item('fake-watch', 'Fake watch', true),
  plan: { setup: 'L2', every: 'L0', changed: null },
  specs: [['You give', 'nothing (fake)']],
  phaseText: { fetch: 'Reading the fake page' },
  setup: vi.fn<NonNullable<ItemModule['setup']>>(async ({ deps, inst, phase }) => {
    phase('fetch');
    if (!await deps.confirmCloud!({ preview: 'EXACT FAKE TEXT', reason: 'Fake reason.' })) return { ok: false, error: 'Fake: not sent.' };
    return { ok: true, state: { ...inst.state, data: { ready: true } }, message: 'Fake watch is set up.' };
  }),
  needsSetup: (inst) => inst.state.data?.ready !== true,
  run: vi.fn<NonNullable<ItemModule['run']>>(async (_deps, inst) => outcome(inst, 'Fake watch ran')),
  Card: ({ inst }) => <p>Fake card line for {inst.title}</p>,
} satisfies ItemModule;

export const fakeText = {
  item: item('fake-text', 'Fake text', false),
  plan: { setup: null, every: 'L1', changed: null },
  specs: [['You give', 'some text (fake)']],
  input: { label: 'Fake input', sample: 'fake sample text' },
  runText: vi.fn<NonNullable<ItemModule['runText']>>(async (_deps, inst, text) => outcome(inst, 'Fake text ran', { echo: text.toUpperCase() })),
  Result: ({ output, say }) => (
    <div>
      <p>Echo: {String((output as { echo?: string }).echo)}</p>
      <button type="button" onClick={() => say('Fake action done.')}>Fake action</button>
    </div>
  ),
} satisfies ItemModule;
