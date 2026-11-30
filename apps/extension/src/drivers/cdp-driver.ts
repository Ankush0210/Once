// The cdp TabDriver (B6, LLD §7.4): like the dom driver, but clicks, typing and key presses are real input
// events through chrome.debugger (Input.dispatchMouseEvent at the element center after scrolling it into view,
// Input.insertText, Input.dispatchKeyEvent), and screenshots use Page.captureScreenshot. Attaches per tab on
// first use and detaches on close and when the run releases the driver.
// Real input lands on whatever is on top, not on the element the run judged, so the driver hit-tests first:
// the click goes ahead only when the element itself is on top at its center (an overlay, modal or sticky bar
// in the way fails the step), and text is inserted only when the target holds the focus and it is not secret.
import type { ActAction, ElementHandle, PressKey } from '@once/runtime';
import { err, ok, onceError, type ImageRef, type Json, type Result } from '@once/spec';
import { send } from '../shared/messages';
import { createDomDriver, type DomDriverOpts, type ExtTabDriver } from './dom-driver';

interface Rect {
  x: number; y: number; width: number; height: number; secret: boolean; disabled: boolean;
  /** The element (or a child) is on top at (x, y). */
  onTarget: boolean;
  /** What is on top instead, when something is. */
  covering?: string;
}

const KEYS: Record<PressKey, { code: number; text?: string }> = {
  Enter: { code: 13, text: '\r' }, Tab: { code: 9 }, Escape: { code: 27 }, ArrowDown: { code: 40 }, ArrowUp: { code: 38 },
};

export function createCdpDriver(o: DomDriverOpts = {}): ExtTabDriver {
  const dom = createDomDriver(o);
  const attached = new Set<number>();

  async function cdp(tabId: number, method: string, params: Json): Promise<Result<unknown>> {
    if (!attached.has(tabId)) {
      const a = await send('sw', { t: 'CDP_ATTACH', tabId });
      if (!a.ok) return a;
      attached.add(tabId);
    }
    return send('sw', { t: 'CDP_CMD', tabId, method, params });
  }

  async function seq(tabId: number, cmds: [string, Json][]): Promise<Result<void>> {
    for (const [m, p] of cmds) {
      const r = await cdp(tabId, m, p);
      if (!r.ok) return r;
    }
    return ok(undefined);
  }

  const mouse = (tabId: number, { x, y }: Rect) => seq(tabId, [
    ['Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }],
    ['Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }],
    ['Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }],
  ]);

  const press = (tabId: number, key: PressKey) => {
    const k = KEYS[key];
    const base = { key, code: key, windowsVirtualKeyCode: k.code, nativeVirtualKeyCode: k.code };
    return seq(tabId, [
      ['Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(k.text ? { text: k.text } : {}) }],
      ['Input.dispatchKeyEvent', { type: 'keyUp', ...base }],
    ]);
  };

  async function rect(tabId: number, h: ElementHandle): Promise<Result<Rect>> {
    const r = await dom.cs<Rect>(tabId, { fn: 'rect', handle: h.id });
    if (!r.ok) return r;
    if (r.value.disabled) return err(onceError('STEP_FAILED', 'the element is disabled'));
    if (r.value.width <= 0 && r.value.height <= 0) return err(onceError('STEP_FAILED', 'the element is not visible'));
    if (!r.value.onTarget) {
      return err(onceError('STEP_FAILED', r.value.covering
        ? `another element (${r.value.covering}) is on top of it, so a click would land there`
        : 'the element is not on screen where it can be clicked'));
    }
    return r;
  }

  /** Before insertText: the focus must be on the target (or inside it) and not on a password or card field. */
  async function focusedOk(tabId: number, h: ElementHandle): Promise<Result<void>> {
    const f = await dom.cs<{ onTarget: boolean; secret: boolean }>(tabId, { fn: 'focused', handle: h.id });
    if (!f.ok) return f;
    if (f.value.secret) return err(onceError('PERMISSION_DENIED', 'Once never types into password or card fields'));
    if (!f.value.onTarget) return err(onceError('STEP_FAILED', 'the field did not keep the focus, so the text would go elsewhere'));
    return ok(undefined);
  }

  async function act(tabId: number, h: ElementHandle, a: ActAction): Promise<Result<void>> {
    switch (a.type) {
      case 'click': {
        const r = await rect(tabId, h);
        return r.ok ? mouse(tabId, r.value) : r;
      }
      case 'type': {
        const r = await rect(tabId, h);
        if (!r.ok) return r;
        // Same rule as the dom driver: never type into password or card fields.
        if (r.value.secret) return err(onceError('PERMISSION_DENIED', 'Once never types into password or card fields'));
        const focus = await mouse(tabId, r.value);
        if (!focus.ok) return focus;
        if (a.clear !== false) {
          const c = await dom.act(tabId, h, { type: 'type', text: '', clear: true });
          if (!c.ok) return c;
        }
        const f = await focusedOk(tabId, h);
        if (!f.ok) return f;
        const t = await cdp(tabId, 'Input.insertText', { text: a.text });
        if (!t.ok) return t;
        return a.submit ? press(tabId, 'Enter') : ok(undefined);
      }
      case 'press':
        return press(tabId, a.key);
      default:
        return dom.act(tabId, h, a);       // select, check and scroll have no input-event form worth faking
    }
  }

  async function detach(tabId: number): Promise<void> {
    if (!attached.delete(tabId)) return;
    await send('sw', { t: 'CDP_DETACH', tabId });
  }

  return {
    ...dom,
    driver: 'cdp',
    act,
    async screenshot(tabId): Promise<ImageRef | null> {
      const r = await cdp(tabId, 'Page.captureScreenshot', { format: 'png' });
      const data = r.ok ? (r.value as { data?: unknown } | null)?.data : undefined;
      return typeof data === 'string' ? { mime: 'image/png', data } : dom.screenshot(tabId);
    },
    async close(tabId) {
      await detach(tabId);
      await dom.close(tabId);
    },
    async release() {
      for (const id of [...attached]) await detach(id);
    },
  };
}
