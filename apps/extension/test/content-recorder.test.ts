// Recorder (B4, LLD §11.8) and its wiring: the injected entry (index.ts) and the service worker's
// REC_START / REC_STOP / navigation handling. E2E-05 at unit level: on the Demo Portal sign-in page
// the password is never recorded, only `masked: true`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordedEventSchema, ok, type RecordedEvent } from '@once/spec';
import { DOM_SNAPSHOTS } from '@once/runtime/testing/dom-snapshots/index';
import { createContent, type Content } from '../src/content/dispatch';
import { OVERLAY_TAG } from '../src/content/overlay';
import { BANNER_TEXT, DEBOUNCE_MS, Recorder } from '../src/content/recorder';
import { on, send } from '../src/shared/messages';
import { session } from '../src/shared/storage';
import { initRecorder, recorderHandlers } from '../src/sw/recorder';
import { startRouter } from '../src/sw/router';
import { chromeMock } from './chrome-mock';

const setUrl = (url: string) => (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(url);
const html = (h: string) => { document.body.innerHTML = h; };
function load(name: string) {
  const s = DOM_SNAPSHOTS[name]!;
  setUrl(s.url);
  html(/<body>([\s\S]*)<\/body>/.exec(s.html)![1]!);
}
const $ = <E extends Element = HTMLElement>(css: string) => document.querySelector<E>(css)!;

/** What a person typing does: value changes, one input event per keystroke. */
function typeLikeAPerson(el: HTMLInputElement, text: string) {
  el.focus();
  for (const ch of text) {
    el.value += ch;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch }));
  }
}
const change = (el: Element) => el.dispatchEvent(new Event('change', { bubbles: true }));
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));

let events: RecordedEvent[];
let rec: Recorder;
let t = 1000;

beforeEach(() => {
  html('');
  events = [];
  t = 1000;
  rec = new Recorder(document, { emit: (e) => events.push(e), now: () => ++t });
});
afterEach(() => {
  rec.stop();
  vi.useRealTimers();
  document.querySelectorAll(OVERLAY_TAG).forEach((e) => e.remove());
});

describe('E2E-05 (unit): recorder on the Demo Portal sign-in page', () => {
  it('records email, sign-in click and submit, and masks the password', () => {
    vi.useFakeTimers();
    load('portal-signin-v1');
    $('form').addEventListener('submit', (e) => e.preventDefault());
    rec.start();
    typeLikeAPerson($('#signin-email'), 'demo@example.com');
    vi.advanceTimersByTime(DEBOUNCE_MS + 10);
    typeLikeAPerson($('#signin-password'), 'hunter2-SECRET');
    change($('#signin-password'));
    $<HTMLButtonElement>('#signin-submit').click();

    expect(events.map((e) => e.kind)).toEqual(['type', 'type', 'click', 'submit']);
    const [email, password, click, submit] = events;
    expect(email).toMatchObject({ kind: 'type', value: 'demo@example.com', url: 'http://localhost:5174/demo/portal/signin' });
    expect(email!.locator).toMatchObject({ css: '[data-testid="signin-email"]' });
    expect(password).toMatchObject({ kind: 'type', masked: true });
    expect(password).not.toHaveProperty('value');
    expect(password!.fingerprint).toMatchObject({ role: 'textbox', name: 'Password', type: 'password' });
    expect(click!.fingerprint).toMatchObject({ role: 'button', name: 'Sign in' });
    expect(submit!.locator!.css).toBe('[data-testid="signin-form"]');
    for (const e of events) expect(RecordedEventSchema.safeParse(e).success).toBe(true);
    expect(JSON.stringify(events)).not.toContain('hunter2');
    expect(JSON.stringify(events)).not.toContain('SECRET');
  });

  it('masks the v2 layout password too, and card and hidden fields', () => {
    vi.useFakeTimers();
    load('portal-signin-v2');
    html(`${document.body.innerHTML}<input id="cc" autocomplete="cc-number"><input id="cvc" name="cvc"><input id="h" type="hidden">`);
    rec.start();
    const pw = document.querySelector<HTMLInputElement>('input[type=password]')!;
    typeLikeAPerson(pw, 'pa55word');
    typeLikeAPerson($('#cc'), '4242424242424242');
    typeLikeAPerson($('#cvc'), '123');
    $<HTMLInputElement>('#h').value = 'tok';
    change($('#h'));
    vi.advanceTimersByTime(DEBOUNCE_MS + 10);
    expect(events).toHaveLength(4);
    expect(events.every((e) => e.masked === true && e.value === undefined)).toBe(true);
    const json = JSON.stringify(events);
    for (const s of ['pa55word', '4242424242424242', '"123"', 'tok"']) expect(json).not.toContain(s);
  });
});

