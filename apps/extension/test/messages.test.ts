import { describe, expect, it, vi } from 'vitest';
import { ok } from '@once/spec';
import {
  ContentCallSchema, MSG_TYPES, MsgSchema, awaitReply, emit, newReqId, on, onContentCall, request, send,
  type ContentCall, type Msg,
} from '../src/shared/messages';
import { chromeMock } from './chrome-mock';

const ledgerEntry = {
  runId: 'r1', recipeId: 'shop-reorder', recipeVersion: '1.0.0', stepId: 'addToCart', at: 1, kind: 'act.click',
  level: 'L0', attempt: 1, reason: 'binding rule passed', ms: 12, risk: 'interact', leftDevice: false,
};
const runResult = {
  runId: 'r1', status: 'ok', outputs: { a: 1 }, calls: { L1: 0, L2: 0 }, levels: { a: 'code' }, staleBindings: [], ms: 40,
};

const VALID: Record<Msg['t'], Msg> = {
  PING: { t: 'PING', relay: 'offscreen' },
  RUN: { t: 'RUN', recipeId: 'price-stock-alert', mode: 'background', dryRun: false, inputs: { url: 'https://x.test' }, triggerUrl: 'https://x.test/a', tabId: 4 },
  RUN_RESULT: { t: 'RUN_RESULT', result: runResult as never },
  LEDGER_APPENDED: { t: 'LEDGER_APPENDED', entries: [ledgerEntry as never] },
  RESUME: { t: 'RESUME', runId: 'r1', decision: 'approve' },
  CONFIRM_REQ: { t: 'CONFIRM_REQ', reqId: 'q1', stepId: 'placeOrder', summary: 'Place order', preview: 'Total 24.99', screenshotId: 's1' },
  CONFIRM_RES: { t: 'CONFIRM_RES', reqId: 'q1', ok: true },
  CONSENT_REQ: { t: 'CONSENT_REQ', reqId: 'q2', recipeId: 'polite-reply', purpose: 'run', preview: 'Hello', reason: 'device unavailable' },
  CONSENT_RES: { t: 'CONSENT_RES', reqId: 'q2', ok: true, remember: 'always' },
  TAB_OPEN: { t: 'TAB_OPEN', url: 'https://shop.test/p/1', background: true, runId: 'r1' },
  TAB_OPENED: { t: 'TAB_OPENED', tabId: 3 },
  TAB_CLOSE: { t: 'TAB_CLOSE', tabId: 3 },
  TAB_URL: { t: 'TAB_URL', tabId: 3 },
  CDP_ATTACH: { t: 'CDP_ATTACH', tabId: 3 },
  CDP_CMD: { t: 'CDP_CMD', tabId: 3, method: 'Input.insertText', params: { text: 'hi' } },
  CS: { t: 'CS', tabId: 3, call: { fn: 'html' } },
  REC_START: { t: 'REC_START', tabId: 3 },
  REC_STOP: { t: 'REC_STOP', tabId: 3 },
  REC_EVENT: { t: 'REC_EVENT', event: { t: 1, kind: 'type', url: 'https://portal.test', masked: true } },
  REC_STOPPED: { t: 'REC_STOPPED' },
  NOTIFY: { t: 'NOTIFY', title: 'Price dropped', body: 'Kettle is 19.99', url: 'https://shop.test/p/1' },
  SCHEDULES_CHANGED: { t: 'SCHEDULES_CHANGED' },
  TAB_NAVIGATE: { t: 'TAB_NAVIGATE', tabId: 3, url: 'https://shop.test/cart' },
  TAB_READY: { t: 'TAB_READY', tabId: 3, timeoutMs: 5000 },
  TAB_SHOT: { t: 'TAB_SHOT', tabId: 3 },
  CDP_DETACH: { t: 'CDP_DETACH', tabId: 3 },
  STORAGE: { t: 'STORAGE', area: 'local', op: 'get', keys: ['ledger'] },
  PERM_HAS: { t: 'PERM_HAS', permissions: ['debugger'] },
  HY_RUN: { t: 'HY_RUN', id: 'inst-1a2b3c4d' },
  HY_SCHEDULE: { t: 'HY_SCHEDULE', wanted: [{ id: 'inst-1a2b3c4d', everyMs: 120_000, paused: false }] },
  HY_RAN: { t: 'HY_RAN', id: 'inst-1a2b3c4d', at: 5 },
  HY_LOCK: { t: 'HY_LOCK', id: 'inst-1a2b3c4d', owner: 'panel', on: true },
  HY_PUT: { t: 'HY_PUT', key: 'once.installs.v1', delta: { put: [{ id: 'inst-1a2b3c4d', patch: { paused: true } }], del: ['inst-9'] } },
  HY_SITE: { t: 'HY_SITE', req: { t: 'READ_PAGE', url: 'https://shop.test/p/1', render: true } },
};

