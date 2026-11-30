// DOM actions for the dom driver (LLD §7.4): focus, set values through the native setter plus
// input/change events (so React and other frameworks see them), click, select, check, press, scroll.
// Typing into password or card fields is refused here too, whatever the recipe says.
import { isVisible } from '@once/runtime/act/fingerprint';
import { err, ok, onceError, type Result } from '@once/spec';
import type { ActAction } from '../shared/messages';
import { secretKind } from './sensitive';

type View = Window & typeof globalThis;
const viewOf = (el: Element) => (el.ownerDocument.defaultView ?? globalThis) as View;
const fail = (message: string) => err(onceError('STEP_FAILED', message));

const isField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
const isSelect = (el: Element): el is HTMLSelectElement => el.tagName === 'SELECT';
const isDisabled = (el: Element) => (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';

/** The prototype's `value` setter, which frameworks that track the instance property can't miss. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  for (let p = Object.getPrototypeOf(el) as object | null; p; p = Object.getPrototypeOf(p) as object | null) {
    const set = Object.getOwnPropertyDescriptor(p, 'value')?.set;
    if (set) { set.call(el, value); return; }
  }
  el.value = value;
}

function fire(el: Element, type: 'input' | 'change', data?: string): void {
  const v = viewOf(el);
  const e = type === 'input' && typeof v.InputEvent === 'function'
    ? new v.InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', ...(data !== undefined ? { data } : {}) })
    : new v.Event(type, { bubbles: true });
  el.dispatchEvent(e);
}

function focus(el: Element): void {
  (el as HTMLElement).scrollIntoView?.({ block: 'center', inline: 'nearest' });
  (el as HTMLElement).focus?.({ preventScroll: true });
}

function click(el: Element): void {
  const v = viewOf(el);
  const opts = { bubbles: true, cancelable: true, composed: true, button: 0 };
  const Pointer = typeof v.PointerEvent === 'function' ? v.PointerEvent : v.MouseEvent;
  el.dispatchEvent(new Pointer('pointerdown', opts));
  el.dispatchEvent(new v.MouseEvent('mousedown', opts));
  focus(el);
  el.dispatchEvent(new Pointer('pointerup', opts));
  el.dispatchEvent(new v.MouseEvent('mouseup', opts));
  (el as HTMLElement).click();
}

const KEY_CODES: Record<string, string> = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', ArrowDown: 'ArrowDown', ArrowUp: 'ArrowUp' };

const FOCUSABLE = 'a[href],button,input:not([type=hidden]),select,textarea,[tabindex],[contenteditable=""],[contenteditable=true]';

/** Synthetic keys don't trigger browser defaults, so the ones recipes rely on are done here. */
function press(el: Element, key: string): void {
  const doc = el.ownerDocument;
  const target = el === doc.body || el === doc.documentElement ? (doc.activeElement ?? el) : el;
  const v = viewOf(target);
  const opts = { key, code: KEY_CODES[key] ?? key, bubbles: true, cancelable: true, composed: true };
  const down = target.dispatchEvent(new v.KeyboardEvent('keydown', opts));
  target.dispatchEvent(new v.KeyboardEvent('keyup', opts));
  if (!down) return;                                   // the page handled it
  if (key === 'Enter') {
    const form = (target as HTMLInputElement).form;
    if (form && target.tagName === 'INPUT') form.requestSubmit();
    else if (target.tagName === 'A' || target.tagName === 'BUTTON') (target as HTMLElement).click();
  } else if (key === 'Tab') {
    const all = [...doc.querySelectorAll(FOCUSABLE)].filter((e) => e.getAttribute('tabindex') !== '-1' && isVisible(e));
    (all[all.indexOf(target) + 1] as HTMLElement | undefined)?.focus();
  }
}

function type(el: Element, text: string, clear: boolean, submit: boolean): Result<void> {
  const secret = secretKind(el);
  if (secret === 'password' || secret === 'card') {
    return err(onceError('PERMISSION_DENIED', `Once never types into ${secret} fields`));
  }
  focus(el);
  if (isField(el)) {
    setNativeValue(el, clear ? text : el.value + text);
    fire(el, 'input', text);
    fire(el, 'change');
  } else if ((el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') !== null) {
    el.textContent = clear ? text : `${el.textContent ?? ''}${text}`;
    fire(el, 'input', text);
  } else {
    return fail(`can't type into a <${el.tagName.toLowerCase()}>`);
  }
  if (submit) press(el, 'Enter');
  return ok(undefined);
}

function select(el: Element, option: string): Result<void> {
  if (!isSelect(el)) return fail(`can't select an option in a <${el.tagName.toLowerCase()}>`);
  if (secretKind(el)) return err(onceError('PERMISSION_DENIED', 'Once never fills in card fields'));
  const want = option.trim().toLowerCase();
  const opts = [...el.options];
  const hit = opts.find((o) => o.value === option) ?? opts.find((o) => o.text.trim().toLowerCase() === want)
    ?? opts.find((o) => o.text.trim().toLowerCase().includes(want));
  if (!hit) return fail(`no option "${option}" (options: ${opts.map((o) => o.text.trim()).join(', ').slice(0, 200)})`);
  focus(el);
  setNativeValue(el, hit.value);
  fire(el, 'input');
  fire(el, 'change');
  return ok(undefined);
}

function check(el: Element, checked: boolean): Result<void> {
  const input = el.tagName === 'INPUT' ? (el as HTMLInputElement) : null;
  const now = input ? input.checked : el.getAttribute('aria-checked') === 'true';
  if (!input && !el.hasAttribute('aria-checked')) return fail(`<${el.tagName.toLowerCase()}> is not a checkbox`);
  if (now !== checked) click(el);                     // a click toggles and fires the events frameworks expect
  const after = input ? input.checked : el.getAttribute('aria-checked') === 'true';
  return after === checked ? ok(undefined) : fail(`the checkbox stayed ${after ? 'checked' : 'unchecked'}`);
}

function scroll(el: Element, to: 'top' | 'bottom' | 'target'): void {
  const doc = el.ownerDocument;
  const v = viewOf(el);
  if (to === 'target') (el as HTMLElement).scrollIntoView?.({ block: 'center' });
  else v.scrollTo?.(0, to === 'top' ? 0 : doc.documentElement.scrollHeight);
}

/** Performs one action on a live element. */
export function act(el: Element, a: ActAction): Result<void> {
  if (a.kind === 'scroll') { scroll(el, a.to); return ok(undefined); }
  if (a.kind === 'press') { press(el, a.key); return ok(undefined); }
  if (!isVisible(el)) return fail('the element is not visible');
  if (isDisabled(el)) return fail('the element is disabled');
  switch (a.kind) {
    case 'click': click(el); return ok(undefined);
    case 'type': return type(el, a.text, a.clear ?? true, a.submit ?? false);
    case 'select': return select(el, a.option);
    case 'check': return check(el, a.checked);
  }
}
