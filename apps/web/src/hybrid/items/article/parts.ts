// Splits a page's text into parts that each fit one Gemini Nano call, so the whole page is summarized however long it
// is. Parts break at section headings ("## " lines from extract.ts), then paragraph ends, then sentence ends; a
// sentence is cut only when it alone is too long. Joining the parts with blank lines gives the text back.
import { CHARS_PER_TOKEN, type Policy } from '@once/ai';

/**
 * About 3,000 tokens of page text per call: Nano took 14 s for 12,500 characters on an M2 (measured 29 Nov 2026), and
 * the prompt, part label and answer still fit under the device limit.
 */
const PART_TOKENS = 3000;
const PROMPT_TOKENS = 1000;
// Japanese, Chinese and Korean run near one character per token, not the Latin-script estimate.
const DENSE = new Set(['ja', 'zh', 'ko']);
/** Only against runaway pages (~250k characters); beyond it the result says how much of the page it covers. */
export const MAX_PARTS = 24;

export const partChars = (policy: Pick<Policy, 'deviceTokenLimit'>, lang: string): number =>
  Math.floor(Math.min(PART_TOKENS, policy.deviceTokenLimit - PROMPT_TOKENS) * (DENSE.has(lang) ? 1 : CHARS_PER_TOKEN));

const SENTENCE = /(?<=[.!?]["”’)]?)\s+|(?<=[。！？])/u;
const isHeading = (b: string) => b.startsWith('## ');

/** Packs `pieces` into chunks of at most `max` chars, joined by `sep`. */
function pack(pieces: string[], max: number, sep: string, breakBefore: (p: string, len: number) => boolean = () => false): string[] {
  const out: string[][] = [];
  let cur: string[] = [];
  let len = 0;
  for (const p of pieces) {
    if (cur.length && (len + sep.length + p.length > max || breakBefore(p, len))) {
      // A heading belongs with the section after it, so it never ends a part.
      const carry = cur.length > 1 && isHeading(cur.at(-1)!) ? [cur.pop()!] : [];
      out.push(cur);
      cur = carry;
      len = carry.join(sep).length;
    }
    len += (cur.length ? sep.length : 0) + p.length;
    cur.push(p);
  }
  if (cur.length) out.push(cur);
  return out.map((c) => c.join(sep));
}

/** A paragraph longer than `max`, as sentence-bounded pieces (hard cuts only inside a sentence that is too long). */
function sentences(block: string, max: number, sep: string): string[] {
  const cut = (s: string) => Array.from({ length: Math.ceil(s.length / max) }, (_, i) => s.slice(i * max, (i + 1) * max));
  return pack(block.split(SENTENCE).filter(Boolean).flatMap((s) => (s.length > max ? cut(s) : [s])), max, sep);
}

export function splitParts(text: string, max: number): string[] {
  // Japanese sentences run on without a space; a hard cut never happens to Latin text unless a "sentence" is huge.
  const sep = /[。！？]/.test(text) && !/[.!?]\s/.test(text) ? '' : ' ';
  const blocks = text.split('\n\n').flatMap((b) => (b.length > max ? sentences(b, max, sep) : [b]));
  // A new section starts a new part once the current part is half full.
  return pack(blocks, max, '\n\n', (b, len) => isHeading(b) && len >= max / 2);
}

/** The parts a run covers (at most MAX_PARTS) and the percent of the page's `total` characters they hold. */
export function coverParts(parts: string[], total: number): { parts: string[]; share: number } {
  if (parts.length <= MAX_PARTS) return { parts, share: 100 };
  const kept = parts.slice(0, MAX_PARTS);
  return { parts: kept, share: Math.min(99, Math.round((kept.join('\n\n').length / total) * 100)) };
}
