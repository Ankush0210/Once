// Recorder (LLD §11.8): captures what the creator does, in the capture phase, as RecordedEvents with
// the element's fingerprint and stable locator. Password, card and hidden fields are recorded as
// `masked: true` with no value. Typing is debounced (500 ms) and only the final value is kept.
// Navigation events come from the service worker (tabs.onUpdated), not from here.
import { fingerprintOf } from '@once/runtime/act/fingerprint';
import { makeLocator } from '@once/runtime/act/make-locator';
import type { RecordedEvent } from '@once/spec';
import { fromOverlay, inOverlay, overlay, type Overlay } from './overlay';
import { isSecretField } from './sensitive';

export const DEBOUNCE_MS = 500;
export const BANNER_TEXT = "Recording, don't enter passwords";
const MAX_VALUE = 2000;
const KEYS = new Set(['Enter', 'Tab', 'Escape']);
const CLICKABLE = 'a,button,input,select,textarea,label,summary,[role],[onclick],[tabindex],[contenteditable]';

const BANNER_CSS = `
.bar{position:fixed;top:8px;left:50%;transform:translateX(-50%);display:flex;gap:12px;align-items:center;pointer-events:auto;
  padding:8px 12px;border-radius:999px;background:#b91c1c;color:#fff;font:600 13px/1.3 system-ui,sans-serif;
  box-shadow:0 2px 10px rgba(0,0,0,.3)}
.dot{width:10px;height:10px;border-radius:50%;background:#fff;animation:p 1s infinite alternate}
@keyframes p{to{opacity:.3}}
button{all:unset;cursor:pointer;padding:3px 10px;border-radius:999px;background:#fff;color:#b91c1c;font:inherit}
button:focus-visible{outline:2px solid #fff;outline-offset:2px}`;

type Kind = RecordedEvent['kind'];
type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export interface RecorderOptions {
  emit: (e: RecordedEvent) => void;
  now?: () => number;
  /** Called when the creator presses Stop on the in-page banner. */
  onStop?: () => void;
}

const isField = (el: Element): el is Field => el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
const BUTTON_TYPES = new Set(['button', 'submit', 'reset', 'image']);
const isToggle = (el: Element) => el.tagName === 'INPUT' && ['checkbox', 'radio'].includes((el as HTMLInputElement).type);
const isButtonInput = (el: Element) => el.tagName === 'INPUT' && BUTTON_TYPES.has((el as HTMLInputElement).type);

/** Field changes are recorded from input/change; a click on the field (or its label) adds nothing. */
function clickTarget(start: Element): Element | null {
  const el = start.closest(CLICKABLE) ?? start;
  if (isField(el) && !isButtonInput(el)) return null;
  if (el.tagName === 'LABEL' && (el as HTMLLabelElement).control) return null;
  return el;
}

export class Recorder {
  private banner: Overlay | null = null;
  private pending = new Map<Element, ReturnType<typeof setTimeout>>();
  private readonly now: () => number;

  constructor(private readonly doc: Document, private readonly opts: RecorderOptions) {
    this.now = opts.now ?? Date.now;
  }

  get active(): boolean {
    return this.banner !== null;
  }

  /** Starts recording; idempotent. Also puts the banner back if the page removed it. */
  start(): void {
    if (this.banner?.host.isConnected) return;
    if (!this.banner) for (const t of ['click', 'input', 'change', 'keydown', 'submit'] as const) this.doc.addEventListener(t, this.onEvent, true);
    this.banner = overlay(this.doc, 'recorder', BANNER_CSS);
    const bar = this.doc.createElement('div');
    bar.className = 'bar';
    bar.setAttribute('role', 'status');
    const dot = this.doc.createElement('span');
    dot.className = 'dot';
    const text = this.doc.createElement('span');
    text.textContent = BANNER_TEXT;
    const stop = this.doc.createElement('button');
    stop.type = 'button';
    stop.textContent = 'Stop';
    stop.addEventListener('click', () => { this.stop(); this.opts.onStop?.(); });
    bar.append(dot, text, stop);
    this.banner.root.appendChild(bar);
  }

  stop(): void {
    if (!this.active) return;
    for (const t of ['click', 'input', 'change', 'keydown', 'submit'] as const) this.doc.removeEventListener(t, this.onEvent, true);
    this.flushAll();
    this.banner?.remove();
    this.banner = null;
  }

  private readonly onEvent = (e: Event): void => {
    const target = e.target;
    if (!(target instanceof Element) || fromOverlay(e) || inOverlay(target)) return;
    switch (e.type) {
      case 'click': {
        const el = clickTarget(target);
        if (!el) return;
        this.flushAll();
        this.record('click', el);
        return;
      }
      case 'input':
        if (isField(target) && !isToggle(target)) this.schedule(target);
        return;
      case 'change':
        if (isField(target)) this.flush(target, true);
        return;
      case 'keydown': {
        const key = (e as KeyboardEvent).key;
        if (!KEYS.has(key)) return;
        this.flushAll();
        this.record('press', target, key);
        return;
      }
      case 'submit':
        this.flushAll();
        this.record('submit', target);
    }
  };

  private readonly typed = new WeakMap<Element, string>();

  private schedule(el: Field): void {
    clearTimeout(this.pending.get(el));
    this.pending.set(el, setTimeout(() => this.flush(el), DEBOUNCE_MS));
  }

  /** Records a field's final value. `force` records a change event even without pending input. */
  private flush(el: Element, force = false): void {
    const t = this.pending.get(el);
    if (t === undefined && !force) return;
    clearTimeout(t);
    this.pending.delete(el);
    if (!isField(el)) return;
    if (isToggle(el)) { this.record('check', el, String((el as HTMLInputElement).checked)); return; }
    // A change event right after the debounce recorded this value would record it twice. The last value stays in
    // this page's memory only (never emitted), so masked fields are deduplicated too.
    if (t === undefined && this.typed.get(el) === el.value) return;
    this.typed.set(el, el.value);
    if (el.tagName === 'SELECT') {
      const s = el as HTMLSelectElement;
      this.record('select', el, s.selectedOptions[0]?.text.trim() ?? s.value);
    } else this.record('type', el, el.value);
  }

  private flushAll(): void {
    for (const el of [...this.pending.keys()]) this.flush(el);
  }

  private record(kind: Kind, el: Element, value?: string): void {
    const base = { t: this.now(), kind, url: this.doc.location?.href ?? '', fingerprint: fingerprintOf(el), locator: makeLocator(el) };
    // Masking: a secret field's value never leaves the page, not even its length.
    const masked = kind !== 'press' && isSecretField(el);
    const event: RecordedEvent = masked ? { ...base, masked: true }
      : value === undefined ? base : { ...base, value: value.slice(0, MAX_VALUE) };
    this.opts.emit(event);
  }
}
