// FakeTabDriver (TESTING §4): a TabDriver over happy-dom documents built from the demo app snapshots
// (v1/v2). Links and forms navigate between snapshot pages, actions fire DOM events, and screenshots
// return a placeholder image. Test-only: the snapshots are read with node:fs.
import { err, ok, onceError, type Fingerprint, type ImageRef, type Json, type Locator, type Result } from '@once/spec';
import { candidateLine, estTokens } from '@once/ai';
import { clean, fingerprintOf, isVisible, roleOf } from '../act/fingerprint';
import { makeLocator, queryLocator } from '../act/make-locator';
import type { ActAction, Candidate, ElementHandle, Outline, TabDriver, WaitCond } from '../context';
import { outlineFromHtml } from '../outline-html';
import { DEMO_ORIGIN, snapshotForUrl, type SnapshotLayout } from './dom-snapshots/index';
import { PLACEHOLDER_PNG } from './fake-host';

/**
 * A page reaction to an action, standing in for the demo apps' scripts (static snapshots have none).
 * Return a URL to navigate there, or nothing to stay.
 */
export type FakeBehavior = (e: { el: Element; doc: Document; url: string; action: ActAction }) => string | void;

/** The demo apps' in-page reactions that recipes check for: "Added to cart" and the Delete account notice. */
export const DEMO_BEHAVIORS: FakeBehavior[] = [
  ({ el, doc, action }) => {
    if (action.type !== 'click') return;
    const name = clean(el.textContent).toLowerCase();
    const status = (sel: string) => el.closest(sel)?.querySelector('[role=status]');
    if (/^add to (cart|basket)$/.test(name)) {
      const box = status('main');
      const product = clean(doc.querySelector('main h1')?.textContent);
      if (box) box.textContent = `Added to ${name.endsWith('cart') ? 'cart' : 'basket'}: ${product}`;
    } else if (name === 'delete account') {
      const box = status('.account');
      if (box) box.textContent = 'Account deletion is turned off in the demo.';
    }
  },
];

export interface FakeTabDriverOptions {
  layout?: SnapshotLayout;
  /** Extra or replacement pages by absolute URL (origin + path, query ignored), e.g. hostile pages. */
  pages?: Record<string, string>;
  behaviors?: FakeBehavior[];
  /** false: screenshot() returns null, as for a tab that isn't visible. */
  visible?: boolean;
  driver?: 'dom' | 'cdp';
}

interface Tab {
  url: string;
  doc: Document;
  handles: Map<string, Element>;
  ids: Map<Element, string>;
  cids: Map<string, Element>;
}

export interface FakeActLog { tabId: number; action: ActAction; name: string; url: string }

const MAX_INTERACTIVE = 150;
const INTERACTIVE = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'option', 'tab', 'menuitem']);
const SECRET_WORDS = /passw(?:or)?d|\bpwd\b|passcode|one.?time.?code|card.?num|cc.?num|credit.?card|\bcvc\b|\bcvv\b|\bcsc\b|security.?code/i;

const notFound = (url: string) =>
  `<!doctype html><html lang="en"><head><title>Not found</title></head><body><main><h1>Not found</h1><p>${url.replace(/[<>&"]/g, '')}</p></main></body></html>`;

const pathKey = (url: string): string => {
  try {
    const u = new URL(url, DEMO_ORIGIN);
    return `${u.origin}${u.pathname.replace(/(.)\/$/, '$1')}`;
  } catch {
    return url;
  }
};