describe('recorder events', () => {
  it('debounces typing to one event with the final value', () => {
    vi.useFakeTimers();
    html('<input id="q" name="q">');
    rec.start();
    typeLikeAPerson($('#q'), 'ket');
    vi.advanceTimersByTime(200);
    typeLikeAPerson($('#q'), 'tle');
    expect(events).toEqual([]);
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'type', value: 'kettle' });
  });

  it('a change event after the debounce already recorded the value adds nothing (E2E-05 found duplicates)', () => {
    vi.useFakeTimers();
    html('<input id="q" name="q"><input id="p" type="password">');
    rec.start();
    typeLikeAPerson($('#q'), 'kettle');
    typeLikeAPerson($<HTMLInputElement>('#p'), 'hunter22');
    vi.advanceTimersByTime(DEBOUNCE_MS + 10);
    change($('#q'));
    change($('#p'));
    expect(events.map((e) => [e.kind, e.value, e.masked])).toEqual([['type', 'kettle', undefined], ['type', undefined, true]]);
    typeLikeAPerson($('#q'), 's');                       // a real edit after that is still recorded
    change($('#q'));
    expect(events.at(-1)).toMatchObject({ kind: 'type', value: 'kettles' });
  });

  it('flushes pending typing before a click, key or submit so the order is right', () => {
    vi.useFakeTimers();
    html('<form id="f"><input id="q"><button id="go" type="button">Go</button></form>');
    rec.start();
    typeLikeAPerson($('#q'), 'mug');
    key($('#q'), 'Enter');
    typeLikeAPerson($('#q'), ' x');
    $('#go').click();
    expect(events.map((e) => `${e.kind}:${e.value ?? ''}`)).toEqual(['type:mug', 'press:Enter', 'type:mug x', 'click:']);
  });

  it('records Enter, Tab and Escape only', () => {
    html('<input id="q">');
    rec.start();
    for (const k of ['a', 'Enter', 'Tab', 'Escape', 'ArrowDown']) key($('#q'), k);
    expect(events.map((e) => e.value)).toEqual(['Enter', 'Tab', 'Escape']);
  });

  it('records checkboxes and selects from change, not from the click on them', () => {
    html(`<label><input id="c" type="checkbox"> Gift wrap</label>
      <select id="s"><option>Small</option><option>Large</option></select><a id="l" href="#x"><span>Details</span></a>`);
    rec.start();
    $<HTMLInputElement>('#c').click();
    $<HTMLSelectElement>('#s').selectedIndex = 1;
    change($('#s'));
    $('#l span').click();
    expect(events.map((e) => `${e.kind}:${e.value ?? ''}`)).toEqual(['check:true', 'select:Large', 'click:']);
    expect(events[2]!.fingerprint).toMatchObject({ role: 'link', name: 'Details' });
  });

  it('masks card selects (expiry month and year)', () => {
    html(`<select id="m" autocomplete="cc-exp-month"><option>01</option><option>12</option></select>
      <select id="y" name="cc-exp-year"><option>2030</option><option>2031</option></select>`);
    rec.start();
    for (const id of ['#m', '#y']) { $<HTMLSelectElement>(id).selectedIndex = 1; change($(id)); }
    expect(events.map((e) => e.kind)).toEqual(['select', 'select']);
    for (const e of events) { expect(e.masked).toBe(true); expect(e.value).toBeUndefined(); }
    expect(JSON.stringify(events)).not.toMatch(/2031|"12"/);
  });

  it('caps long values at 2000 characters', () => {
    html('<textarea id="t"></textarea>');
    rec.start();
    const ta = $<HTMLTextAreaElement>('#t');
    ta.value = 'x'.repeat(5000);
    change(ta);
    expect(events[0]!.value).toHaveLength(2000);
  });

  it('stop flushes pending typing, removes listeners and the banner', () => {
    vi.useFakeTimers();
    html('<input id="q"><button id="b">B</button>');
    rec.start();
    typeLikeAPerson($('#q'), 'tea');
    rec.stop();
    expect(events).toHaveLength(1);
    $('#b').click();
    expect(events).toHaveLength(1);
    expect(document.querySelector(OVERLAY_TAG)).toBeNull();
  });
});

describe('recorder banner', () => {
  it("shows \"Recording, don't enter passwords\" with a Stop button; its clicks aren't recorded", () => {
    const onStop = vi.fn();
    rec = new Recorder(document, { emit: (e) => events.push(e), onStop });
    html('<button id="b">B</button>');
    rec.start();
    rec.start();                                        // idempotent: one banner
    const hosts = document.querySelectorAll(OVERLAY_TAG);
    expect(hosts).toHaveLength(1);
    const root = hosts[0]!.shadowRoot!;
    expect(root.textContent).toContain(BANNER_TEXT);
    const stop = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Stop')!;
    stop.click();
    expect(events).toEqual([]);
    expect(onStop).toHaveBeenCalledOnce();
    expect(rec.active).toBe(false);
    expect(document.querySelector(OVERLAY_TAG)).toBeNull();
  });
});

// ---- Wiring: injected entry + service worker -------------------------------------------------

type Listener = (msg: unknown, sender: chrome.runtime.MessageSender, respond: (r: unknown) => void) => unknown;

