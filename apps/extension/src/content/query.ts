// Locator lookup (LLD §7.1 L0): visible elements a stored locator points at, as handles with
// fingerprints. Also readText (act.read).
import { clean, fingerprintOf, isVisible } from '@once/runtime/act/fingerprint';
import { queryLocator } from '@once/runtime/act/make-locator';
import type { ElementHandle } from '@once/runtime/context';
import { err, ok, onceError, type Json, type Locator, type Result } from '@once/spec';
import type { Handles } from './handles';
import { inOverlay } from './overlay';
import { secretKind } from './sensitive';

/** More matches than this are cut; `many` targets on demo pages stay far below it. */
export const MAX_HANDLES = 200;

export const toHandle = (el: Element, handles: Handles): ElementHandle => ({ id: handles.id(el), fingerprint: fingerprintOf(el) });

export function query(doc: Document, loc: Locator, handles: Handles): ElementHandle[] {
  return queryLocator(doc, loc).filter((el) => !inOverlay(el)).slice(0, MAX_HANDLES).map((el) => toHandle(el, handles));
}

const MAX_TEXT = 20_000;
const MAX_ITEMS = 500;
const textOfEl = (el: Element) => clean((el as HTMLElement).innerText ?? el.textContent, MAX_TEXT);

/**
 * act.read: an element's text, its form value, or a list (each css match, or a handle's children).
 * Values of password, card and hidden fields are never read.
 */
export function readText(doc: Document, target: string | { css: string }, as: 'text' | 'value' | 'list', handles: Handles): Result<Json> {
  let els: Element[];
  if (typeof target === 'string') {
    const el = handles.get(target);
    if (!el) return err(onceError('TARGET_NOT_FOUND', `element ${target} is gone (the page changed)`));
    els = [el];
  } else {
    try {
      els = [...doc.querySelectorAll(target.css)].filter((el) => !inOverlay(el) && isVisible(el));
    } catch {
      return err(onceError('STEP_FAILED', `invalid selector ${target.css}`));
    }
    if (els.length === 0 && as !== 'list') return err(onceError('TARGET_NOT_FOUND', `nothing matches ${target.css}`));
  }
  if (as === 'list') {
    const items = typeof target === 'string' ? [...els[0]!.children].filter(isVisible) : els;
    return ok(items.map(textOfEl).filter(Boolean).slice(0, MAX_ITEMS));
  }
  const el = els[0]!;
  if (as === 'text') return ok(textOfEl(el));
  const secret = secretKind(el);
  if (secret) return err(onceError('PERMISSION_DENIED', `Once never reads ${secret} fields`));
  if (el.tagName === 'SELECT') return ok((el as HTMLSelectElement).selectedOptions[0]?.text.trim() ?? '');
  if (el.tagName === 'INPUT' && ['checkbox', 'radio'].includes((el as HTMLInputElement).type)) return ok((el as HTMLInputElement).checked);
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return ok((el as HTMLInputElement).value.slice(0, MAX_TEXT));
  return ok(textOfEl(el));
}