const INVALID: [string, unknown][] = [
  ['unknown type', { t: 'NOPE' }],
  ['missing t', { recipeId: 'x' }],
  ['extra field', { t: 'TAB_CLOSE', tabId: 1, extra: true }],
  ['bad recipe id', { t: 'RUN', recipeId: 'Bad Id', mode: 'foreground' }],
  ['bad mode', { t: 'RUN', recipeId: 'abc', mode: 'turbo' }],
  ['non-json input', { t: 'RUN', recipeId: 'abc', mode: 'test', inputs: { f: Number.NaN } }],
  ['negative tab id', { t: 'TAB_CLOSE', tabId: -1 }],
  ['fractional tab id', { t: 'TAB_URL', tabId: 1.5 }],
  ['javascript url in TAB_OPEN', { t: 'TAB_OPEN', url: 'javascript:alert(1)', background: false }],
  ['file url in NOTIFY', { t: 'NOTIFY', title: 'a', body: 'b', url: 'file:///etc/passwd' }],
  ['not a url', { t: 'TAB_OPEN', url: 'shop', background: false }],
  ['bad decision', { t: 'RESUME', runId: 'r1', decision: 'maybe' }],
  ['bad consent purpose', { t: 'CONSENT_REQ', reqId: 'q', recipeId: 'abc', purpose: 'ads', preview: '', reason: '' }],
  ['bad remember', { t: 'CONSENT_RES', reqId: 'q', ok: true, remember: 'sometimes' }],
  ['confirm without ok', { t: 'CONFIRM_RES', reqId: 'q' }],
  ['unused debug message', { t: 'DEBUG', runId: 'r', cmd: 'step' }],
  ['javascript trigger url', { t: 'RUN', recipeId: 'abc', mode: 'background', triggerUrl: 'javascript:alert(1)' }],
  ['bad run status', { t: 'RUN_RESULT', result: { ...runResult, status: 'great' } }],
  ['bad ledger level', { t: 'LEDGER_APPENDED', entries: [{ ...ledgerEntry, level: 'L9' }] }],
  ['masked event with value', { t: 'REC_EVENT', event: { t: 1, kind: 'type', url: 'u', masked: true, value: 'secret' } }],
  ['bad content call', { t: 'CS', tabId: 1, call: { fn: 'eval', code: '1' } }],
  ['install id that could name another alarm', { t: 'HY_RUN', id: 'inst-1:recipe' }],
  ['schedule under a minute', { t: 'HY_SCHEDULE', wanted: [{ id: 'inst-1', everyMs: 1000, paused: false }] }],
  ['put to another storage key', { t: 'HY_PUT', key: 'installed', delta: { put: [], del: [] } }],
  ['delta with extra field', { t: 'HY_PUT', key: 'once.ledger.v1', delta: { put: [], del: [], all: true } }],
  ['lock owner that is not a runner', { t: 'HY_LOCK', id: 'inst-1', owner: 'sw', on: true }],
  ['site request the panel never sends', { t: 'HY_SITE', req: { t: 'ASK_SITE', url: 'https://shop.test' } }],
  ['huge notify title', { t: 'NOTIFY', title: 'x'.repeat(500), body: '' }],
  ['string', 'RUN'],
  ['null', null],
];

