// Reading prices and stock words from page text (L0, no model).

// A run of digits with optional thousands groups and a 1–2 digit decimal part (1,250.00 · 1.250,00 · 24,99 · 1 250 ·
// 1'250.00), lakh grouping (1,29,999 · 12,34,567.50), or a bare decimal such as ".99". Never starts inside another number ("Rs.1,299" still reads).
// A plain space groups digits only when no other separator does and no word follows ("₹499 250 g" is ₹499, see hits).
const NUMBER = /(?<!\d)(?<!\d[.,'’])(?:\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d{1,2})?|\d{1,3}(?:[.,'’\u00a0\u202f ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?|[.,]\d{1,2}(?![.,]\d))(?!\d)/g;

const CODES = 'USD|EUR|GBP|JPY|INR|CAD|AUD|NZD|CHF|CNY|HKD|SGD|SEK|NOK|DKK|PLN|BRL|MXN|ZAR|KRW|RUB|TRY';
const MARK_BEFORE = new RegExp(`(US\\$|C\\$|A\\$|NZ\\$|R\\$|[$€£¥₹₩₽₺¢]|\\b(?:${CODES})|\\bRs\\.?|\\bkr\\.?)\\s*$`);
const MARK_AFTER = new RegExp(`^\\s*(US\\$|[$€£¥₹₩₽₺¢]|(?:${CODES})\\b|kr\\b|zł)`);
/** Spellings of one currency, so "$24.99" and "USD 24.99" count as the same mark. */
const SAME: Record<string, string> = {
  $: 'USD', US$: 'USD', 'C$': 'CAD', 'A$': 'AUD', 'NZ$': 'NZD', 'R$': 'BRL', '€': 'EUR', '£': 'GBP', '¥': 'JPY',
  '₹': 'INR', Rs: 'INR', 'Rs.': 'INR', '₩': 'KRW', '₽': 'RUB', '₺': 'TRY', 'kr.': 'kr', zł: 'PLN',
};
const MARK_ANY = new RegExp(`US\\$|C\\$|A\\$|NZ\\$|R\\$|[$€£¥₹₩₽₺¢]|\\b(?:${CODES})\\b|\\bRs\\.?(?=\\s*\\d)|\\bkr\\b|zł`);
/** Whether `text` has a currency sign or code anywhere. */
export const hasCurrencyMark = (text: string) => MARK_ANY.test(text);

// "Was $30.00 Now $24.99", "Sale $19.99 (reg. $25)": the number after the last cue is the current price.
const NOW_CUE = /\b(now|sale|today|deal)\b/gi;
// Labels that put an old or list price right before its number: "M.R.P.: ₹1,499", "List Price: $34.99", "Was $30".
// Only a currency mark (no digits) may sit between the label and the number, so "M.R.P.: ₹999 ₹799" marks just ₹999.
const OLD_CUE = /(?:\bm\.?\s?r\.?\s?p\b\.?|\bmaximum\s+retail\s+price|\bm\.?\s?s\.?\s?r\.?\s?p\b\.?|\brrp\b|\blist\s+price|\blist\s*:|\bwas|\btypical\s+price|\bregular\s+price|\breg\b\.?|\boriginal\s+price|\bcompare\s+at|\bstrike\s+price)\s*(?:\([^)]{0,24}\))?\s*:?\s*[^\s\d]{0,4}\s*$/i;
/** Whether `text` ends with an old/list price label (optionally followed by a currency mark). */
export const oldCueBefore = (text: string) => OLD_CUE.test(text.slice(-48));

interface Hit { value: number; mark?: string; index: number; old: boolean }

