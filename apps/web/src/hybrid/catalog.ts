// Ready-made automations for the Once store page. Each is a real recipe (validated in test/hybrid-catalog.test.ts)
// plus the few setup fields a person fills in. Demo mode: localhost pages and a 1-minute minimum schedule.
// Items in their own folders are registered in items/index.ts and listed after these four.
import type { AIStep, Recipe } from '@once/spec';
import { demoUrl } from './demo-origin';
import { ITEMS, type ItemId } from './items';

export { DEMO_VALIDATE, demoUrl, servedLocally } from './demo-origin';

export type BuiltinId = 'price-drop' | 'results-watch' | 'bill-reminder' | 'polite-reply';
export type CatalogId = BuiltinId | ItemId;

export interface FieldDef {
  key: string;
  label: string;
  kind: 'url' | 'number' | 'select' | 'text';
  required: boolean;
  default?: string | number;
  min?: number;
  options?: string[];
  hint?: string;
  /** Shown instead of `hint` while the field still holds `default` (the demo page). */
  defaultHint?: string;
}

export interface CatalogItem {
  id: CatalogId;
  title: string;
  blurb: string;
  /** 'act' items hand off to the Once extension, which runs them; the page itself never acts on a site. */
  kind: 'watch' | 'transform' | 'act';
  howItRuns: string;
  /** What setup does, shown before the form is sent. */
  setupNote: string;
  fields: FieldDef[];
  /** Watches run on the in-page scheduler; transforms run when you paste text. */
  scheduled: boolean;
  recipe: Recipe;
}

const priceRecipe: Recipe = {
  specVersion: 1, id: 'price-drop-alert', version: '1.0.0', kind: 'watch', category: 'shopping',
  title: 'Price drop alert',
  description: 'Checks a product page on a schedule and tells you once when the price goes below your number.',
  tags: ['price', 'alerts', 'shopping'],
  trigger: { type: 'schedule', every: { minutes: 2 } },
  permissions: ['net.fetch', 'notify', 'cloud.ai'],
  inputs: [
    { key: 'url', label: 'Product page URL', kind: 'url', required: true, scope: 'install' },
    { key: 'target', label: 'Alert me below', kind: 'number', required: true, scope: 'install' },
  ],
  setup: {
    bindings: [{
      id: 'product', purpose: 'Where the price and stock status are on your product page', page: '{{inputs.url}}', kind: 'fields',
      fields: [
        { name: 'price', description: 'current selling price', parse: 'price', required: true },
        { name: 'inStock', description: 'whether the item can be bought now', parse: 'match', required: false },
      ],
    }],
  },
  steps: [
    { id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}' } },
    {
      id: 'facts', kind: 'ai.extract',
      instruction: 'Extract the current price as a number and whether the item is in stock.',
      input: '{{steps.page.text | trim:4000}}',
      output: { type: 'object', properties: { price: { type: 'number' }, inStock: { type: 'boolean' } }, required: ['price'] },
      route: 'local_first',
      checks: [{ type: 'grounded', fields: ['price'] }],
      compile: { binding: 'product', source: '{{steps.page.html}}' },
    },
    { id: 'hit', kind: 'code.compare', with: { left: '{{steps.facts.price}}', op: 'lt', right: '{{inputs.target}}' } },
    { id: 'alert', kind: 'code.notify', if: '{{steps.hit.result}}', with: { title: 'Price dropped', body: 'Now {{steps.facts.price}}', url: '{{inputs.url}}' } },
  ],
} as Recipe;

const resultsRecipe: Recipe = {
  specVersion: 1, id: 'results-watcher', version: '1.0.0', kind: 'watch', category: 'productivity',
  title: 'Results posted watcher',
  description: 'Checks a results page on a schedule. An unchanged page costs no AI; when it changes, on-device AI decides if results are now posted.',
  tags: ['watch', 'results', 'alerts'],
  trigger: { type: 'schedule', every: { minutes: 2 } },
  permissions: ['net.fetch', 'storage.local', 'notify', 'cloud.ai'],
  inputs: [
    { key: 'url', label: 'Page URL', kind: 'url', required: true, scope: 'install' },
    { key: 'focus', label: 'What matters', kind: 'text', required: false, default: 'whether the results are now posted', scope: 'install' },
  ],
  steps: [
    { id: 'page', kind: 'code.fetch_page', with: { url: '{{inputs.url}}' } },
    { id: 'changed', kind: 'code.diff', with: { key: 'page', text: '{{steps.page.text}}' } },
    {
      id: 'judge', kind: 'ai.decide', if: '{{steps.changed.changed}}',
      instruction: 'A watched results page changed. Decide whether the change is meaningful for what the user cares about: results being posted or available counts; timestamps, typo fixes and layout changes do not. Give a short reason that names the change.',
      input: 'User cares about: {{inputs.focus}}\nPage: {{steps.page.title}}\nLines added:\n{{steps.changed.added | json | trim:3000}}\nLines removed:\n{{steps.changed.removed | json | trim:3000}}',
      output: {
        type: 'object',
        properties: { meaningful: { type: 'boolean' }, reason: { type: 'string', maxLength: 200 } },
        required: ['meaningful', 'reason'],
      },
      examples: [
        {
          input: 'User cares about: whether the results are now posted\nPage: Spring exams\nLines added:\n["Spring exam results are now available."]\nLines removed:\n["Results are not available yet."]',
          output: { meaningful: true, reason: 'The page now says spring exam results are available.' },
        },
        {
          input: 'User cares about: whether the results are now posted\nPage: Spring exams\nLines added:\n["Last updated 3 May."]\nLines removed:\n["Last updated 2 May."]',
          output: { meaningful: false, reason: 'Only the last-updated date changed.' },
        },
      ],
      route: 'local_first',
      checks: [{ type: 'length', field: 'reason', min: 3, max: 200 }],
    },
    { id: 'alert', kind: 'code.notify', if: '{{steps.judge.meaningful}}', with: { title: 'Results posted', body: '{{steps.judge.reason}}', url: '{{inputs.url}}' } },
  ],
} as Recipe;

