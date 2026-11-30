// Receipt to expense, and a bill read from a photo. Gemini Nano turns a pasted text or a photo into schema-bound
// values through the real router; code then checks them. Values from a text must appear in that text; a photo has
// no text to ground against, so its values go back to the person to confirm beside the photo. The cloud is used
// only after the person sees the exact prompt and photo it would get, and only under the daily quota.
import { buildPrompt, createRouter, memoryConsentStore, verifier, type Failure, type Verifier } from '@once/ai';
import type { AIStep, ImageRef, Json, OutSchema, Recipe } from '@once/spec';
import { quotaOf, type RunDeps } from '../../configure-price';
import { recordingClient } from '../../engine';
import type { RunOutcome } from '../../runs';
import { uid, type Install, type LedgerEntry, type LedgerLevel } from '../../storage';

export type DocKind = 'receipt' | 'bill';
export type DocFrom = 'text' | 'photo';
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'JPY', 'CAD', 'AUD'];
export const CATEGORIES = ['meals', 'groceries', 'travel', 'office', 'lodging', 'other'];

export interface Receipt { merchant: string; date: string; total: number; currency: string; category: string }
export interface Bill { biller: string; amount: number; currency: string; dueDate: string }
/**
 * What a passed run returns as its output. `currencyUnsure`: the text shows no currency mark, so no answer could be
 * checked against it; the person chooses the currency before saving.
 */
export interface DocOutput { kind: DocKind; from: DocFrom; values: Receipt | Bill; currencyUnsure?: boolean }

/** `note` describes the photo for the ledger ("JPEG 1024×768, 140 KB"), which never keeps the photo itself. */
export type DocInput = { text: string } | { image: ImageRef; note: string };
export interface CloudAsk { prompt: string; reason: string; image?: ImageRef }

const MAX_TEXT = 6000;

const receiptOut: OutSchema = {
  type: 'object',
  properties: {
    merchant: { type: 'string', maxLength: 80 },
    date: { type: 'string', format: 'date' },
    total: { type: 'number', min: 0 },
    currency: { type: 'string', enum: CURRENCIES },
    category: { type: 'string', enum: CATEGORIES },
  },
  required: ['merchant', 'date', 'total', 'currency', 'category'],
};
const billOut: OutSchema = {
  type: 'object',
  properties: {
    biller: { type: 'string', maxLength: 80 },
    amount: { type: 'number', min: 0 },
    currency: { type: 'string', enum: CURRENCIES },
    dueDate: { type: 'string', format: 'date' },
  },
  required: ['biller', 'amount', 'currency', 'dueDate'],
};

const RECEIPT_TASK = 'Read the receipt. Give the shop or service name, the receipt date as YYYY-MM-DD, the final total paid including tax and tip, its currency as a three-letter code, and the best expense category.';
const BILL_TASK = 'Read the bill. Give who it is from, the total amount to pay now, its currency as a three-letter code and the date it must be paid by as YYYY-MM-DD. Ignore past payments and fees.';

const receiptText: AIStep = {
  id: 'receipt', kind: 'ai.extract', instruction: RECEIPT_TASK, input: '{{inputs.docText | trim:6000}}', output: receiptOut,
  examples: [{
    input: 'Juniper Corner Cafe\n14 Nov 2026 12:41\n2 x Soup 9.00\nTip 1.80\nTOTAL $19.80',
    output: { merchant: 'Juniper Corner Cafe', date: '2026-11-14', total: 19.8, currency: 'USD', category: 'meals' },
  }],
  route: 'local_first',
  checks: [{ type: 'grounded', fields: ['merchant', 'date', 'total'] }],
};
const billText: AIStep = {
  id: 'bill', kind: 'ai.extract', instruction: BILL_TASK, input: '{{inputs.docText | trim:6000}}', output: billOut,
  examples: [{
    input: 'Oakfield Gas\nPrevious payment 61.20, thank you\nAmount due: $58.75\nPlease pay by 12 November 2026',
    output: { biller: 'Oakfield Gas', amount: 58.75, currency: 'USD', dueDate: '2026-11-12' },
  }],
  route: 'local_first',
  checks: [{ type: 'grounded', fields: ['biller', 'amount', 'dueDate'] }],
};
// Photo steps: the same task with the image attached and no grounded check (there is no text to ground in).
const photoStep = (s: AIStep, what: string): AIStep => {
  const { examples: _text, checks: _grounded, ...rest } = s;
  return { ...rest, id: `${s.id}_photo`, input: `The ${what} is in the attached image.`, checks: [] };
};
const STEPS: Record<DocKind, Record<DocFrom, AIStep>> = {
  receipt: { text: receiptText, photo: photoStep(receiptText, 'receipt') },
  bill: { text: billText, photo: photoStep(billText, 'bill') },
};

