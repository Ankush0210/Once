// Code checks on a model's summary, beyond the output schema: every number and every quoted phrase must be in the
// page text it read, and the summary and key points stay within the step's counts (a short page: at most three
// sentences and three to five points; one part of a long page; the combined summary of a long page). A summary that
// invents a figure or a quote fails here, whatever model wrote it.
import { normText, NUMBER_TOLERANCE, readNumbers, type Failure } from '@once/ai';

export interface Gist { summary: string; keyPoints: string[] }
export interface Limits { sentences: number; points: [min: number, max: number] }

/** A page that fits one call. */
export const ONE: Limits = { sentences: 3, points: [3, 5] };
/** One part of a long page: a short summary and its key facts. */
export const PART: Limits = { sentences: 3, points: [1, 6] };
/** The combined summary of a long page (also each round of combining). */
export const FINAL: Limits = { sentences: 4, points: [3, 7] };
/** A summary length the person chose (New posts watcher): the whole summary, in one call or combined. */
export const SIZES = {
  short: { sentences: 2, points: [2, 3] },
  detailed: { sentences: 4, points: [3, 6] },
} as const satisfies Record<string, Limits>;
export type Size = keyof typeof SIZES;

const NUMBER = /(?<![\p{L}\d])\d(?:[\d.,]*\d)?/gu;
// Straight, curly, low-high, guillemet and corner-bracket quotes. A lone apostrophe is never a quote.
const QUOTES = [/"([^"]+)"/g, /“([^”]+)”/g, /„([^“”]+)[“”]/g, /«\s*([^»]+?)\s*»/g, /‘([^’]{3,})’/g, /「([^」]+)」/g, /『([^』]+)』/g];
// A sentence ends at . ! ? followed by a space and a capital (so "1.8" and "e.g. this" do not split), or at 。！？.
// Not after an initial ("U.S.", "J. Smith") or a short title ("Dr. Lee"): news summaries are full of them, and a
// false split fails a good summary and pushes the person toward the cloud for nothing.
const SENTENCE_END = /(?<!(?:^|[\s(.])(?:\p{Lu}|Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|No|vs))[.!?]+["”’)]?\s+(?=[\p{Lu}\d"“‘(])|[。！？]+/gu;

const isGist = (v: unknown): v is Gist =>
  typeof v === 'object' && v !== null && typeof (v as Gist).summary === 'string' &&
  Array.isArray((v as Gist).keyPoints) && (v as Gist).keyPoints.every((p) => typeof p === 'string');

export const sentenceCount = (s: string): number => s.trim().split(SENTENCE_END).filter((x) => x.trim()).length;

/** The first `n` sentences of `s` (all of it when it has fewer). */
export function firstSentences(s: string, n: number): string {
  const text = s.trim();
  let count = 0;
  for (const m of text.matchAll(SENTENCE_END)) if (++count === n) return text.slice(0, m.index + m[0].length).trim();
  return text;
}

/**
 * Length is style, not truth: Gemini Nano often writes 4-5 sentences when asked for 3, and failing those answers
 * dropped 4 of 5 parts of a real page (29 Nov 2026). So code keeps the first sentences and points; the truth checks
 * (numbers, quotes) still run on what is kept.
 */
export function shapeGist(v: unknown, limits: Limits): unknown {
  if (!isGist(v)) return v;
  return { summary: firstSentences(v.summary, limits.sentences), keyPoints: v.keyPoints.map((p) => p.trim()).filter(Boolean).slice(0, limits.points[1]) };
}

/** Failures of the summary against `source` (the page text it stands for); empty when it passes. */
export function articleFailures(output: unknown, source: string, limits: Limits = ONE): Failure[] {
  if (!isGist(output)) return [{ check: 'schema', detail: 'expected { summary, keyPoints[] }' }];
  const out: Failure[] = [];
  const n = sentenceCount(output.summary);
  if (n > limits.sentences) out.push({ check: 'sentences', field: 'summary', detail: `${n} sentences; write at most ${limits.sentences}` });
  const points = output.keyPoints;
  const [min, max] = limits.points;
  if (points.length < min || points.length > max || points.some((p) => !p.trim())) {
    out.push({ check: 'points', field: 'keyPoints', detail: `give ${min} to ${max} non-empty key points (got ${points.filter((p) => p.trim()).length})` });
  }
  const texts: [string, string][] = [['summary', output.summary], ...points.map((p, i): [string, string] => [`keyPoints.${i}`, p])];
  const sourceText = normText(source);
  const have = readNumbers(source);
  const inSource = (v: number) => have.some((h) => Math.abs(h - v) <= NUMBER_TOLERANCE);
  for (const [field, t] of texts) {
    // Any reading of the number will do ("14,000" is 14000 or 14.0): only one that matches nothing on the page fails.
    const missing = [...t.matchAll(NUMBER)].map((m) => m[0]).filter((num) => !readNumbers(num).some(inSource));
    if (missing.length) out.push({ check: 'numbers', field, detail: `${missing.join(', ')} not in the page` });
    const quotes = QUOTES.flatMap((re) => [...t.matchAll(re)].map((m) => m[1]!)).filter((q) => normText(q) && !sourceText.includes(normText(q)));
    if (quotes.length) out.push({ check: 'quotes', field, detail: `quoted ${quotes.map((q) => `"${q}"`).join(', ')} not in the page` });
  }
  return out;
}