const billRecipe: Recipe = {
  specVersion: 1, id: 'bill-reminder', version: '1.0.0', kind: 'transform', category: 'money',
  title: 'Bill to calendar reminder',
  description: 'Paste a bill. On-device AI finds who it is from, how much and when it is due; you can then save a calendar file.',
  tags: ['bills', 'calendar', 'reminders'],
  trigger: { type: 'manual' },
  permissions: ['download', 'cloud.ai'],
  inputs: [{ key: 'billText', label: 'Bill text', kind: 'longtext', required: true, scope: 'run' }],
  steps: [
    {
      id: 'bill', kind: 'ai.extract',
      instruction: 'Find who the bill is from, the total amount to pay now, its currency code (for example USD or EUR) and the date it must be paid by. Ignore past payments and fees. Give the date as YYYY-MM-DD.',
      input: '{{inputs.billText | trim:6000}}',
      output: {
        type: 'object',
        properties: {
          biller: { type: 'string', maxLength: 80 },
          amount: { type: 'number', min: 0 },
          currency: { type: 'string', maxLength: 3 },
          dueDate: { type: 'string', format: 'date' },
        },
        required: ['biller', 'amount', 'currency', 'dueDate'],
      },
      examples: [{
        input: 'Oakfield Gas\nStatement for October\nPrevious payment 61.20, thank you\nAmount due: $58.75\nPlease pay by 12 November 2026',
        output: { biller: 'Oakfield Gas', amount: 58.75, currency: 'USD', dueDate: '2026-11-12' },
      }],
      route: 'local_first',
      checks: [{ type: 'grounded', fields: ['biller', 'amount', 'dueDate'] }],
    },
    {
      id: 'cal', kind: 'code.make_ics', confirm: true,
      with: { title: 'Pay {{steps.bill.biller}}: {{steps.bill.amount}} {{steps.bill.currency}}', date: '{{steps.bill.dueDate}}', notes: 'Added by Once' },
    },
  ],
} as Recipe;

const replyRecipe: Recipe = {
  specVersion: 1, id: 'polite-reply', version: '1.0.0', kind: 'transform', category: 'work',
  title: 'Polite reply',
  description: 'Paste a blunt message and get a polite version in your tone, with every fact kept. Runs on device, so your text stays on your computer.',
  tags: ['writing', 'tone'],
  trigger: { type: 'manual' },
  permissions: ['clipboard.write', 'cloud.ai'],
  inputs: [
    { key: 'draft', label: 'Your message', kind: 'longtext', required: true, scope: 'run' },
    { key: 'tone', label: 'Tone', kind: 'select', options: ['friendly', 'formal', 'brief'], required: false, default: 'friendly', scope: 'install' },
  ],
  steps: [
    {
      id: 'reply', kind: 'ai.rewrite',
      instruction: 'Rewrite the message as a polite reply in the requested tone. Keep every fact, name, date, number and request. Remove rudeness, blame and sarcasm, and do not add promises.',
      input: 'Tone: {{inputs.tone}}\nMessage:\n{{inputs.draft | trim:4000}}',
      output: { type: 'object', properties: { text: { type: 'string', maxLength: 1500 } }, required: ['text'] },
      examples: [{
        input: "Tone: friendly\nMessage:\nYou still haven't sent the slides. I need them by 3pm.",
        output: { text: 'Hi! Just following up on the slides. Could you send them by 3pm today? Thanks a lot.' },
      }],
      route: 'local_first',
      checks: [{ type: 'length', field: 'text', min: 10, max: 1500 }, { type: 'not_equal_input', field: 'text' }],
    },
    { id: 'copy', kind: 'code.copy', confirm: true, with: { text: '{{steps.reply.text}}' } },
  ],
} as Recipe;

