// "Receipt to expense" store item: a receipt or a bill, from a photo or pasted text, read by Gemini Nano and
// checked by code. Receipts become saved expenses (CSV); bills become a calendar file. Manual runs only.
import type { ComponentType } from 'react';
import type { CatalogId, CatalogItem } from '../../catalog';
import type { ItemModule } from '..';
import { DocsRun, type DocsRunProps } from './DocsRun';
import { ExpensesCard } from './ExpensesCard';
import { readDoc, RECIPE } from './extract';
import { DocsResult } from './Review';

const item: CatalogItem = {
  id: 'docs' as CatalogId, title: 'Receipt to expense', kind: 'transform', scheduled: false, recipe: RECIPE, fields: [],
  blurb: 'Snap or paste a receipt or a bill. Check the shop, date and total, then save an expense or a calendar reminder.',
  howItRuns: 'Setup: none · Runs: Gemini Nano on your device reads the photo or text, checked by code; the cloud only with cloud help on in Settings and your OK on the exact photo and prompt',
  setupNote: 'Nothing to set up. Photos are never saved. Only the values you confirm are saved as expenses; the Activity tab lists each run and anything sent to the cloud.',
};

/** `Run` is the photo-and-text panel, shown in place of the shared text box. */
export const docs: ItemModule & { Run: ComponentType<DocsRunProps> } = {
  item,
  plan: { setup: null, every: 'L1', changed: null },
  specs: [['You give', 'a receipt or bill: photo or text'], ['Output', 'expenses (CSV) or a calendar file'], ['Checked by', 'code; photo values by you']],
  input: { label: 'Receipt text', sample: 'Juniper Corner Cafe\n14 Nov 2026 12:41\n2 x Soup 9.00\nTip 1.80\nTOTAL $19.80\nThank you' },
  // The shared text box has no way to ask, so its runs never use the cloud unless the host passes confirmCloud.
  runText: (deps, inst, text) => readDoc(deps, inst, 'receipt', { text }, deps.confirmCloud
    ? { askCloud: ({ prompt, reason }) => deps.confirmCloud!({ preview: prompt, reason }) }
    : {}),
  Result: DocsResult,
  Card: ExpensesCard,
  Run: DocsRun,
};
