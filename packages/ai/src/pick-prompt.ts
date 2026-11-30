import { err, isPlainObject, ok, onceError, type OutSchema, type Result } from '@once/spec';
import type { BuiltPrompt } from './client';
import { estTokens } from './tokens';

// Structural subsets of the runtime's Outline and Candidate (LLD §4.6); @once/ai can't depend on @once/runtime.
export interface PickCandidate { cid: string; role: string; name: string; region: string; near: string }
export interface PickOutline { url: string; title: string; candidates: PickCandidate[] }

export interface PickItem {
  key: string;
  description: string;
  role?: string;            // targets: expected ARIA role
  parse?: string;           // fields: expected parse ('price', 'date', ...)
  previous?: { name: string; role: string; near: string };   // heal/relocate only
}

export interface PickPromptInput {
  outline: PickOutline;
  items: PickItem[];
  /** Why the previous level's picks failed the live test (configure passes them on to L2). */
  failures?: string[];
}

/** Fixed pick output schema (LLD §9.4). */
export const PickSchema: OutSchema = {
  type: 'object',
  properties: {
    picks: {
      type: 'array',
      maxItems: 50,
      items: { type: 'object', properties: { key: { type: 'string' }, cid: { type: 'string' } }, required: ['key', 'cid'] },
    },
  },
  required: ['picks'],
};

// Page text is untrusted: keep each field on one line and inside the column.
const cell = (s: string, max: number) => s.replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return cell(url, 80); }
}

export const candidateLine = (c: PickCandidate): string =>
  `${cell(c.cid, 16)}|${cell(c.role, 16)}|${cell(c.name, 80)}|${cell(c.region, 10)}|${c.near ? `near:${cell(c.near, 60)}` : ''}`;

/** Configure / re-locate prompt (LLD §9.3). `userText` is the page part that would leave the device. */
export function buildPickPrompt({ outline, items, failures }: PickPromptInput): BuiltPrompt {
  const find = items.map((i) => {
    const expect = [i.role && `role ${i.role}`, i.parse && `parse ${i.parse}`].filter(Boolean).join(', ');
    return `${i.key} — ${cell(i.description, 160)}${expect ? ` — ${expect}` : ''}`;
  });
  const prev = items.filter((i) => i.previous).map((i) => {
    const p = i.previous!;
    return `${i.key}: ${cell(p.role, 16)} "${cell(p.name, 80)}"${p.near ? ` near "${cell(p.near, 60)}"` : ''}`;
  });
  const page = `Page: ${cell(outline.title, 120)} (${hostOf(outline.url)})`;
  const candidates = `Candidates (id|role|name|region|near):\n${outline.candidates.map(candidateLine).join('\n')}`;
  const lines = [
    'You choose page elements. Reply with JSON only.',
    page,
    `Find:\n${find.join('\n')}`,
    ...(prev.length ? [`Previously it looked like:\n${prev.join('\n')}`] : []),
    candidates,
    ...(failures?.length ? [`Earlier picks failed: ${failures.map((f) => cell(f, 200)).join('; ')}. Choose again.`] : []),
    'Rules: choose only ids from the list; use "none" if nothing fits; never choose a different kind of control than asked.',
    `Output: {"picks":[${items.map((i) => `{"key":"${i.key}","cid":"<id or none>"}`).join(',')}]}`,
  ];
  const text = lines.join('\n');
  return { text, userText: `${page}\n${candidates}`, estTokens: estTokens(text) };
}

/**
 * Reads model picks at the trust boundary: every asked key maps to a listed cid or 'none'.
 * Unknown keys are ignored; a missing key or an invented cid becomes 'none'.
 */
export function readPicks(json: unknown, outline: PickOutline, keys: string[]): Result<Record<string, string>> {
  if (!isPlainObject(json) || !Array.isArray(json.picks)) return err(onceError('VERIFY_FAILED', 'picks must be {"picks":[...]}'));
  const cids = new Set(outline.candidates.map((c) => c.cid));
  const out: Record<string, string> = Object.fromEntries(keys.map((k) => [k, 'none']));
  for (const p of json.picks) {
    if (!isPlainObject(p) || typeof p.key !== 'string' || typeof p.cid !== 'string') continue;
    if (Object.hasOwn(out, p.key) && cids.has(p.cid)) out[p.key] = p.cid;
  }
  return ok(out);
}