export const CATALOG: CatalogItem[] = [
  {
    id: 'price-drop', title: 'Price drop alert', kind: 'watch', scheduled: true, recipe: priceRecipe,
    blurb: 'Tells you once when a product gets cheaper than your number.',
    howItRuns: 'Setup: Gemini in the cloud, once · Runs: no model most of the time, Gemini Nano when the page changes',
    setupNote: 'Setup reads the product page once and asks the cloud model which line is the price. Only a short list of page snippets is sent, and you see it first.',
    fields: [
      { key: 'url', label: 'Product page URL', kind: 'url', required: true, default: demoUrl('product'),
        defaultHint: 'Filled in with our demo shop page. Any product page works.', hint: 'Any product page. Other sites ask for your OK first.' },
      { key: 'target', label: 'Alert me below', kind: 'number', required: true, min: 0, hint: 'A price, for example 25' },
      { key: 'every', label: 'Check every N minutes', kind: 'number', required: true, default: 2, min: 1 },
    ],
  },
  {
    id: 'results-watch', title: 'Results posted watcher', kind: 'watch', scheduled: true, recipe: resultsRecipe,
    blurb: 'Watches a results page and tells you when results are posted.',
    howItRuns: 'Setup: none · Runs: no model while the page is unchanged, Gemini Nano when it changes',
    setupNote: 'No AI is needed to set this up.',
    fields: [
      { key: 'url', label: 'Page URL', kind: 'url', required: true, default: demoUrl('results'),
        defaultHint: 'Filled in with our demo results page. Any results page works.', hint: 'Any results page. Other sites ask for your OK first.' },
      { key: 'every', label: 'Check every N minutes', kind: 'number', required: true, default: 2, min: 1 },
    ],
  },
  {
    id: 'bill-reminder', title: 'Bill to calendar reminder', kind: 'transform', scheduled: false, recipe: billRecipe,
    blurb: 'Paste a bill, get the amount and due date, save a calendar file.',
    howItRuns: 'Setup: none · Runs: Gemini Nano on your device, checked by code',
    setupNote: 'Nothing to set up.',
    fields: [],
  },
  {
    id: 'polite-reply', title: 'Polite reply', kind: 'transform', scheduled: false, recipe: replyRecipe,
    blurb: 'Turns a blunt message into a polite one, facts kept.',
    howItRuns: 'Setup: none · Runs: Gemini Nano on your device, checked by code',
    setupNote: 'Pick a tone. You can change it later.',
    fields: [{ key: 'tone', label: 'Tone', kind: 'select', required: true, default: 'friendly', options: ['friendly', 'formal', 'brief'] }],
  },
  ...ITEMS.map((m) => m.item),
];

export const catalogItem = (id: string): CatalogItem | undefined => CATALOG.find((c) => c.id === id);

export function aiStep(recipe: Recipe, id: string): AIStep {
  const s = recipe.steps.find((x) => x.id === id);
  if (!s || !s.kind.startsWith('ai.')) throw new Error(`recipe ${recipe.id} has no AI step ${id}`);
  return s as AIStep;
}

export type FieldValues = Record<string, string | number>;

export const defaultValues = (item: CatalogItem): FieldValues =>
  Object.fromEntries(item.fields.map((f) => [f.key, f.default ?? '']));

/** Field errors by key; empty when the values are fine. Values come from form inputs (strings). */
export function validateFields(item: CatalogItem, values: Record<string, string>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of item.fields) {
    const v = (values[f.key] ?? '').trim();
    if (!v) {
      if (f.required) errors[f.key] = `${f.label} is required.`;
      continue;
    }
    if (f.kind === 'url') {
      let u: URL | undefined;
      try { u = new URL(v); } catch { /* reported below */ }
      if (!u || !/^https?:$/.test(u.protocol)) errors[f.key] = 'Enter a full web address starting with http:// or https://.';
    } else if (f.kind === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) errors[f.key] = 'Enter a number.';
      else if (f.min !== undefined && n < f.min) errors[f.key] = `Enter ${f.min} or more.`;
    } else if (f.kind === 'select' && f.options && !f.options.includes(v)) {
      errors[f.key] = `Choose one of: ${f.options.join(', ')}.`;
    }
  }
  return errors;
}

/** Form strings → typed values (numbers as numbers). Call after validateFields passed. */
export function parseFields(item: CatalogItem, values: Record<string, string>): FieldValues {
  return Object.fromEntries(item.fields.map((f) => {
    const v = (values[f.key] ?? '').trim();
    return [f.key, f.kind === 'number' ? Number(v) : v];
  }));
}
