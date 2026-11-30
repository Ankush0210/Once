// Page outline for pick prompts (LLD §4.6), from the live DOM. Same candidate format as the runtime's
// outlineFromHtml, so one pick prompt works on both. Values of form fields never enter the outline:
// candidates come from fingerprintOf, which never reads input values, and hidden inputs aren't visible.
import { candidateLine } from '@once/ai/pick-prompt';
import { estTokens } from '@once/ai/tokens';
import { clean, fingerprintOf, isVisible, roleOf } from '@once/runtime/act/fingerprint';
import type { Candidate, Outline } from '@once/runtime/context';
import type { Role } from '@once/spec';
import type { Handles } from './handles';
import { inOverlay } from './overlay';

export const MAX_INTERACTIVE = 150;
export const MAX_FIELDS = 120;

const INTERACTIVE_ROLES = new Set<Role>(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'option', 'tab', 'menuitem']);
const NOT_TEXT = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'BUTTON', 'HEAD', 'TITLE']);
const STOCK = /\b(?:in stock|out of stock|available|sold out)\b/i;
const MONTH = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d/i;
const VALUE = /\d|[$€£¥₹]/;

const isHeading = (el: Element) => /^H[1-6]$/.test(el.tagName) || el.getAttribute('role') === 'heading';
const ownText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');

function interactive(el: Element, role: Role): boolean {
  if (INTERACTIVE_ROLES.has(role)) return true;
  if (el.hasAttribute('onclick')) return true;
  const tab = el.getAttribute('tabindex');
  return tab !== null && tab.trim() !== '' && Number(tab) >= 0;
}

function isValueText(el: Element, text: string): boolean {
  if (NOT_TEXT.has(el.tagName) || !ownText(el)) return false;
  return isHeading(el) || VALUE.test(text) || STOCK.test(text) || MONTH.test(text);
}

/**
 * Builds an outline of `doc` and records candidate ids in `handles`.
 * - interactive: visible elements with an interactive role, `onclick` or `tabindex ≥ 0`; deduplicated by (role, name).
 * - fields: visible leaf-ish elements with a number, currency, date or stock word, plus headings.
 * Both are in reading (document) order, capped at `max` (150 / 120 by default), with `truncated` set when cut.
 */
export function buildOutline(doc: Document, kind: 'interactive' | 'fields', handles: Handles, max?: number): Outline {
  const limit = max ?? (kind === 'interactive' ? MAX_INTERACTIVE : MAX_FIELDS);
  const candidates: Candidate[] = [];
  const elements = new Map<string, Element>();
  const seen = new Set<string>();
  let truncated = false;

  for (const el of doc.body?.querySelectorAll('*') ?? []) {
    if (inOverlay(el)) continue;
    if (kind === 'interactive' ? !interactive(el, roleOf(el)) : !isValueText(el, clean(el.textContent, 80))) continue;
    if (!isVisible(el)) continue;
    const fp = fingerprintOf(el);
    if (kind === 'interactive') {
      // Unnamed controls are told apart by their surroundings rather than collapsed into one.
      const key = `${fp.role}|${fp.name.toLowerCase()}|${fp.name ? '' : fp.near}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    if (candidates.length >= limit) { truncated = true; break; }
    const cid = `c${candidates.length + 1}`;
    candidates.push({
      cid, role: fp.role, name: clean(fp.name, 80), text: fp.text,
      ...(fp.label ? { label: fp.label } : {}), region: fp.region, near: fp.near, kind: kind === 'interactive' ? 'interactive' : 'value',
    });
    elements.set(cid, el);
  }
  handles.setCandidates(elements);
  const url = doc.location?.href ?? '';
  const title = clean(doc.title, 200);
  const lines = [url, title, ...candidates.map(candidateLine)].join('\n');
  return { url, title, candidates, truncated, estTokens: estTokens(lines) };
}