/** Loads a fresh copy of index.ts and returns the listener it registered (the content script). */
async function loadEntry(): Promise<Listener> {
  const m = chromeMock();
  const before = m.runtime.onMessage.listeners.length;
  vi.resetModules();
  delete (globalThis as { __onceContent?: boolean }).__onceContent;
  await import('../src/content/index');
  return m.runtime.onMessage.listeners.splice(before, 1)[0] as Listener;
}

describe('content entry and service-worker recorder control', () => {
  let tabId: number;
  let got: RecordedEvent[];
  beforeEach(async () => {
    const m = chromeMock();
    tabId = (await m.tabs.create({ url: 'http://localhost:5174/demo/portal/signin' })).id;
    const entry = await loadEntry();
    // chrome.scripting.executeScript({ files: ['content.js'] }) runs the entry in the tab.
    m.injectContent = (id) => void m.content.set(id, entry);
    load('portal-signin-v1');
    got = [];
    on('panel', { REC_EVENT: (msg) => { got.push(msg.event); return ok(undefined); } });
    startRouter(recorderHandlers);
    initRecorder();
  });
  afterEach(async () => {
    await send('sw', { t: 'REC_STOP', tabId });
  });

  it('a second injection does not register twice', async () => {
    const n = chromeMock().runtime.onMessage.listeners.length;
    vi.resetModules();                                       // a fresh module, but the page-global flag is set
    await import('../src/content/index');
    expect(chromeMock().runtime.onMessage.listeners.length).toBe(n);
  });

  it('REC_START injects on demand, recorded events reach the side panel, REC_STOP stops', async () => {
    const r = await send('sw', { t: 'REC_START', tabId });
    expect(r.ok).toBe(true);
    expect(chromeMock().scripting.executeScript).toHaveBeenCalledOnce();
    expect(await session.get('recTabs')).toEqual([tabId]);
    $('#signin-submit').click();
    await vi.waitFor(() => expect(got.map((e) => e.kind)).toContain('click'));
    expect(document.querySelector(OVERLAY_TAG)).not.toBeNull();

    expect((await send('sw', { t: 'REC_STOP', tabId })).ok).toBe(true);
    expect(await session.get('recTabs')).toEqual([]);
    expect(document.querySelector(OVERLAY_TAG)).toBeNull();
  });

  it('password typed during a live recording reaches the panel masked (E2E-05 path)', async () => {
    await send('sw', { t: 'REC_START', tabId });
    const pw = $<HTMLInputElement>('#signin-password');
    pw.value = 'hunter2-SECRET';
    change(pw);
    await vi.waitFor(() => expect(got).toHaveLength(1));
    expect(got[0]).toMatchObject({ kind: 'type', masked: true });
    expect(JSON.stringify(got)).not.toContain('hunter2');
  });

  it('navigation while recording sends a navigate event and re-arms the recorder on the new page', async () => {
    const m = chromeMock();
    await send('sw', { t: 'REC_START', tabId });
    // A full navigation: the old content script is gone; the new page gets a fresh one.
    m.content.get(tabId)!({ call: { fn: 'record', on: false } }, { id: m.runtime.id, url: m.runtime.getURL('sw.js') }, () => undefined);
    m.content.delete(tabId);
    const fresh = await loadEntry();
    m.injectContent = (id) => void m.content.set(id, fresh);
    load('portal-tickets-v1');
    expect(document.querySelector(OVERLAY_TAG)).toBeNull();
    m.tabs.onUpdated.fire(tabId, { url: 'http://localhost:5174/demo/portal/tickets' }, {});
    m.tabs.onUpdated.fire(tabId, { status: 'complete' }, {});
    await vi.waitFor(() => expect(got.map((e) => e.kind)).toContain('navigate'));
    expect(got.find((e) => e.kind === 'navigate')).toMatchObject({ url: 'http://localhost:5174/demo/portal/tickets' });
    await vi.waitFor(() => expect(m.scripting.executeScript).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(document.querySelector(OVERLAY_TAG)).not.toBeNull());
  });

  it('ignores navigation in tabs that are not recording, and forgets closed tabs', async () => {
    const m = chromeMock();
    m.tabs.onUpdated.fire(tabId, { url: 'http://localhost:5174/x' }, {});
    await new Promise((r) => setTimeout(r, 20));
    expect(got).toEqual([]);
    await send('sw', { t: 'REC_START', tabId });
    await m.tabs.remove(tabId);
    await vi.waitFor(async () => expect(await session.get('recTabs')).toEqual([]));
  });

  it('REC_START on a tab where scripts cannot run fails and is not remembered', async () => {
    chromeMock().scripting.executeScript.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'));
    const r = await send('sw', { t: 'REC_START', tabId });
    expect(r).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await session.get('recTabs')).toEqual([]);
  });
});

describe('createContent emits recorded events', () => {
  it('passes events to emitRecorded', async () => {
    const seen: RecordedEvent[] = [];
    const c: Content = createContent(document, { emitRecorded: (e) => seen.push(e), now: () => 7 });
    html('<button>Go</button>');
    await c.handle({ fn: 'record', on: true });
    $('button').click();
    await c.handle({ fn: 'record', on: false });
    expect(seen).toEqual([expect.objectContaining({ t: 7, kind: 'click' })]);
  });
});
