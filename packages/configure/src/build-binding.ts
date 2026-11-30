// Builds binding parts from picked elements (LLD §8.1 "build"): rules for fields, locators for targets.
import { makeLocator } from '@once/runtime/act/make-locator';
import type { Binding, BindingDef, Json, Level, Locator, Recipe, Rule } from '@once/spec';

type FieldDef = NonNullable<BindingDef['fields']>[number];

/**
 * Words a 'match' rule looks for when the binding gives none (stock fields; LLD §4.5 'match'). Rules match
 * by substring, so no word may sit inside a common negation: a bare 'available' reads "currently
 * unavailable" as yes. The runtime reads "Not in stock" as no (negatedMatch).
 */
export const DEFAULT_MATCH_WORDS = ['in stock', 'available now'];

export { negatedMatch } from '@once/runtime/rules';
const MAX_CSS = 500;

const LEVEL_RANK: Record<Level, number> = { L0: 0, L1: 1, L2: 2 };
export const maxLevel = (levels: Level[]): Level =>
  levels.reduce<Level>((a, b) => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a), 'L0');

function indexIn(doc: Document, css: string, el: Element): number {
  try {
    return Array.from(doc.querySelectorAll(css)).indexOf(el);
  } catch {
    return -1;
  }
}

/** `tag:nth-of-type(n)` segments from below body down to the element; always exact in a static document. */
function structuralPath(el: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = el; e && e.tagName !== 'BODY' && e.tagName !== 'HTML'; e = e.parentElement) {
    let n = 1;
    for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === e.tagName) n++;
    parts.unshift(`${e.tagName.toLowerCase()}:nth-of-type(${n})`);
  }
  return ['body', ...parts].join(' > ');
}

/**
 * A rule selector for a fetched (unrendered) document: makeLocator's css when it is a real selector,
 * else a structural path; `nth` is the element's index among all matches, the way applyRules reads it.
 * (makeLocator counts uniqueness among visible elements, and nothing in a parsed document is rendered.)
 */
export function ruleSelector(el: Element): { css: string; nth?: number } | null {
  const doc = el.ownerDocument;
  const loc = makeLocator(el);
  for (const css of [loc.css === '*' ? '' : loc.css, structuralPath(el)]) {
    if (!css || css.length > MAX_CSS) continue;
    const i = indexIn(doc, css, el);
    if (i === 0) return { css };
    if (i > 0) return { css, nth: i };
  }
  return null;
}

/** The rule for one field read from `el`. */
export function ruleFor(field: FieldDef, el: Element): Rule | null {
  const from = ruleSelector(el);
  if (!from) return null;
  return { field: field.name, from, parse: field.parse, ...(field.parse === 'match' ? { match: DEFAULT_MATCH_WORDS } : {}) };
}

/** A target locator from the driver. A `many` target drops `nth`, so it matches the whole list. */
export function targetLocator(loc: Locator, many: boolean | undefined): Locator {
  if (!many) return loc;
  const { nth: _nth, ...rest } = loc;
  return rest;
}

export interface BindingParts {
  url: string;
  rules?: Rule[];
  locators?: Binding['locators'];
  level: Level;
  at: number;
  pageHash: string;
  values?: Record<string, Json>;
}

/** A fresh, tested binding with status ok. */
export function newBinding(recipe: Recipe, def: BindingDef, p: BindingParts): Binding {
  return {
    recipeId: recipe.id, recipeVersion: recipe.version, bindingId: def.id, url: p.url,
    ...(p.rules ? { rules: p.rules } : {}),
    ...(p.locators ? { locators: p.locators } : {}),
    createdAt: p.at, createdBy: p.level,
    tested: { at: p.at, pageHash: p.pageHash, ...(p.values ? { values: p.values } : {}) },
    status: 'ok', staleCount: 0,
  };
}

/** `next` with `old` kept one level deep for rollback (LLD §2.4 `previous`). */
export function withPrevious(next: Binding, old: Binding): Binding {
  const { previous: _drop, ...prev } = old;
  const { previous: _none, ...rest } = next;
  return { ...rest, previous: prev };
}
