// Grounding normalizers (LLD §6): is a model value actually present in the source text?

/** Lowercase, strip punctuation and symbols, collapse whitespace. */
export const normText = (s: string): string =>
  s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/g, ' ').trim();

const LONG_VALUE = 40;
const TOKEN_SHARE = 0.8;

/** Substring of the normalized source; values over 40 chars pass when ≥ 80% of their tokens appear in it. */
export function groundString(value: string, source: string): boolean {
  const v = normText(value);
  if (!v) return true;
  const s = normText(source);
  if (s.includes(v)) return true;
  if (v.length <= LONG_VALUE) return false;
  const have = new Set(s.split(' '));
  const tokens = v.split(' ');
  return tokens.filter((t) => have.has(t)).length / tokens.length >= TOKEN_SHARE;
}

// ---- Numbers ----

const GAP = '[ \\u00a0\\u2009\\u202f]';
const SPACE_GROUPED = new RegExp(`^\\d{1,3}(?:${GAP}\\d{3})+(?:[.,]\\d+)?$`);

/** Every number the source could mean. Ambiguous forms ("1,234", "1.234") yield both readings. */
export function readNumbers(text: string): number[] {
  const out: number[] = [];
  // A minus counts only when it doesn't follow a word or digit ("SKU-42", "2026-05-03" are not negative).
  for (const m of text.matchAll(new RegExp(`(?:(?<![\\p{L}\\d])(-))?(?<![\\d.,])(\\d(?:[\\d.,]|${GAP}(?=\\d))*)`, 'gu'))) {
    for (const v of readings(m[2]!)) out.push(v, ...(m[1] ? [-v] : []));
  }
  return out;
}

function readings(token: string): number[] {
  if (SPACE_GROUPED.test(token)) return readPart(token.replace(new RegExp(GAP, 'g'), ''));
  return token.split(new RegExp(`${GAP}+`)).flatMap(readPart);
}

function readPart(raw: string): number[] {
  const p = raw.replace(/^[.,]+|[.,]+$/g, '');
  if (!p) return [];
  const dot = p.lastIndexOf('.');
  const comma = p.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    // Both marks: the last one is the decimal mark, the other separates thousands.
    const [dec, thou] = dot > comma ? ['.', ','] : [',', '.'];
    const n = Number(p.split(thou).join('').replace(dec, '.'));
    return Number.isFinite(n) ? [n] : runs(p);
  }
  const sep = dot >= 0 ? '.' : comma >= 0 ? ',' : '';
  if (!sep) return [Number(p)];
  const groups = p.split(sep);
  if (groups.length > 2) return groups.slice(1).every((g) => g.length === 3) ? [Number(groups.join(''))] : runs(p);
  const decimal = Number(groups.join('.'));
  return groups[1]!.length === 3 ? [Number(groups.join('')), decimal] : [decimal];
}

/** Dotted versions and the like: each digit run on its own. */
const runs = (p: string): number[] => (p.match(/\d+/g) ?? []).map(Number);

export const NUMBER_TOLERANCE = 0.005;

export const groundNumber = (value: number, source: string): boolean =>
  readNumbers(source).some((n) => Math.abs(n - value) <= NUMBER_TOLERANCE);

// ---- Dates ----

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function monthOf(word: string): number {
  const w = word.toLowerCase();
  const full = FULL_MONTHS.indexOf(w);
  if (full >= 0) return full + 1;
  return w === 'sept' ? 9 : w.length === 3 ? MONTHS.indexOf(w) + 1 : 0;
}

function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1) return null;
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Every YYYY-MM-DD the source could mean: ISO, DD/MM/YYYY and MM/DD/YYYY (both tried), D Month YYYY, Month D, YYYY. */
export function readDates(text: string): Set<string> {
  const out = new Set<string>();
  const add = (y: string, m: number, d: string) => { const v = iso(Number(y), m, Number(d)); if (v) out.add(v); };
  for (const [, y, m, d] of text.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) add(y!, Number(m), d!);
  for (const [, a, b, y] of text.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) {
    add(y!, Number(b), a!);   // DD/MM/YYYY
    add(y!, Number(a), b!);   // MM/DD/YYYY
  }
  for (const [, d, mon, y] of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,9})\.?,?\s+(\d{4})\b/gi)) add(y!, monthOf(mon!), d!);
  for (const [, mon, d, y] of text.matchAll(/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi)) add(y!, monthOf(mon!), d!);
  return out;
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const groundDate = (value: string, source: string): boolean => ISO_DATE.test(value) && readDates(source).has(value);
