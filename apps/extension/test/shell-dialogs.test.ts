// B9 dialog host: queue, answers, 60 s timeout → declined, and the CONFIRM_REQ / CONSENT_REQ message flow
// between another context (offscreen runner) and the side panel.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newReqId, request } from '../src/shared/messages';
import { DIALOG_TIMEOUT_MS, createDialogHost, listenForDialogRequests } from '../src/sidepanel/state/dialogs';

const settle = () => new Promise((r) => setTimeout(r, 0));
const confirmAsk = { stepId: 'order', summary: 'Click Place order', preview: 'Total 24.99' };
const consentAsk = { recipeId: 'polite-reply', purpose: 'run' as const, preview: 'Hi Sam, thanks for the update.', reason: 'On-device AI is unavailable' };

afterEach(() => { vi.useRealTimers(); });

describe('createDialogHost', () => {
  it('shows one request at a time, in order, and resolves each with its answer', async () => {
    const host = createDialogHost();
    const seen: number[] = [];
    host.subscribe(() => seen.push(host.size()));
    const a = host.confirm(confirmAsk);
    const b = host.consent(consentAsk);
    expect(host.size()).toBe(2);
    const first = host.current()!;
    expect(first).toMatchObject({ kind: 'confirm', ask: confirmAsk });
    expect(host.current()).toBe(first);                         // stable snapshot between changes
    host.answer(first.id, true);
    expect(await a).toBe(true);
    const second = host.current()!;
    expect(second.kind).toBe('consent');
    host.answer(second.id, { ok: true, remember: 'always' });
    expect(await b).toEqual({ ok: true, remember: 'always' });
    expect(host.current()).toBeNull();
    expect(seen).toEqual([1, 2, 1, 0]);
  });

  it('declines a request nobody answers within 60 s', async () => {
    vi.useFakeTimers();
    const host = createDialogHost();
    const c = host.confirm(confirmAsk);
    const k = host.consent(consentAsk);
    await vi.advanceTimersByTimeAsync(DIALOG_TIMEOUT_MS - 1);
    expect(host.size()).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await c).toBe(false);
    expect(await k).toEqual({ ok: false });
    expect(host.current()).toBeNull();
  });

  it('treats an answer of the wrong shape as no', async () => {
    const host = createDialogHost();
    const k = host.consent(consentAsk);
    host.answer(host.current()!.id, true);
    expect(await k).toEqual({ ok: false });
    const c = host.confirm(confirmAsk);
    host.answer(host.current()!.id, { ok: true });
    expect(await c).toBe(false);
  });

  it('shares one dialog for a repeated request id, ignores unknown ids, and declines all on close', async () => {
    const host = createDialogHost();
    const a = host.confirm(confirmAsk, { id: 'q1' });
    const again = host.confirm(confirmAsk, { id: 'q1' });
    expect(host.size()).toBe(1);
    host.answer('nope', true);
    expect(host.size()).toBe(1);
    const b = host.buildConsent({ call: 'plan', preview: 'Tell me when the price drops', reason: 'Plan your recipe' });
    host.declineAll();
    expect(await a).toBe(false);
    expect(await again).toBe(false);
    expect(await b).toBe(false);
    expect(host.size()).toBe(0);
  });
});

describe('listenForDialogRequests', () => {
  it('answers a CONFIRM_REQ from the offscreen runner with CONFIRM_RES', async () => {
    const host = createDialogHost();
    const stop = listenForDialogRequests(host);
    const reqId = newReqId();
    const res = request('offscreen', 'panel', { t: 'CONFIRM_REQ', reqId, stepId: 'order', summary: 'Click Place order', preview: 'Total 24.99', screenshotId: 's1' }, 5_000);
    await settle();
    expect(host.current()).toEqual({ id: reqId, kind: 'confirm', ask: { stepId: 'order', summary: 'Click Place order', preview: 'Total 24.99', screenshotId: 's1' } });
    host.answer(reqId, true);
    expect(await res).toEqual({ ok: true, value: { t: 'CONFIRM_RES', reqId, ok: true } });
    stop();
  });

  it('answers a CONSENT_REQ with the decision and remember choice; the preview is passed through unchanged', async () => {
    const host = createDialogHost();
    const stop = listenForDialogRequests(host);
    const reqId = newReqId();
    const preview = 'Line 1\n  "quoted" <b>not html</b>\tend';
    const res = request('offscreen', 'panel', { t: 'CONSENT_REQ', reqId, recipeId: 'polite-reply', purpose: 'run', preview, reason: 'On-device AI is unavailable' }, 5_000);
    await settle();
    const item = host.current();
    expect(item?.kind === 'consent' && item.ask.preview).toBe(preview);
    host.answer(reqId, { ok: false, remember: 'never' });
    expect(await res).toEqual({ ok: true, value: { t: 'CONSENT_RES', reqId, ok: false, remember: 'never' } });
    stop();
  });

  it('declines with CONSENT_RES ok:false when the panel gets no answer in 60 s', async () => {
    vi.useFakeTimers();
    const host = createDialogHost();
    const stop = listenForDialogRequests(host);
    const reqId = newReqId();
    const res = request('offscreen', 'panel', { t: 'CONSENT_REQ', reqId, recipeId: 'polite-reply', purpose: 'configure', preview: 'x', reason: 'y' }, 120_000);
    await vi.advanceTimersByTimeAsync(DIALOG_TIMEOUT_MS);
    expect(await res).toEqual({ ok: true, value: { t: 'CONSENT_RES', reqId, ok: false } });
    stop();
  });
});