const CALLS: ContentCall[] = [
  { fn: 'outline', kind: 'interactive', max: 150 },
  { fn: 'outline', kind: 'fields' },
  { fn: 'query', locator: { css: 'button.add', role: 'button', name: 'Add to cart', nth: 0 } },
  { fn: 'fingerprintOf', cid: 'c12' },
  { fn: 'act', handle: 'h_3', action: { kind: 'click' } },
  { fn: 'act', handle: 'h_3', action: { kind: 'type', text: 'kettle', clear: true, submit: true } },
  { fn: 'act', handle: 'h_3', action: { kind: 'select', option: 'Large' } },
  { fn: 'act', handle: 'h_3', action: { kind: 'check', checked: true } },
  { fn: 'act', handle: 'h_3', action: { kind: 'press', key: 'Enter' } },
  { fn: 'act', handle: 'h_3', action: { kind: 'scroll', to: 'bottom' } },
  { fn: 'waitFor', cond: { state: 'visible', handle: 'h_1' }, timeoutMs: 5000 },
  { fn: 'waitFor', cond: { state: 'url', value: '/cart' }, timeoutMs: 5000 },
  { fn: 'waitFor', cond: { state: 'stable' }, timeoutMs: 2000 },
  { fn: 'readText', target: 'h_2', as: 'text' },
  { fn: 'readText', target: { css: '.price' }, as: 'list' },
  { fn: 'highlight', handle: 'h_2', label: 'Add to cart' },
  { fn: 'highlight', handle: null },
  { fn: 'html' },
  { fn: 'rect', handle: 'h_3' },
  { fn: 'focused', handle: 'h_3' },
];

const BAD_CALLS: unknown[] = [
  { fn: 'outline', kind: 'everything' },
  { fn: 'query', locator: { css: '' } },
  { fn: 'act', handle: 'not-a-handle', action: { kind: 'click' } },
  { fn: 'act', handle: 'h_1', action: { kind: 'press', key: 'F5' } },
  { fn: 'act', handle: 'h_1', action: { kind: 'submitForm' } },
  { fn: 'waitFor', cond: { state: 'visible' }, timeoutMs: 10 ** 9 },
  { fn: 'readText', target: 'h_1', as: 'html' },
  { fn: 'html', extra: 1 },
];

describe('message schemas', () => {
  it('has a valid fixture for every message type', () => {
    expect(Object.keys(VALID).sort()).toEqual([...MSG_TYPES].sort());
  });

  it.each(Object.entries(VALID))('%s validates', (_t, m) => {
    expect(MsgSchema.safeParse(m).success).toBe(true);
  });

  it.each(INVALID)('rejects %s', (_name, m) => {
    expect(MsgSchema.safeParse(m).success).toBe(false);
  });

  it.each(CALLS.map((c) => [c.fn, c] as const))('content call %s validates', (_fn, c) => {
    expect(ContentCallSchema.safeParse(c).success).toBe(true);
  });

  it.each(BAD_CALLS.map((c) => [JSON.stringify(c), c] as const))('rejects content call %s', (_s, c) => {
    expect(ContentCallSchema.safeParse(c).success).toBe(false);
  });
});