/** The store recipe: what the runs do, as data. Runs pick one AI step by document and input; saves are clicks. */
export const RECIPE = {
  specVersion: 1, id: 'docs-expense', version: '1.0.0', kind: 'transform', category: 'money',
  title: 'Receipt to expense',
  description: 'Paste or photograph a receipt or a bill. On-device AI reads the shop, date, total, currency and category, or the biller, amount and due date; code checks them, and you confirm before saving an expense or a calendar file.',
  tags: ['receipts', 'expenses', 'bills', 'photo'],
  trigger: { type: 'manual' },
  permissions: ['storage.local', 'download', 'cloud.ai'],
  inputs: [{ key: 'docText', label: 'Receipt or bill text', kind: 'longtext', required: false, scope: 'run' }],
  steps: [
    receiptText,
    {
      id: 'keep', kind: 'code.store_set', confirm: true,
      with: { key: 'expenses', value: { date: '{{steps.receipt.date}}', merchant: '{{steps.receipt.merchant}}', category: '{{steps.receipt.category}}', total: '{{steps.receipt.total}}', currency: '{{steps.receipt.currency}}' } },
    },
    {
      id: 'save', kind: 'code.download_csv', confirm: true,
      with: { rows: [{ date: '{{steps.receipt.date}}', merchant: '{{steps.receipt.merchant}}', category: '{{steps.receipt.category}}', total: '{{steps.receipt.total}}', currency: '{{steps.receipt.currency}}' }], filename: 'expenses' },
    },
    billText,
    { id: 'cal', kind: 'code.make_ics', confirm: true, with: { title: 'Pay {{steps.bill.biller}}: {{steps.bill.amount}} {{steps.bill.currency}}', date: '{{steps.bill.dueDate}}', notes: 'Added by Once' } },
  ],
} as Recipe;

// ---- Code checks ----

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export function validDate(s: string): boolean {
  const m = ISO.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}
const pad = (n: number) => String(n).padStart(2, '0');
/** Today on this device, as YYYY-MM-DD (a receipt dated later than this is wrong). */
export const localToday = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

const money = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 10_000_000 && Math.abs(Math.round(n * 100) - n * 100) < 1e-6;

const MARKS: [RegExp, string[]][] = [
  [/US\$/, ['USD']], [/C\$|CA\$/, ['CAD']], [/A\$|AU\$/, ['AUD']], [/(?<![A-Z])\$/, ['USD', 'CAD', 'AUD']],
  [/€/, ['EUR']], [/£/, ['GBP']], [/₹|\bRs\.?(?=\s*\d)/, ['INR']], [/[¥円]/, ['JPY']],
];
/** Currency codes a text could mean by its marks: symbols ($ is ambiguous) and three-letter codes. */
export function currencyMarks(text: string): Set<string> {
  const out = new Set<string>();
  for (const [re, codes] of MARKS) if (re.test(text)) codes.forEach((c) => out.add(c));
  for (const c of CURRENCIES) if (new RegExp(`\\b${c}\\b`).test(text)) out.add(c);
  return out;
}

/**
 * What code finds wrong with a set of values (the model's, or the person's edits). With `source` (a text) that shows
 * a currency, the currency must be one of those; a text with no mark fails every answer alike, so it is left to the
 * person (DocOutput.currencyUnsure) instead of retrying Nano or offering the cloud. Grounding of the other values is
 * the step's own grounded check.
 */