/** Password, card and hidden fields: never typed into, and their values are never read. */
export function isSecretElement(el: Element): boolean {
  if (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return false;
  const type = (el.getAttribute('type') ?? '').toLowerCase();
  if (type === 'password' || type === 'hidden') return true;
  const attrs = ['name', 'id', 'autocomplete', 'aria-label', 'placeholder', 'data-testid'].map((a) => el.getAttribute(a) ?? '').join(' ');
  return /\bcc-/.test(el.getAttribute('autocomplete') ?? '') || /current-password|new-password/.test(attrs) || SECRET_WORDS.test(attrs);
}

const isField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement => el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
const view = (el: Element) => (el.ownerDocument.defaultView ?? globalThis) as Window & typeof globalThis;

function fire(el: Element, type: string): void {
  const v = view(el);
  el.dispatchEvent(new v.Event(type, { bubbles: true, cancelable: true }));
}

function mouse(el: Element, type: string): boolean {
  const v = view(el);
  return el.dispatchEvent(new v.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
}

function key(el: Element, k: string): boolean {
  const v = view(el);
  const down = el.dispatchEvent(new v.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  el.dispatchEvent(new v.KeyboardEvent('keyup', { key: k, bubbles: true, cancelable: true }));
  return down;
}

const fieldText = (el: Element): string => (isField(el) || el.tagName === 'SELECT') ? '' : clean(el.textContent, 2000);

export class FakeTabDriver implements TabDriver {
  readonly driver: 'dom' | 'cdp';
  layout: SnapshotLayout;
  pages: Record<string, string>;
  behaviors: FakeBehavior[];
  visible: boolean;
  /** Every page load: open, navigate, link and form navigations. */
  readonly history: { tabId: number; url: string }[] = [];
  readonly actions: FakeActLog[] = [];
  readonly highlights: { tabId: number; name: string | null; label?: string }[] = [];
  readonly opened: { tabId: number; url: string; background: boolean }[] = [];
  readonly closed: number[] = [];
  readonly tabs = new Map<number, Tab>();
  private nextTab = 1;
  private nextHandle = 1;

  constructor(o: FakeTabDriverOptions = {}) {
    this.layout = o.layout ?? 'v1';
    this.pages = Object.fromEntries(Object.entries(o.pages ?? {}).map(([u, h]) => [pathKey(u), h]));
    this.behaviors = o.behaviors ?? DEMO_BEHAVIORS;
    this.visible = o.visible ?? true;
    this.driver = o.driver ?? 'dom';
  }

  /** The live document of a tab, for assertions. */
  doc(tabId: number): Document {
    return this.tab(tabId).doc;
  }

  private tab(tabId: number): Tab {
    const t = this.tabs.get(tabId);
    if (!t) throw new Error(`no tab ${tabId}`);
    return t;
  }

  private load(tabId: number, url: string): void {
    const abs = new URL(url, DEMO_ORIGIN).href;
    const html = this.pages[pathKey(abs)] ?? snapshotForUrl(abs, this.layout)?.html ?? notFound(abs);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // The driver performs link and form defaults itself, so the test window never navigates.
    doc.addEventListener('click', (e) => e.preventDefault());
    doc.addEventListener('submit', (e) => e.preventDefault());
    this.tabs.set(tabId, { url: abs, doc, handles: new Map(), ids: new Map(), cids: new Map() });
    this.history.push({ tabId, url: abs });
  }

  private handle(t: Tab, el: Element): ElementHandle {
    let id = t.ids.get(el);
    if (!id) {
      id = `h_${this.nextHandle++}`;
      t.ids.set(el, id);
      t.handles.set(id, el);
    }
    return { id, fingerprint: fingerprintOf(el) };
  }

  async open(url: string, opts: { background: boolean; reuseTabId?: number }): Promise<{ tabId: number }> {
    const tabId = opts.reuseTabId !== undefined && this.tabs.has(opts.reuseTabId) ? opts.reuseTabId : this.nextTab++;
    this.opened.push({ tabId, url, background: opts.background });
    this.load(tabId, url);
    return { tabId };
  }

  async navigate(tabId: number, url: string): Promise<void> {
    this.tab(tabId);
    this.load(tabId, new URL(url, this.tab(tabId).url).href);
  }

  async url(tabId: number): Promise<string> {
    return this.tab(tabId).url;
  }

  async outline(tabId: number, kind: 'interactive' | 'fields', opts?: { maxCandidates?: number }): Promise<Outline> {
    const t = this.tab(tabId);
    t.cids = new Map();
    if (kind === 'fields') {
      const o = outlineFromHtml('', 'fields', { url: t.url, maxCandidates: opts?.maxCandidates, parseDoc: () => t.doc });
      for (const c of o.outline.candidates) {
        const el = o.element(c.cid);
        if (el) t.cids.set(c.cid, el);
      }
      return o.outline;
    }
    const max = opts?.maxCandidates ?? MAX_INTERACTIVE;
    const candidates: Candidate[] = [];
    const seen = new Set<string>();
    let truncated = false;
    for (const el of t.doc.body?.querySelectorAll('*') ?? []) {
      const tabindex = el.getAttribute('tabindex');
      const interactive = INTERACTIVE.has(roleOf(el)) || el.hasAttribute('onclick') || (tabindex !== null && Number(tabindex) >= 0);
      if (!interactive || !isVisible(el)) continue;
      const fp = fingerprintOf(el);
      const dedupe = `${fp.role}|${fp.name.toLowerCase()}|${fp.name ? '' : fp.near}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      if (candidates.length >= max) { truncated = true; break; }
      const cid = `c${candidates.length + 1}`;
      candidates.push({
        cid, role: fp.role, name: clean(fp.name, 80), text: fp.text, ...(fp.label ? { label: fp.label } : {}),
        region: fp.region, near: fp.near, kind: 'interactive',
      });
      t.cids.set(cid, el);
    }
    const title = clean(t.doc.title, 200);
    const lines = [t.url, title, ...candidates.map(candidateLine)].join('\n');
    return { url: t.url, title, candidates, truncated, estTokens: estTokens(lines) };
  }

  async query(tabId: number, loc: Locator): Promise<ElementHandle[]> {
    const t = this.tab(tabId);
    return queryLocator(t.doc, loc).map((el) => this.handle(t, el));
  }

  async fingerprintOf(tabId: number, cid: string): Promise<{ handle: ElementHandle; fingerprint: Fingerprint; locator: Locator }> {
    const t = this.tab(tabId);
    const el = t.cids.get(cid);
    if (!el?.isConnected) throw new Error(`unknown candidate ${cid}`);
    const handle = this.handle(t, el);
    return { handle, fingerprint: handle.fingerprint, locator: makeLocator(el) };
  }

  private element(t: Tab, h: ElementHandle): Element | undefined {
    const el = t.handles.get(h.id);
    return el?.isConnected ? el : undefined;
  }

  async act(tabId: number, h: ElementHandle, a: ActAction): Promise<Result<void>> {
    const t = this.tab(tabId);
    const el = this.element(t, h);
    if (!el) return err(onceError('TARGET_NOT_FOUND', 'the element is gone (the page changed)'));
    if (a.type === 'type' && isSecretElement(el)) return err(onceError('PERMISSION_DENIED', 'Once never types into password or card fields'));
    if (a.type !== 'scroll' && a.type !== 'press' && !isVisible(el)) return err(onceError('STEP_FAILED', 'the element is not visible'));
    this.actions.push({ tabId, action: a, name: fingerprintOf(el).name, url: t.url });
    const r = this.perform(t, el, a);
    if (!r.ok) return r;
    let next = r.value;
    for (const b of this.behaviors) next = b({ el, doc: t.doc, url: t.url, action: a }) ?? next;
    if (next) this.load(tabId, new URL(next, t.url).href);
    return ok(undefined);
  }

  /** Performs the action and its browser default; returns a URL when it navigates. */
  private perform(t: Tab, el: Element, a: ActAction): Result<string | undefined> {
    switch (a.type) {
      case 'click': return ok(this.click(t, el));
      case 'type': {
        if (!isField(el)) return err(onceError('STEP_FAILED', `can't type into a <${el.tagName.toLowerCase()}>`));
        (el as HTMLElement).focus?.();
        el.value = a.clear === false ? el.value + a.text : a.text;
        fire(el, 'input');
        fire(el, 'change');
        return ok(a.submit ? this.enter(t, el) : undefined);
      }
      case 'select': {
        if (el.tagName !== 'SELECT') return err(onceError('STEP_FAILED', `can't select an option in a <${el.tagName.toLowerCase()}>`));
        const sel = el as HTMLSelectElement;
        const want = a.option.trim().toLowerCase();
        const hit = [...sel.options].find((o) => o.value === a.option || o.text.trim().toLowerCase() === want);
        if (!hit) return err(onceError('STEP_FAILED', `no option "${a.option}"`));
        sel.value = hit.value;
        fire(el, 'input');
        fire(el, 'change');
        return ok(undefined);
      }
      case 'check': {
        if (el.tagName !== 'INPUT') return err(onceError('STEP_FAILED', `<${el.tagName.toLowerCase()}> is not a checkbox`));
        const input = el as HTMLInputElement;
        if (input.checked !== a.checked) {
          input.checked = a.checked;
          fire(el, 'input');
          fire(el, 'change');
        }
        return ok(undefined);
      }
      case 'press': {
        const target = el === t.doc.body ? (t.doc.activeElement ?? el) : el;
        if (!key(target, a.key) || a.key !== 'Enter') return ok(undefined);
        return ok(target.tagName === 'INPUT' ? this.enter(t, target) : target.matches('a,button') ? this.click(t, target) : undefined);
      }
      case 'scroll': return ok(undefined);
    }
  }

  private click(t: Tab, el: Element): string | undefined {
    (el as HTMLElement).focus?.();
    mouse(el, 'mousedown');
    mouse(el, 'mouseup');
    mouse(el, 'click');
    const link = el.closest('a[href]');
    if (link) return link.getAttribute('href') ?? undefined;
    const button = el.closest('button,input[type=submit],input[type=image]');
    const type = (button?.getAttribute('type') ?? 'submit').toLowerCase();
    const form = button && (type === 'submit' || type === 'image') ? button.closest('form') : null;
    return form ? this.submit(t, form) : undefined;
  }

  private enter(t: Tab, el: Element): string | undefined {
    const form = el.closest('form');
    return form ? this.submit(t, form) : undefined;
  }

  /** A form submit: GET forms carry their named fields in the query; any method loads the action page. */
  private submit(t: Tab, form: Element): string {
    fire(form, 'submit');
    const action = new URL(form.getAttribute('action') ?? t.url, t.url);
    if ((form.getAttribute('method') ?? 'get').toLowerCase() === 'get') {
      const q = new URLSearchParams();
      for (const f of form.querySelectorAll('input[name],select[name],textarea[name]')) {
        if ((f as HTMLInputElement).type === 'checkbox' && !(f as HTMLInputElement).checked) continue;
        q.append(f.getAttribute('name')!, (f as HTMLInputElement).value ?? '');
      }
      action.search = q.toString();
    }
    return action.href;
  }

  async waitFor(tabId: number, cond: WaitCond, _timeoutMs: number): Promise<Result<void>> {
    const t = this.tab(tabId);
    // Snapshot pages change only through actions, so a condition that is false now stays false.
    const met = (() => {
      switch (cond.state) {
        case 'visible': return queryLocator(t.doc, cond.locator).length > 0;
        case 'hidden': return queryLocator(t.doc, cond.locator).length === 0;
        case 'url': return t.url.includes(cond.pattern);
        case 'text': return clean(t.doc.body?.textContent, 100_000).toLowerCase().includes(cond.text.toLowerCase());
        case 'stable': return true;
      }
    })();
    return met ? ok(undefined) : err(onceError('TIMEOUT', `waited for ${cond.state} but it did not happen`));
  }

  async readText(tabId: number, h: ElementHandle | { css: string }, as: 'text' | 'value' | 'list'): Promise<Json> {
    const t = this.tab(tabId);
    const els = 'css' in h ? [...t.doc.querySelectorAll(h.css)].filter(isVisible) : [this.element(t, h)].filter((e): e is Element => !!e);
    const first = els[0];
    if (as === 'list') {
      const items = els.length === 1 && first && first.children.length ? [...first.children] : els;
      return items.map(fieldText).filter(Boolean);
    }
    if (!first) return null;
    if (as === 'value') return isSecretElement(first) ? '' : isField(first) || first.tagName === 'SELECT' ? (first as HTMLInputElement).value : fieldText(first);
    return fieldText(first);
  }

  async closestForm(tabId: number, h: ElementHandle): Promise<ElementHandle | null> {
    const t = this.tab(tabId);
    const form = this.element(t, h)?.closest('form');
    return form ? this.handle(t, form) : null;
  }

  async highlight(tabId: number, h: ElementHandle | null, label?: string): Promise<void> {
    this.tab(tabId);
    this.highlights.push({ tabId, name: h ? h.fingerprint.name : null, ...(label ? { label } : {}) });
  }

  async screenshot(tabId: number): Promise<ImageRef | null> {
    this.tab(tabId);
    return this.visible ? { ...PLACEHOLDER_PNG } : null;
  }

  async html(tabId: number): Promise<string> {
    return this.tab(tabId).doc.documentElement.outerHTML;
  }

  async close(tabId: number): Promise<void> {
    if (this.tabs.delete(tabId)) this.closed.push(tabId);
  }
}