describe('send / on', () => {
  it('round-trips a message to the addressed context only', async () => {
    const swPing = vi.fn(() => ok({ from: 'sw' as const, at: 1 }));
    const panelPing = vi.fn(() => ok({ from: 'panel' as const, at: 2 }));
    on('sw', { PING: swPing });
    on('panel', { PING: panelPing });
    const r = await send('panel', { t: 'PING' });
    expect(r).toEqual({ ok: true, value: { from: 'panel', at: 2 } });
    expect(swPing).not.toHaveBeenCalled();
  });

  it('supports async handlers and typed replies', async () => {
    on('sw', { TAB_OPEN: async (m) => ok({ t: 'TAB_OPENED' as const, tabId: m.background ? 7 : 8 }) });
    const r = await send('sw', { t: 'TAB_OPEN', url: 'https://a.test/', background: true });
    expect(r.ok && r.value.tabId).toBe(7);
  });

  it('turns a thrown handler error into an INTERNAL result', async () => {
    on('sw', { TAB_URL: () => { throw new Error('boom'); } });
    const r = await send('sw', { t: 'TAB_URL', tabId: 1 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatchObject({ code: 'INTERNAL', message: expect.stringContaining('boom') });
  });

  it('reports a missing receiver as an error result', async () => {
    const r = await send('offscreen', { t: 'PING' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.message).toMatch(/PING to offscreen/);
  });

  it('reports no handler for the type as an error result', async () => {
    on('sw', { PING: () => ok({ from: 'sw' as const, at: 0 }) });
    const r = await send('sw', { t: 'TAB_CLOSE', tabId: 1 });
    expect(r.ok).toBe(false);
  });

  it('times out', async () => {
    vi.useFakeTimers();
    try {
      on('sw', { TAB_URL: () => new Promise(() => undefined) });
      const p = send('sw', { t: 'TAB_URL', tabId: 1 }, { timeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(60);
      const r = await p;
      expect(!r.ok && r.error.code).toBe('TIMEOUT');
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses to send an invalid message', async () => {
    const r = await send('sw', { t: 'TAB_CLOSE', tabId: -4 } as Msg);
    expect(!r.ok && r.error.code).toBe('INTERNAL');
    expect(chromeMock().runtime.sendMessage).not.toHaveBeenCalled();
  });

  it('answers an invalid incoming message addressed to it with an error', async () => {
    const h = vi.fn();
    on('sw', { TAB_CLOSE: h });
    const r = await chromeMock().runtime.sendMessage({ to: 'sw', msg: { t: 'TAB_CLOSE', tabId: 'x' } });
    expect(r).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(h).not.toHaveBeenCalled();
  });

  it('ignores raw messages without an envelope', async () => {
    const h = vi.fn();
    on('sw', { SCHEDULES_CHANGED: h });
    await chromeMock().runtime.sendMessage({ t: 'SCHEDULES_CHANGED' });
    expect(h).not.toHaveBeenCalled();
  });

  it('only accepts REC_EVENT from content scripts', async () => {
    const run = vi.fn(() => ok({ runId: 'r' }));
    const rec = vi.fn(() => ok(undefined));
    on('sw', { RUN: run, REC_EVENT: rec });
    const denied = await chromeMock().sendFromTab(5, { to: 'sw', msg: { t: 'RUN', recipeId: 'abc', mode: 'background' } });
    expect(denied).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(run).not.toHaveBeenCalled();
    await chromeMock().sendFromTab(5, { to: 'sw', msg: { t: 'REC_EVENT', event: { t: 1, kind: 'click', url: 'https://a.test' } } });
    expect(rec).toHaveBeenCalledOnce();
    const stopped = vi.fn(() => ok(undefined));
    on('panel', { REC_STOPPED: stopped });
    await chromeMock().sendFromTab(5, { to: 'panel', msg: { t: 'REC_STOPPED' } });
    expect(stopped).toHaveBeenCalledOnce();
  });

  it('trusts extension pages opened in a tab (they carry sender.tab too)', async () => {
    on('sw', { PING: () => ok({ from: 'sw' as const, at: 0 }) });
    const l = chromeMock().runtime.onMessage.listeners[0]!;
    const respond = vi.fn();
    l({ to: 'sw', msg: { t: 'PING' } }, { id: chromeMock().runtime.id, url: chromeMock().runtime.getURL('sidepanel.html'), tab: { id: 4 } as chrome.tabs.Tab }, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true, value: { from: 'sw', at: 0 } }));
  });

  it('rejects messages from other extensions', async () => {
    const h = vi.fn();
    on('sw', { SCHEDULES_CHANGED: h });
    const l = chromeMock().runtime.onMessage.listeners[0]!;
    const respond = vi.fn();
    l({ to: 'sw', msg: { t: 'SCHEDULES_CHANGED' } }, { id: 'someone-else' }, respond);
    await Promise.resolve();
    expect(h).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  });

  it('emit broadcasts to every context and never throws without receivers', async () => {
    emit('all', { t: 'SCHEDULES_CHANGED' });
    const a = vi.fn(() => ok(undefined));
    const b = vi.fn(() => ok(undefined));
    on('sw', { LEDGER_APPENDED: a });
    on('panel', { LEDGER_APPENDED: b });
    emit('all', { t: 'LEDGER_APPENDED', entries: [] });
    await vi.waitFor(() => expect(a).toHaveBeenCalled());
    expect(b).toHaveBeenCalled();
  });

  it('unsubscribes', async () => {
    const h = vi.fn(() => ok({ from: 'sw' as const, at: 0 }));
    const off = on('sw', { PING: h });
    off();
    expect((await send('sw', { t: 'PING' })).ok).toBe(false);
  });
});

describe('reqId correlation', () => {
  it('makes unique request ids', () => {
    const ids = new Set(Array.from({ length: 100 }, newReqId));
    expect(ids.size).toBe(100);
  });

  it('request() resolves with the matching response and ignores others', async () => {
    // The side panel answers confirm requests with a separate CONFIRM_RES message.
    on('panel', {
      CONFIRM_REQ: (m) => {
        emit('all', { t: 'CONFIRM_RES', reqId: 'other', ok: true });
        emit('offscreen', { t: 'CONFIRM_RES', reqId: m.reqId, ok: false });
        return ok(undefined);
      },
    });
    const reqId = newReqId();
    const r = await request('offscreen', 'panel', { t: 'CONFIRM_REQ', reqId, stepId: 's', summary: 'Place order' }, 1000);
    expect(r).toEqual({ ok: true, value: { t: 'CONFIRM_RES', reqId, ok: false } });
  });

  it('awaitReply times out', async () => {
    vi.useFakeTimers();
    try {
      const p = awaitReply('offscreen', 'CONSENT_RES', 'q9', 60_000);
      await vi.advanceTimersByTimeAsync(60_001);
      const r = await p;
      expect(!r.ok && r.error.code).toBe('TIMEOUT');
      expect(chromeMock().runtime.onMessage.listeners).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('content calls', () => {
  it('dispatches validated calls from the extension', async () => {
    const h = vi.fn(async (c: ContentCall) => ok(c.fn));
    onContentCall(h);
    const l = chromeMock().runtime.onMessage.listeners[0]!;
    const respond = vi.fn();
    expect(l({ call: { fn: 'html' } }, { id: chromeMock().runtime.id, url: chromeMock().runtime.getURL('sw.js') }, respond)).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true, value: 'html' }));
  });

  it('rejects invalid calls and calls from tabs', async () => {
    const h = vi.fn();
    onContentCall(h);
    const l = chromeMock().runtime.onMessage.listeners[0]!;
    const respond = vi.fn();
    l({ call: { fn: 'eval' } }, { id: chromeMock().runtime.id, url: chromeMock().runtime.getURL('sw.js') }, respond);
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
    // Another content script (sender.url is a web page) can't drive this one.
    expect(l({ call: { fn: 'html' } }, { id: chromeMock().runtime.id, url: 'https://evil.test/', tab: { id: 1 } as never }, respond)).toBe(false);
    expect(h).not.toHaveBeenCalled();
  });
});