export function valueProblems(kind: DocKind, v: Record<string, unknown>, now: number, source?: string): Failure[] {
  const out: Failure[] = [];
  const fail = (check: string, detail: string) => out.push({ check, field: check, detail });
  const name = kind === 'receipt' ? 'merchant' : 'biller';
  const amount = kind === 'receipt' ? 'total' : 'amount';
  const date = kind === 'receipt' ? 'date' : 'dueDate';
  if (typeof v[name] !== 'string' || !v[name].trim()) fail(name, 'is empty');
  else if (v[name].length > 80) fail(name, 'is longer than 80 characters');
  if (!money(v[amount])) fail(amount, 'must be a positive amount with at most 2 decimals');
  if (typeof v[date] !== 'string' || !validDate(v[date])) fail(date, 'is not a real date (YYYY-MM-DD)');
  else if (kind === 'receipt' && v[date] > localToday(now)) fail(date, 'is in the future');
  const cur = v.currency;
  if (typeof cur !== 'string' || !CURRENCIES.includes(cur)) fail('currency', `must be one of ${CURRENCIES.join(', ')}`);
  else if (source !== undefined) {
    const marks = currencyMarks(source);
    if (marks.size && !marks.has(cur)) fail('currency', `${cur} does not match the text (${[...marks].join(', ')})`);
  }
  if (kind === 'receipt' && (typeof v.category !== 'string' || !CATEGORIES.includes(v.category))) fail('category', `must be one of ${CATEGORIES.join(', ')}`);
  return out;
}

/** The stock verifier (schema, grounded), then the code checks. */
export function docVerifier(kind: DocKind, now: number): Verifier {
  return {
    verify(output, step, source, opts) {
      const v = verifier.verify(output, step, source, opts);
      if (!v.pass) return v;
      const grounded = step.checks.some((c) => c.type === 'grounded');
      const extra = valueProblems(kind, output as Record<string, unknown>, now, grounded ? source : undefined);
      return extra.length ? { pass: false, failures: extra } : v;
    },
  };
}