function toNumber(raw0: string): number | null {
  const raw = raw0.replace(/[\u00a0\u202f '’]/g, '');
  const lastSep = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
  let normal: string;
  if (lastSep < 0) normal = raw;
  else {
    const decimals = raw.length - lastSep - 1;
    // A final separator followed by exactly 3 digits is a thousands separator ("1,250", "1.250").
    normal = decimals === 3
      ? raw.replace(/[.,]/g, '')
      : `${raw.slice(0, lastSep).replace(/[.,]/g, '') || '0'}.${raw.slice(lastSep + 1)}`;
  }
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}

/**
 * "499 250" read as one number only when the space really groups thousands: not beside other group separators
 * ("1,299 250") and not before a word such as a unit or a count ("499 250 g", "5 100 ct"). Otherwise the first part.
 */
function spaceGroups(raw: string, after: string): string {
  if (!raw.includes(' ')) return raw;
  const groups = raw.replace(/[.,]\d{1,2}$/, '');
  if (/[.,'’\u00a0\u202f]/.test(groups) || (/^\s*\p{L}/u.test(after) && !MARK_AFTER.test(after))) return raw.slice(0, raw.indexOf(' '));
  return raw;
}

function hits(text: string): Hit[] {
  const out: Hit[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const end = m.index + m[0].length;
    if (/^\s*%/.test(text.slice(end, end + 3))) continue; // "20%" is a discount, not a price
    const raw = spaceGroups(m[0], text.slice(end, end + 8));
    const rawEnd = m.index + raw.length;
    const found = MARK_BEFORE.exec(text.slice(Math.max(0, m.index - 6), m.index))?.[1] ?? MARK_AFTER.exec(text.slice(rawEnd, rawEnd + 6))?.[1];
    if (!found && /^[.,]/.test(raw)) continue; // ".5" alone is not a price; "$.99" is
    const value = toNumber(raw);
    if (value === null) continue;
    out.push({ value, index: m.index, old: oldCueBefore(text.slice(0, m.index)), ...(found && { mark: SAME[found] ?? found }) });
  }
  return out;
}

/**
 * The price in `text` and its currency mark; null when there is none or the text is ambiguous. Numbers labelled
 * as old or list prices are skipped when another price is there; `old` says the only price is such a label's.
 */
export function readPrice(text: string): { value: number; mark?: string; old?: true } | null {
  const all = hits(text);
  const marked = all.filter((h) => h.mark);
  let pool = marked.length ? marked : all;
  const current = pool.filter((h) => !h.old);
  if (current.length) pool = current;
  if (pool.length === 0) return null;
  const pick = (h: Hit) => ({ value: h.value, ...(h.mark && { mark: h.mark }), ...(h.old && { old: true as const }) });
  if (pool.length === 1 || new Set(pool.map((h) => h.value)).size === 1) return pick(pool[0]!);
  const cues = [...text.matchAll(NOW_CUE)];
  const cueAt = cues.length ? cues[cues.length - 1]!.index : -1;
  const afterCue = cueAt >= 0 ? pool.find((h) => h.index > cueAt) : undefined;
  // Two different prices and nothing says which is current (e.g. "$30.00 $24.99"): let the run heal instead.
  return afterCue ? pick(afterCue) : null;
}

/** "$24.99", "24,99 €", "USD 24.99", "Was $30 Now $24.99" → number; null when there is no single price. */
export function parsePrice(text: string): number | null {
  return readPrice(text)?.value ?? null;
}

// Lines with a number that are about delivery, discounts or ratings rather than the selling price.
const NOT_PRICE = /\b(delivery|shipping|postage|over|off|save|saving|coupon|discount|orders?|minimum|spend|rewards?|points?|reviews?|ratings?|stars?)\b/i;
// Instalment lines: "EMI from ₹2,167", "$41.67/mo.", "₹1,083 per month", "₹2,083 p.m.", "or 4 payments of $6.25".
const PER_MONTH = /\bemi\b|\/\s*mo(?:nth)?\b|\/\s*mth\b|\bper\s+month\b|\ba\s+month\b|\bmonthly\b|\binstal+ments?\b|\bpayments?\s+of\b|\bmo\.(?!\w)|\bp\.?\s?m\.?(?!\w)/i;
// A percent badge inside the price element ("₹1,299 13% off", "$24.99 Save 20%", "(-13%)") says nothing about which
// number is the price, so it is left out before looking for delivery or discount words.
const PERCENT_BADGE = /\(\s*-?\d+(?:\.\d+)?\s*%\s*(?:off)?\s*\)|\bsave\s+\d+(?:\.\d+)?\s*%|-?\b\d+(?:\.\d+)?\s*%(?:\s*off\b)?/gi;
const withoutBadge = (text: string) => text.replace(PERCENT_BADGE, ' ');

/** Lines about delivery, discounts, ratings or monthly payments: never the selling price. */
export const isPriceNote = (text: string) => NOT_PRICE.test(withoutBadge(text)) || PER_MONTH.test(text);

/**
 * Why `text` is not a believable reading of the price, or null when it is. With `sample` (the text the price
 * had when it was set up), the currency mark must stay the same, so a rule that drifts onto "1.7 litres" or a
 * delivery threshold fails into a heal instead of being compared with the target.
 */
export function priceProblem(text: string, sample?: string): string | null {
  const r = readPrice(text);
  if (!r) return `"${text}" is not a price`;
  if (r.old) return `"${text}" looks like an old or list price, not the current price`;
  if (PER_MONTH.test(text)) return `"${text}" looks like a monthly payment, not the price`;
  if (NOT_PRICE.test(withoutBadge(text))) return `"${text}" looks like a delivery or discount note, not the price`;
  const was = sample === undefined ? undefined : readPrice(sample)?.mark;
  if (was && r.mark !== was) return `"${text}" does not have the currency of the saved price "${sample}"`;
  return null;
}

const OUT = /\b(out of stock|sold out|unavailable|not available|no longer available)\b/i;
const IN = /\b(in stock|available|back in stock|ships today|only \d+ left)\b/i;
export const STOCK_WORDS = /\b(in stock|out of stock|sold out|available|unavailable|back in stock|pre-?order|backorder|only \d+ left)\b/i;

/** true / false from stock words, null when the text says neither. */
export function parseStock(text: string): boolean | null {
  if (OUT.test(text)) return false;
  if (IN.test(text)) return true;
  return null;
}

// schema.org availability values (full URL or short form) and the og/product meta spellings.
const AVAILABLE = new Set(['instock', 'limitedavailability', 'onlineonly', 'instoreonly']);
const GONE = new Set(['outofstock', 'soldout', 'discontinued', 'oos']);

/** true / false from a structured-data availability value, null when it says neither (pre-order, unknown). */
export function stockFromAvailability(v: string | undefined): boolean | null {
  const k = (v ?? '').trim().toLowerCase().replace(/^https?:\/\/schema\.org\//, '').replace(/[\s_-]/g, '');
  if (AVAILABLE.has(k)) return true;
  if (GONE.has(k)) return false;
  return null;
}

/** A structured-data amount as page-style text the parser reads back: "₹1,299.00", "$24.99", "1299.00". */
export function formatMoney(value: number, currency?: string): string {
  if (currency) {
    try { return new Intl.NumberFormat('en', { style: 'currency', currency }).format(value); } catch { /* not an ISO code */ }
    return `${currency} ${value.toFixed(2)}`;
  }
  return value.toFixed(2);
}

export const formatPrice = (n: number) => n.toFixed(2);
