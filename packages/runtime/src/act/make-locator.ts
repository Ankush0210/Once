// Stable locator generation and lookup (LLD §2.4, §7.3). Pure DOM; shared by the content script and FakeTabDriver.
import type { Locator, Role } from '@once/spec';
import { accessibleName, clean, cssString, isVisible, roleOf } from './fingerprint';

const MAX_CSS = 500;
const PLAIN_ID = /^-?[A-Za-z_][\w-]*$/;

/** True for ids that look machine-made: ≥ 6 digits, React-style `:r1:`, or a hash-like segment (≥ 5 chars, ≥ 2 digits, a letter). */
export function isGeneratedId(id: string): boolean {
  if ((id.match(/\d/g) ?? []).length >= 6 || id.includes(':')) return true;
  return id.split(/[-_.]/).some((seg) => seg.length >= 5 && (seg.match(/\d/g) ?? []).length >= 2 && /[a-z]/i.test(seg));
}

/** Classes that read like words (no digits, ≥ 3 letters) are kept in structural paths; others are dropped. */
export function isSemanticClass(c: string): boolean {
  return /^[A-Za-z_-]+$/.test(c) && (c.match(/[A-Za-z]/g) ?? []).length >= 3;
}

function select(root: ParentNode, css: string): Element[] {
  try {
    return Array.from(root.querySelectorAll(css));
  } catch {
    return []; // invalid selector
  }
}

function byRoleName(root: ParentNode, role: Role, name?: string): Element[] {
  const want = name === undefined ? undefined : clean(name).toLowerCase();
  return Array.from(root.querySelectorAll('*'))
    .filter((e) => roleOf(e) === role && (want === undefined || accessibleName(e).toLowerCase() === want));
}

/** `hits` (visible ones, plus `el` itself) are exactly `el`. */
function isOnly(hits: Element[], el: Element): boolean {
  const shown = hits.filter((m) => m === el || isVisible(m));
  return shown.length === 1 && shown[0] === el;
}

function frameOf(el: Element): { frame?: number } {
  const host = el.ownerDocument.defaultView?.frameElement;
  if (!host) return {};
  const i = Array.from(host.ownerDocument.querySelectorAll('iframe')).indexOf(host as HTMLIFrameElement);
  return i >= 0 ? { frame: i } : {};
}

function segment(e: Element): string {
  const classes = Array.from(e.classList).filter(isSemanticClass).slice(0, 2).map((c) => `.${c}`).join('');
  let n = 1;
  for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === e.tagName) n++;
  return `${e.tagName.toLowerCase()}${classes}:nth-of-type(${n})`;
}

/**
 * The first locator in LLD §7.3 order that is unique among visible elements: data-testid, #id (unless
 * generated), tag[name], tag[aria-label], tag[placeholder], role + name (css `*`), then a structural
 * path of at most 5 ancestors (with `nth` if even that isn't unique). Always carries `role` and `name`.
 */
export function makeLocator(el: Element): Locator {
  const doc = el.ownerDocument;
  const tag = el.tagName.toLowerCase();
  const role = roleOf(el);
  const name = accessibleName(el);
  const base = { role, ...(name ? { name } : {}), ...frameOf(el) };

  const candidates: string[] = [];
  const testId = el.getAttribute('data-testid');
  if (testId) candidates.push(`[data-testid="${cssString(testId)}"]`);
  if (el.id && !isGeneratedId(el.id)) candidates.push(PLAIN_ID.test(el.id) ? `#${el.id}` : `[id="${cssString(el.id)}"]`);
  for (const a of ['name', 'aria-label', 'placeholder']) {
    const v = el.getAttribute(a);
    if (v) candidates.push(`${tag}[${a}="${cssString(v)}"]`);
  }
  for (const css of candidates) if (css.length <= MAX_CSS && isOnly(select(doc, css), el)) return { css, ...base };

  if (role !== 'generic' && name && isOnly(byRoleName(doc, role, name), el)) return { css: '*', ...base };

  let css = segment(el);
  let up = el.parentElement;
  for (let i = 0; i < 5 && up && up.tagName !== 'HTML' && !isOnly(select(doc, css), el); i++, up = up.parentElement) {
    css = `${segment(up)} > ${css}`;
  }
  const hits = select(doc, css).filter((m) => m === el || isVisible(m));
  return hits.length === 1 ? { css, ...base } : { css, ...base, nth: Math.max(0, hits.indexOf(el)) };
}

/**
 * Visible elements a locator points at: css matches (narrowed by `nth`), else, when css is `*` or
 * matches nothing, elements with the locator's role and accessible name. Same-origin `frame` only.
 */
export function queryLocator(doc: Document, loc: Locator): Element[] {
  const root = loc.frame === undefined ? doc : doc.querySelectorAll('iframe')[loc.frame]?.contentDocument;
  if (!root) return [];
  const css = loc.css === '*' ? [] : select(root, loc.css).filter(isVisible);
  const picked = loc.nth === undefined ? css : css.slice(loc.nth, loc.nth + 1);
  if (picked.length) return picked;
  return loc.role ? byRoleName(root, loc.role, loc.name).filter(isVisible) : [];
}
