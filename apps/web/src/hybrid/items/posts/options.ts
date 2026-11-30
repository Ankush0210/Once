// The New posts watcher's options, from its install fields (Settings, also chosen at install). Fields saved before an
// option existed read as its default, which is how the watcher behaved before: one line each, short, 5 per alert.
import type { FieldDef } from '../../catalog';
import type { Size } from '../article/checks';
import type { Install } from '../../storage';
import { MAX_SUMMARIES } from './summary';

export const MODES = ['off', 'one line each', 'full post'] as const;
export type Mode = (typeof MODES)[number];
export const SIZE_NAMES = ['short', 'detailed'] as const satisfies readonly Size[];

export interface PostOptions {
  mode: Mode;
  /** Full post: at most this many new posts are read in full per check; the rest get one line. */
  fullMax: number;
  size: Size;
  only: string[];
  skip: string[];
  maxAlert: number;
}

/** "a, ,B ," → ["a", "b"]: comma separated, trimmed, lowercased. */
export const keywordsOf = (v: unknown): string[] =>
  String(v ?? '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);

const count = (v: unknown, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : def;
};

export function optionsOf(fields: Install['fields']): PostOptions {
  const mode = MODES.find((m) => m === fields.summaries) ?? 'one line each';
  const size = SIZE_NAMES.find((s) => s === fields.length) ?? 'short';
  return {
    mode, size, fullMax: count(fields.fullMax, 2), maxAlert: count(fields.maxAlert, 5),
    only: keywordsOf(fields.keywords), skip: keywordsOf(fields.skip),
  };
}

/** Any of `only` (or no `only` at all), and none of `skip`; capitals do not matter. */
export function wanted(p: { title: string; snippet: string }, o: Pick<PostOptions, 'only' | 'skip'>): boolean {
  const t = `${p.title} ${p.snippet}`.toLowerCase();
  return (!o.only.length || o.only.some((k) => t.includes(k))) && !o.skip.some((k) => t.includes(k));
}

/** "Full post (2 per check, short), …" for the card: a scheduled check reads in full only pages Once may already read. */
export function summariesText(o: PostOptions): string {
  if (o.mode === 'off') return 'Off, titles only';
  if (o.mode === 'one line each') return 'One line each';
  return `Full post (${o.fullMax} per check, ${o.size}), one line for a post Once may not read yet`;
}

export const OPTION_FIELDS: FieldDef[] = [
  {
    key: 'keywords', label: 'Only posts with these words', kind: 'text', required: false,
    hint: 'Comma separated, for example: nurse, night shift. Any one matches; capitals do not matter. Empty: every new post.',
  },
  {
    key: 'skip', label: 'Skip posts with these words', kind: 'text', required: false,
    hint: 'Comma separated. A post with any of these is left out, even if it has your words above.',
  },
  {
    key: 'summaries', label: 'Summaries of new posts', kind: 'select', required: true, default: 'one line each', options: [...MODES],
    hint: 'Off: titles only, no model. One line each: Gemini Nano writes a line per post. Full post: Nano summarises a post’s own page if Once may read it already; else one line, and Summarise on the card asks.',
  },
  {
    key: 'fullMax', label: 'Full summaries per check', kind: 'number', required: true, default: 2, min: 1,
    hint: 'With Full post: at most this many new posts are read in full each check; the others get one line.',
  },
  {
    key: 'length', label: 'Summary length', kind: 'select', required: true, default: 'short', options: [...SIZE_NAMES],
    hint: 'Short: 2 sentences and up to 3 key points. Detailed: up to 4 sentences and 6 key points. For full post summaries.',
  },
  {
    key: 'maxAlert', label: 'At most N posts per alert', kind: 'number', required: true, default: 5, min: 1,
    hint: `More new posts still count and show on this card; the alert ends with “and N more”. Gemini Nano writes a line for the first ${MAX_SUMMARIES} posts in an alert; any after those show their titles.`,
  },
];
