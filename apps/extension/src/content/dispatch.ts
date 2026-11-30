// One content call → one Result (LLD §11.3). Pure over a Document, so tests drive it in happy-dom
// and index.ts only wires it to chrome.runtime. Content scripts never touch network, storage or AI.
import { err, ok, onceError, type RecordedEvent, type Result } from '@once/spec';
import type { ContentCall } from '../shared/messages';
import { act } from './act';
import { fingerprintOfCid } from './fingerprint';
import { Handles } from './handles';
import { highlight } from './highlight';
import { buildOutline } from './outline';
import { query, readText, toHandle } from './query';
import { Recorder } from './recorder';
import { isSecretField } from './sensitive';
import { waitFor } from './wait';

export interface ContentOptions {
  /** Where recorded events go (index.ts sends them to the side panel as REC_EVENT). */
  emitRecorded?: (e: RecordedEvent) => void;
  /** The banner's Stop was pressed (the recorder already stopped in the page). */
  onRecorderStop?: () => void;
  now?: () => number;
}

export interface Content {
  handle(call: ContentCall): Promise<Result<unknown>>;
  handles: Handles;
  recorder: Recorder;
}

/** The topmost element at a viewport point, looking into open shadow roots. */
function hitAt(doc: Document, x: number, y: number): Element | null {
  let hit = doc.elementFromPoint?.(x, y) ?? null;
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint?.(x, y) ?? null;
    if (!inner || inner === hit) break;
    hit = inner;
  }
  return hit;
}

/** The focused element, looking into open shadow roots. */
function activeIn(doc: Document): Element | null {
  let a = doc.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
}

/** `node` is `el` or inside it (across shadow roots). */
function within(el: Element, node: Element): boolean {
  for (let n: Node | null = node; n; n = n.parentNode ?? (n as Partial<ShadowRoot>).host ?? null) {
    if (n === el) return true;
  }
  return false;
}

/** A short, value-free name for the element that is in the way (for the step's error). */
function describe(el: Element): string {
  const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return `<${el.tagName.toLowerCase()}>${name ? ` "${name}"` : ''}`;
}

export function createContent(doc: Document, opts: ContentOptions = {}): Content {
  const handles = new Handles(doc);
  const recorder = new Recorder(doc, { emit: (e) => opts.emitRecorded?.(e), onStop: () => opts.onRecorderStop?.(), ...(opts.now ? { now: opts.now } : {}) });
  const gone = (id: string) => err(onceError('TARGET_NOT_FOUND', `element ${id} is gone (the page changed)`));

  async function handle(call: ContentCall): Promise<Result<unknown>> {
    switch (call.fn) {
      case 'outline': return ok(buildOutline(doc, call.kind, handles, call.max));
      case 'query': return ok(query(doc, call.locator, handles));
      case 'fingerprintOf': return fingerprintOfCid(call.cid, handles);
      case 'act': {
        const el = handles.get(call.handle);
        return el ? act(el, call.action) : gone(call.handle);
      }
      case 'waitFor': return waitFor(doc, call.cond, call.timeoutMs, handles);
      case 'readText': return readText(doc, call.target, call.as, handles);
      case 'highlight': {
        if (call.handle === null) { highlight(doc, null); return ok(undefined); }
        const el = handles.get(call.handle);
        if (!el) return gone(call.handle);
        highlight(doc, el, call.label);
        return ok(undefined);
      }
      case 'html': return ok(doc.documentElement.outerHTML);
      case 'record':
        if (call.on) recorder.start(); else recorder.stop();
        return ok(undefined);
      case 'rect': {
        const el = handles.get(call.handle);
        if (!el) return gone(call.handle);
        el.scrollIntoView?.({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const disabled = (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';
        // Hit test: a real click at (x, y) goes to whatever is on top there, which must be the element itself.
        const hit = hitAt(doc, x, y);
        const onTarget = !!hit && within(el, hit);
        return ok({
          x, y, width: r.width, height: r.height, secret: isSecretField(el), disabled, onTarget,
          ...(hit && !onTarget ? { covering: describe(hit) } : {}),
        });
      }
      case 'closestForm': {
        const el = handles.get(call.handle);
        if (!el) return gone(call.handle);
        const form = el.closest('form');
        return ok(form ? toHandle(form, handles) : null);
      }
      case 'focused': {
        const el = handles.get(call.handle);
        if (!el) return gone(call.handle);
        const a = activeIn(doc);
        const onTarget = !!a && (within(el, a) || ((a as HTMLElement).isContentEditable && a.contains(el)));
        return ok({ onTarget, secret: !!a && isSecretField(a) });
      }
    }
  }

  return { handle, handles, recorder };
}