const luhn = (digits: string) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
};
/** Card numbers (13–19 digits that pass the Luhn check) never reach a model, on device or in the cloud. */
export const redactCards = (text: string) =>
  text.replace(/(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g, (m) => (luhn(m.replace(/\D/g, '')) ? '[card number removed]' : m));

// ---- One run ----

const LABEL: Record<DocKind, string> = { receipt: 'receipt', bill: 'bill' };

// The ledger and the card keep this line in localStorage, so it never holds the values: only what the person confirms
// and saves is kept.
function summary(o: DocOutput): string {
  if (o.from === 'photo') return `Read a ${LABEL[o.kind]} photo: check each value against your photo, then save`;
  return `Read a ${LABEL[o.kind]}: check the values${o.currencyUnsure ? ' and choose the currency' : ''}, then save`;
}

function friendlyReason(why: string): string {
  if (why.includes('device unavailable')) return 'Gemini Nano is not available on this device.';
  if (why.includes('token limit')) return 'The text is too long for Gemini Nano.';
  if (why.includes('unsupported language')) return 'Gemini Nano does not read this language.';
  return `Gemini Nano's answers did not pass the checks (${why.replace(/^device failed: /, '')}).`;
}

/**
 * Reads one receipt or bill. `askCloud` shows the person the exact prompt (and photo) and resolves true on Allow;
 * without it the cloud is never used. A photo is passed to the model and is never written to the ledger.
 */
export async function readDoc(
  deps: RunDeps, inst: Install, kind: DocKind, input: DocInput, opts: { askCloud?: (a: CloudAsk) => Promise<boolean>; signal?: AbortSignal } = {},
): Promise<RunOutcome> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const photo = 'image' in input ? input : undefined;
  const from: DocFrom = photo ? 'photo' : 'text';
  const step = STEPS[kind][from];
  const text = photo ? step.input : redactCards((input as { text: string }).text).slice(0, MAX_TEXT);
  const sent: string[] = [];
  let asked = false;
  let failed: string[] = []; // the last answer's failed checks, also when the router then stops at consent
  const checks = docVerifier(kind, t0);
  const router = createRouter({
    device: deps.device,
    cloud: recordingClient(deps.cloud, (p) => sent.push(photo ? `${p.text}\n[photo: ${photo.note}]` : p.text)),
    verifier: {
      verify(...a) {
        const v = checks.verify(...a);
        if (!v.pass) failed = [...new Set(v.failures.map((f) => f.check))];
        return v;
      },
    },
    // Cloud help off in this automation's Settings (the default): the router never offers the cloud.
    policy: () => (inst.allowCloud ? deps.policy : { ...deps.policy, cloudEnabled: false }),
    consent: {
      store: memoryConsentStore(),
      ask: async (req) => {
        asked = true;
        if (!opts.askCloud) return { ok: false };
        // The router sends this same prompt (first attempt, same input limit), so the preview is exact.
        const prompt = buildPrompt(step, text, { maxInputChars: deps.policy.deviceInputChars }).text;
        return { ok: await opts.askCloud({ prompt, reason: friendlyReason(req.reason), ...(photo && { image: photo.image }) }) };
      },
    },
    online: deps.online ?? (() => true),
    quota: quotaOf(deps),
    queue: async () => {},
    rules: {
      apply: () => ({ ok: false, error: { code: 'STEP_FAILED', message: 'no saved rules for documents' } }),
      parseDoc: (html) => new DOMParser().parseFromString(html, 'text/html'),
    },
  });
  const out = await router.runStep(step, text, {
    runId: `${inst.id}-${t0}`, mode: 'foreground', recipe: { id: RECIPE.id, permissions: RECIPE.permissions }, bindings: {},
    resolve: (t) => t, ...(opts.signal && { signal: opts.signal }),
  }, photo ? { image: photo.image } : {});

  const level: LedgerLevel = out.level ?? (out.calls.L2 ? 'L2' : out.calls.L1 ? 'L1' : 'L0');
  let result: string;
  let output: DocOutput | undefined;
  if (out.ok) {
    output = { kind, from, values: out.value as unknown as Receipt | Bill, ...(from === 'text' && currencyMarks(text).size === 0 && { currencyUnsure: true }) };
    result = summary(output);
  } else if (out.error.code === 'CONSENT_DECLINED') {
    result = `${failed.length ? `Failed checks: ${failed.join(', ')}. ` : `Gemini Nano could not read this ${LABEL[kind]}. `}Nothing was sent to the cloud.`;
  } else if (out.error.code === 'QUOTA_REACHED') {
    result = `Gemini Nano could not read this ${LABEL[kind]}, and today's cloud limit is reached.`;
  } else if (out.error.code === 'DEVICE_UNAVAILABLE') {
    result = friendlyReason(out.error.message);
  } else if (out.failedChecks?.length) {
    result = `Failed checks: ${out.failedChecks.join(', ')}`;
  } else {
    result = `Could not read this ${LABEL[kind]}: ${out.error.message}`;
  }
  const reasons = [from === 'photo' ? 'read from a photo' : 'read from pasted text', out.reason];
  if (!out.ok && asked && !opts.askCloud) reasons.push('no one to ask, so nothing was sent');
  if (!out.ok && !inst.allowCloud) {
    reasons.push('cloud help is off for this automation, so nothing was sent');
    result = `${result.replace(/\.?$/, '.')} Cloud help is off, so nothing was sent. To let the cloud try, turn on Allow cloud help in Settings.`;
  }
  const entry: LedgerEntry = {
    id: uid('run'), at: t0, installId: inst.id, automation: inst.title, step: 'extract', level, ms: now() - t0, ok: out.ok,
    result, reason: reasons.filter(Boolean).join(' → '), calls: { ...out.calls }, ...(sent.length && { sent: sent.join('\n---\n') }),
  };
  return {
    entry, state: { ...inst.state, last: { at: t0, ok: entry.ok, level, result } },
    ...(output && { output: output as unknown as Json }),
  };
}
