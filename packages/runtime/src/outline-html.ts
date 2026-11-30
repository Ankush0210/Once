// A 'fields' outline from fetched HTML (LLD §4.6), for configuring fetch-based recipes without a tab.
// Same candidate format as the content script's outline, so the same pick prompt works on both.
import { candidateLine, estTokens } from '@once/ai';
import { accessibleName, clean, labelText, nearText, regionOf, roleOf } from './act/fingerprint';
import type { Candidate, Outline } from './context';
import { parseHtml } from './rules';

export const MAX_FIELD_CANDIDATES = 120;

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'BUTTON', 'HEAD', 'TITLE']);
const STOCK = /\b(?:in stock|out of stock|available|sold out)\b/i;
const VALUE = /\d|[$€£¥₹]/;

const isHeading = (el: Element) => /^H[1-6]$/.test(el.tagName) || el.getAttribute('role') === 'heading';

/** Leaf-ish: the element has text of its own, not only text inside its children. */
const ownText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');

const HIDDEN_STYLE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\b/i;

/**
 * Hidden by markup alone. A parsed (fetched) document is never rendered, so layout-based checks such as
 * checkVisibility() would call everything hidden; only attributes and inline styles count here.
 */
function hiddenAbove(el: Element): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (SKIP.has(e.tagName) || e.hasAttribute('hidden') || e.getAttribute('aria-hidden') === 'true') return true;
    if (HIDDEN_STYLE.test(e.getAttribute('style') ?? '')) return true;
  }
  return false;
}

export interface HtmlOutline {
  outline: Outline;
  /** The element behind a candidate id, for building a rule's selector with makeLocator. */
  element(cid: string): Element | undefined;
  doc: Document;
}

/**
 * Visible leaf-ish elements whose text has a number, currency, date or stock word, plus headings, in
 * reading order (at most 120). Form controls are skipped, so field values never enter the outline.
 */
export function outlineFromHtml(
  html: string, _kind: 'fields' = 'fields',
  opts: { url?: string; maxCandidates?: number; parseDoc?: (html: string) => Document } = {},
): HtmlOutline {
  const doc = (opts.parseDoc ?? parseHtml)(html);
  const max = opts.maxCandidates ?? MAX_FIELD_CANDIDATES;
  const candidates: Candidate[] = [];
  const elements = new Map<string, Element>();
  let truncated = false;
  for (const el of doc.body?.querySelectorAll('*') ?? []) {
    if (!ownText(el) || hiddenAbove(el)) continue;
    const text = clean(el.textContent, 80);
    if (!isHeading(el) && !VALUE.test(text) && !STOCK.test(text)) continue;
    if (candidates.length >= max) { truncated = true; break; }
    const cid = `c${candidates.length + 1}`;
    const label = labelText(el);
    candidates.push({
      cid, role: roleOf(el), name: clean(accessibleName(el), 80), text, ...(label ? { label } : {}),
      region: regionOf(el), near: nearText(el), kind: 'value',
    });
    elements.set(cid, el);
  }
  const url = opts.url ?? '';
  const title = clean(doc.title, 200);
  const lines = [url, title, ...candidates.map(candidateLine)].join('\n');
  return { outline: { url, title, candidates, truncated, estTokens: estTokens(lines) }, element: (cid) => elements.get(cid), doc };
}
