// Rule engine (LLD §4.5): reads fields from HTML with a binding's rules, the L0 replacement for a compiled AI step.
import { readDates, readNumbers } from '@once/ai';
import { err, ok, onceError, safeRegex, type Json, type Result, type Rule } from '@once/spec';
import { htmlText } from './html-text';

export interface RuleFailure { field: string; reason: string }

const collapse = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

// A number token: digits with . , or a space-like gap between digit groups, optionally signed.
const NUMBER_TOKEN = /-?\d(?:[\d.,]|[ \u00a0\u2009\u202f](?=\d))*/;
const CURRENCY = '[$€£¥₹]|\\b(?:USD|EUR|GBP|JPY|INR|CAD|AUD|CHF)\\b';
const PRICE = new RegExp(`(?:${CURRENCY})\\s?(-?\\d(?:[\\d.,]|[ \\u00a0\\u2009\\u202f](?=\\d))*)|(-?\\d(?:[\\d.,]|[ \\u00a0\\u2009\\u202f](?=\\d))*)\\s?(?:${CURRENCY})`, 'i');

/** The first number, read with the verifier's separator rules ("1.234,50" → 1234.5). */
export function firstNumber(text: string): number | null {
  const m = NUMBER_TOKEN.exec(text);
  if (!m) return null;
  const neg = m[0].startsWith('-');
  const n = readNumbers(neg ? m[0].slice(1) : m[0])[0];
  return n === undefined ? null : neg ? -n : n;
}

/** The first number next to a currency sign or code; a plain number when there is no currency at all. */
export function firstPrice(text: string): number | null {
  const m = PRICE.exec(text);
  return m ? firstNumber(m[1] ?? m[2] ?? '') : firstNumber(text);
}

/** The first date in §6 forms as YYYY-MM-DD (for DD/MM vs MM/DD, the DD/MM reading). */
export function firstDate(text: string): string | null {
  return [...readDates(text)][0] ?? null;
}

const NEGATION = /\b(?:out of stock|sold out|unavailable|not (?:currently )?(?:in stock|available)|no longer (?:in stock|available))\b/i;

/** The text says the thing is not there ("out of stock", "unavailable", "not in stock", ...), as whole phrases. */
export const negatedMatch = (text: string): boolean => NEGATION.test(text);

// Whole words, so 'available' never matches inside "unavailable" and 'stock' never inside "restocking".
const wordRe = (w: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${w.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');

function parse(rule: Rule, raw: string): Result<Json, string> {
  const text = rule.trim ? raw.slice(0, rule.trim) : raw;
  switch (rule.parse) {
    case 'text': return text ? ok(text) : err('is empty');
    case 'number': { const n = firstNumber(text); return n === null ? err(`has no number ("${text.slice(0, 40)}")`) : ok(n); }
    case 'price': { const n = firstPrice(text); return n === null ? err(`has no price ("${text.slice(0, 40)}")`) : ok(n); }
    case 'date': { const d = firstDate(text); return d === null ? err(`has no date ("${text.slice(0, 40)}")`) : ok(d); }
    case 'present': return ok(true);
    case 'match': {
      // A negated line ("Not in stock") is no, unless the rule is looking for the negation itself ('sold out').
      const words = rule.match ?? [];
      return ok(words.some((w) => wordRe(w).test(text)) && (words.some(negatedMatch) || !negatedMatch(text)));
    }
  }
}

function setPath(out: Record<string, Json>, path: string, v: Json): void {
  const keys = path.split('.');
  let cur = out;
  for (const k of keys.slice(0, -1)) {
    const next = cur[k];
    cur = (cur[k] = next !== null && typeof next === 'object' && !Array.isArray(next) ? next : {}) as Record<string, Json>;
  }
  cur[keys[keys.length - 1]!] = v;
}

/** The raw text a rule reads, or why there is none. `present` reads "" when the element is missing. */
function read(rule: Rule, doc: Document, pageText: () => string): Result<string | null, string> {
  const from = rule.from;
  if ('css' in from) {
    let els: NodeListOf<Element>;
    try { els = doc.querySelectorAll(from.css); } catch { return err(`has a bad selector ${from.css}`); }
    const el = els[from.nth ?? 0];
    if (!el) return rule.parse === 'present' ? ok(null) : err(`not found (${from.css})`);
    const attr = from.attr ?? 'text';
    if (attr === 'text') return ok(collapse(el.textContent));
    const v = el.getAttribute(attr);
    return v === null ? err(`has no ${attr} (${from.css})`) : ok(collapse(v));
  }
  const re = safeRegex(from.textPattern, 'm');   // page text is one line per block; ^ and $ match per line
  if (!re.ok) return err(`has an unsafe pattern: ${re.error}`);
  const m = re.value.exec(pageText());
  if (!m) return rule.parse === 'present' ? ok(null) : err('not found (pattern)');
  return ok(collapse(m[from.group ?? (m.length > 1 ? 1 : 0)]));
}

/**
 * Applies a binding's rules to a page. Stops at the first failure: { code: STEP_FAILED,
 * message: "price not found (.price)", detail: { field, reason } }.
 */
export function applyRules(html: string, rules: Rule[], parseDoc: (html: string) => Document): Result<Record<string, Json>> {
  const doc = parseDoc(html);
  let text: string | undefined;
  const pageText = () => (text ??= htmlText(html));
  const out: Record<string, Json> = {};
  for (const rule of rules) {
    const raw = read(rule, doc, pageText);
    const value = !raw.ok ? raw : raw.value === null ? ok(false) : parse(rule, raw.value);
    if (!value.ok) {
      const failure: RuleFailure = { field: rule.field, reason: value.error };
      return err(onceError('STEP_FAILED', `${rule.field} ${value.error}`, { detail: failure }));
    }
    setPath(out, rule.field, value.value);
  }
  return ok(out);
}

/** parseDoc for the browser, the offscreen document and happy-dom tests. */
export const parseHtml = (html: string): Document => new DOMParser().parseFromString(html, 'text/html');
