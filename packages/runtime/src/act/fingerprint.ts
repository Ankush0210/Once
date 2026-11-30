// Pure DOM helpers for element fingerprints (LLD §2.4, §4.6, §7.2). Shared by the content script and FakeTabDriver.
// No globals: every DOM access goes through the element's own document, so elements from another
// happy-dom Window or a same-origin iframe work too.
import { normalizeText, ROLES, type Fingerprint, type Role, type TargetDef } from '@once/spec';

/** A fingerprint with only some fields known, e.g. one built from a target description. */
export type WeakFingerprint = Partial<Fingerprint>;

const MAX = { name: 200, text: 80, near: 60, attr: 200, short: 40 } as const;

/** Collapses whitespace, trims and cuts to `max` characters. */
export function clean(s: string | null | undefined, max: number = MAX.name): string {
  return (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

const SKIP_TEXT = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT']);
const FIELD_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * Visible-ish text under `root` in document order, skipping `skip`'s subtree, hidden subtrees and
 * form values (textarea content, select options). Images contribute their alt text.
 */
function textOf(root: Element, skip?: Element, max = 400): string {
  const parts: string[] = [];
  let size = 0;
  const walk = (node: Node): void => {
    if (size > max) return;
    if (node.nodeType === 3) {
      const t = node.textContent ?? '';
      parts.push(t);
      size += t.length;
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el === skip || SKIP_TEXT.has(el.tagName) || el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return;
    if (el.tagName === 'IMG') parts.push(` ${el.getAttribute('alt') ?? ''} `);
    parts.push(' ');
    el.childNodes.forEach(walk);
    parts.push(' ');
  };
  root.childNodes.forEach(walk);
  return clean(parts.join(''), max);
}

const EXPLICIT_ROLES: Record<string, Role> = {
  switch: 'checkbox', radio: 'checkbox', menuitemcheckbox: 'menuitem', menuitemradio: 'menuitem',
  listbox: 'combobox', gridcell: 'cell', columnheader: 'cell', rowheader: 'cell', image: 'img',
  presentation: 'generic', none: 'generic',
};
const BUTTON_INPUTS = new Set(['button', 'submit', 'reset', 'image']);
const NON_TEXT_INPUTS = new Set(['hidden', 'range', 'color', 'file']);

function inputRole(el: Element): Role {
  const type = (el.getAttribute('type') ?? 'text').toLowerCase();
  if (BUTTON_INPUTS.has(type)) return 'button';
  if (type === 'checkbox' || type === 'radio') return 'checkbox';
  if (NON_TEXT_INPUTS.has(type)) return 'generic';
  if (el.hasAttribute('list')) return 'combobox';
  return type === 'search' ? 'searchbox' : 'textbox';
}

/** The element's role: a known explicit `role` attribute, else the implicit HTML role, mapped onto `ROLES`. */
export function roleOf(el: Element): Role {
  const explicit = el.getAttribute('role')?.trim().split(/\s+/)[0]?.toLowerCase();
  if (explicit) {
    if ((ROLES as readonly string[]).includes(explicit)) return explicit as Role;
    const mapped = EXPLICIT_ROLES[explicit];
    if (mapped) return mapped;
  }
  const tag = el.tagName.toLowerCase();
  switch (tag) {
    case 'a': case 'area': return el.hasAttribute('href') ? 'link' : 'generic';
    case 'button': case 'summary': return 'button';
    case 'input': return inputRole(el);
    case 'textarea': return 'textbox';
    case 'select': return 'combobox';
    case 'option': return 'option';
    case 'li': return 'listitem';
    case 'tr': return 'row';
    case 'td': case 'th': return 'cell';
    case 'img': return 'img';
    default: return /^h[1-6]$/.test(tag) ? 'heading' : 'generic';
  }
}

const LABELABLE = new Set(['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'METER', 'OUTPUT', 'PROGRESS']);

/** Text of `aria-labelledby` targets, else of the `<label for>` or wrapping `<label>`. */
export function labelText(el: Element): string {
  const doc = el.ownerDocument;
  const ids = el.getAttribute('aria-labelledby')?.trim();
  if (ids) {
    const t = clean(ids.split(/\s+/).map((id) => {
      const ref = doc.getElementById(id);
      return ref ? textOf(ref) : '';
    }).join(' '));
    if (t) return t;
  }
  if (!LABELABLE.has(el.tagName)) return '';
  const label = (el.id ? doc.querySelector(`label[for="${cssString(el.id)}"]`) : null) ?? el.closest('label');
  return label ? clean(textOf(label, el)) : '';
}

/**
 * Accessible name, a documented approximation (LLD §4.6): aria-label → aria-labelledby → <label> →
 * alt/title → placeholder → text content. Button-like inputs use their `value`; other inputs never do.
 */
export function accessibleName(el: Element): string {
  const attr = (n: string) => clean(el.getAttribute(n));
  const isButtonInput = el.tagName === 'INPUT' && BUTTON_INPUTS.has((el.getAttribute('type') ?? '').toLowerCase());
  return attr('aria-label') || labelText(el) || attr('alt') || attr('title') || attr('placeholder')
    || (isButtonInput ? attr('value') : '') || ownText(el, MAX.name);
}

function ownText(el: Element, max: number): string {
  return FIELD_TAGS.has(el.tagName) ? '' : textOf(el, undefined, max);
}

const REGION_OF: [string, Fingerprint['region']][] = [
  ['header,[role=banner]', 'header'], ['nav,[role=navigation]', 'nav'], ['main,[role=main]', 'main'],
  ['aside,[role=complementary]', 'aside'], ['footer,[role=contentinfo]', 'footer'],
];

/** The nearest landmark around the element; a dialog anywhere above wins. */
export function regionOf(el: Element): Fingerprint['region'] {
  if (el.closest('dialog,[role=dialog],[role=alertdialog]')) return 'dialog';
  for (let e: Element | null = el; e; e = e.parentElement) {
    const node = e;
    const hit = REGION_OF.find(([sel]) => node.matches(sel));
    if (hit) return hit[1];
  }
  return 'unknown';
}

/** Up to 60 chars of text from the closest of 3 ancestors that has text besides the element's own. */
export function nearText(el: Element): string {
  let e = el.parentElement;
  for (let i = 0; e && i < 3 && e.tagName !== 'BODY'; i++, e = e.parentElement) {
    const t = textOf(e, el, MAX.near * 2).slice(0, MAX.near).trim();
    if (t) return t;
  }
  return '';
}

/**
 * Whether the element is shown. Uses `checkVisibility` where the browser has it; otherwise (happy-dom)
 * checks `hidden`, `display: none` up the tree and `visibility` on the element.
 */
export function isVisible(el: Element): boolean {
  if (el.tagName === 'INPUT' && el.getAttribute('type')?.toLowerCase() === 'hidden') return false;
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true });
  const view = el.ownerDocument.defaultView;
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (e.hasAttribute('hidden')) return false;
    if (view && view.getComputedStyle(e).display === 'none') return false;
  }
  const v = view?.getComputedStyle(el).visibility;
  return v !== 'hidden' && v !== 'collapse';
}

/** Escapes a value for a double-quoted CSS string. */
export function cssString(s: string): string {
  return s.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ');
}

/** The element's fingerprint (LLD §2.4). Never reads input values. Optional fields are omitted when empty. */
export function fingerprintOf(el: Element): Fingerprint {
  const attr = (n: string, max: number = MAX.attr) => clean(el.getAttribute(n), max) || undefined;
  const fp: Fingerprint = {
    role: roleOf(el),
    name: accessibleName(el),
    text: ownText(el, MAX.text),
    label: labelText(el) || undefined,
    tag: el.tagName.toLowerCase().slice(0, MAX.short),
    type: attr('type', MAX.short)?.toLowerCase(),
    placeholder: attr('placeholder'),
    testId: attr('data-testid'),
    idAttr: attr('id'),
    nameAttr: attr('name'),
    near: nearText(el),
    region: regionOf(el),
  };
  for (const k of Object.keys(fp) as (keyof Fingerprint)[]) if (fp[k] === undefined) delete fp[k];
  return fp;
}

const ROLE_GROUPS: Role[][] = [['link', 'button'], ['textbox', 'searchbox', 'combobox']];
const sameGroup = (a: Role, b: Role) => ROLE_GROUPS.some((g) => g.includes(a) && g.includes(b));

/** True when no role is expected, the roles match, or both are in one group (link/button, textbox/searchbox/combobox). */
export function roleCompatible(expected: Role | undefined, actual: Role): boolean {
  return !expected || expected === actual || sameGroup(expected, actual);
}

function tokens(s: string | undefined): Set<string> {
  const words = normalizeText(s ?? '').split(' ').filter(Boolean);
  if (words.length === 0 && s?.trim()) words.push(s.trim().toLowerCase()); // e.g. "×" or "To"
  return new Set(words);
}

/** Name tokens without bare numbers, so counts ("Cart (3)", "Inbox 12") don't break a stored locator. */
function nameTokens(s: string | undefined): Set<string> {
  const all = tokens(s);
  const words = [...all].filter((w) => !/^\d+$/.test(w));
  return words.length ? new Set(words) : all;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let both = 0;
  for (const t of a) if (b.has(t)) both++;
  return both / (a.size + b.size - both);
}

const union = (...sets: Set<string>[]) => new Set(sets.flatMap((s) => [...s]));

/**
 * Weighted similarity in [0, 1] (LLD §7.2). A component is dropped, and the weights renormalized, when
 * `expected` lacks it (which includes "missing on both sides"); one missing only on `actual` scores 0.
 */
export function score(actual: Fingerprint, expected: WeakFingerprint): number {
  const parts: [weight: number, value: number][] = [];
  if (expected.role) parts.push([0.25, expected.role === actual.role ? 1 : sameGroup(expected.role, actual.role) ? 0.6 : 0]);
  const name = nameTokens(expected.name);
  if (name.size) parts.push([0.3, jaccard(nameTokens(actual.name), name)]);
  const label = union(tokens(expected.label), tokens(expected.placeholder));
  if (label.size) parts.push([0.15, jaccard(union(tokens(actual.label), tokens(actual.placeholder)), label)]);
  if (expected.tag) parts.push([0.1, expected.tag === actual.tag && (expected.type ?? '') === (actual.type ?? '') ? 1 : 0]);
  const near = tokens(expected.near);
  if (near.size) parts.push([0.1, jaccard(tokens(actual.near), near)]);
  const ids = (['testId', 'idAttr', 'nameAttr'] as const).filter((k) => expected[k]);
  if (ids.length) parts.push([0.1, ids.some((k) => expected[k] === actual[k]) ? 1 : 0]);
  const total = parts.reduce((s, [w]) => s + w, 0);
  return total === 0 ? 0 : parts.reduce((s, [w, v]) => s + w * v, 0) / total;
}

const CONTROL_WORDS = new Set([
  'button', 'link', 'field', 'box', 'input', 'textbox', 'searchbox', 'combobox', 'checkbox', 'dropdown',
  'icon', 'element', 'control',
]);

/** A weak fingerprint from a target's description and role, for first-time configure (LLD §7.1). */
export function fromDescription(t: Pick<TargetDef, 'description' | 'role'>): WeakFingerprint {
  const words = clean(t.description).split(' ').filter((w) => !CONTROL_WORDS.has(w.toLowerCase().replace(/[^\p{L}]/gu, '')));
  const name = clean(words.join(' ')) || clean(t.description);
  return t.role ? { role: t.role, name } : { name };
}
