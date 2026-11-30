// B9 dialog host: one queue of confirm and consent requests for the side panel. Requests come from this panel
// (foreground and debug runs, Studio builds) or from other contexts as CONFIRM_REQ / CONSENT_REQ messages.
// One dialog is shown at a time; a request nobody answers within 60 s is declined (LLD §4.2, §5.1).
import type { BuildConsentRequest } from '@once/builder';
import type { ConsentPurpose } from '@once/ai';
import { ok } from '@once/spec';
import { emit, on } from '../../shared/messages';

export const DIALOG_TIMEOUT_MS = 60_000;

/** A commit step waiting for "yes" (CONFIRM_REQ). */
export interface ConfirmAsk { recipeId?: string; stepId: string; summary: string; preview?: string; screenshotId?: string }
/** A cloud call waiting for consent (CONSENT_REQ). `preview` is exactly what will be sent. */
export interface ConsentAsk { recipeId: string; purpose: ConsentPurpose; preview: string; reason: string }
/** Mirrors CONSENT_RES. */
export interface ConsentReply { ok: boolean; remember?: 'always' | 'never' }

export type DialogItem =
  | { id: string; kind: 'confirm'; ask: ConfirmAsk }
  | { id: string; kind: 'consent'; ask: ConsentAsk }
  | { id: string; kind: 'build'; ask: BuildConsentRequest };

type Answer<K extends DialogItem['kind']> = K extends 'consent' ? ConsentReply : boolean;
const DECLINE = { confirm: false, consent: { ok: false }, build: false } as const;

export interface AskOpts { id?: string; timeoutMs?: number }

export interface DialogHost {
  confirm(ask: ConfirmAsk, opts?: AskOpts): Promise<boolean>;
  consent(ask: ConsentAsk, opts?: AskOpts): Promise<ConsentReply>;
  /** Consent for a Studio builder call (BuilderDeps.consent). */
  buildConsent(ask: BuildConsentRequest, opts?: AskOpts): Promise<boolean>;
  /** The dialog on screen, or null. Stable between changes (safe for useSyncExternalStore). */
  current(): DialogItem | null;
  /** Requests waiting, the one on screen included. */
  size(): number;
  answer(id: string, value: boolean | ConsentReply): void;
  subscribe(fn: () => void): () => void;
  /** Declines everything waiting (e.g. the panel is closing). */
  declineAll(): void;
}

interface Entry { item: DialogItem; done: (v: boolean | ConsentReply) => void; timer: ReturnType<typeof setTimeout>; wait: Promise<unknown> }

export function createDialogHost(o: { timeoutMs?: number } = {}): DialogHost {
  const queue: Entry[] = [];
  const subs = new Set<() => void>();
  let seq = 0;
  const notify = () => subs.forEach((f) => f());

  function settle(id: string, value: boolean | ConsentReply) {
    const i = queue.findIndex((e) => e.item.id === id);
    if (i < 0) return;
    const [e] = queue.splice(i, 1);
    clearTimeout(e!.timer);
    e!.done(value);
    notify();
  }

  function enqueue<K extends DialogItem['kind']>(kind: K, ask: Extract<DialogItem, { kind: K }>['ask'], opts: AskOpts = {}): Promise<Answer<K>> {
    const id = opts.id ?? `d${++seq}`;
    const decline = DECLINE[kind] as Answer<K>;
    const same = queue.find((e) => e.item.id === id);
    if (same) return same.wait as Promise<Answer<K>>;   // a repeated request id shares the dialog on screen
    let done!: (v: boolean | ConsentReply) => void;
    const wait = new Promise<Answer<K>>((resolve) => { done = (v) => resolve(v as Answer<K>); });
    const timer = setTimeout(() => settle(id, decline), opts.timeoutMs ?? o.timeoutMs ?? DIALOG_TIMEOUT_MS);
    queue.push({ item: { id, kind, ask } as DialogItem, done, timer, wait });
    notify();
    return wait;
  }

  return {
    confirm: (ask, opts) => enqueue('confirm', ask, opts),
    consent: (ask, opts) => enqueue('consent', ask, opts),
    buildConsent: (ask, opts) => enqueue('build', ask, opts),
    current: () => queue[0]?.item ?? null,
    size: () => queue.length,
    answer: (id, value) => {
      const e = queue.find((x) => x.item.id === id);
      if (!e) return;
      // Only the shape the request expects counts as yes; anything else declines.
      settle(id, e.item.kind === 'consent' ? (typeof value === 'object' ? value : { ok: false }) : value === true);
    },
    subscribe: (fn) => { subs.add(fn); return () => { subs.delete(fn); }; },
    declineAll: () => { for (const e of [...queue]) settle(e.item.id, DECLINE[e.item.kind]); },
  };
}

/**
 * Answers CONFIRM_REQ / CONSENT_REQ from the service worker or the offscreen runner through `host`. The answer goes
 * out as CONFIRM_RES / CONSENT_RES to every context (the requester waits for its reqId). Returns an unsubscribe.
 */
export function listenForDialogRequests(host: DialogHost): () => void {
  return on('panel', {
    CONFIRM_REQ: (m) => {
      const ask: ConfirmAsk = { stepId: m.stepId, summary: m.summary, ...(m.preview ? { preview: m.preview } : {}), ...(m.screenshotId ? { screenshotId: m.screenshotId } : {}) };
      void host.confirm(ask, { id: m.reqId }).then((yes) => emit('all', { t: 'CONFIRM_RES', reqId: m.reqId, ok: yes }));
      return ok(undefined);
    },
    CONSENT_REQ: (m) => {
      void host.consent({ recipeId: m.recipeId, purpose: m.purpose, preview: m.preview, reason: m.reason }, { id: m.reqId })
        .then((d) => emit('all', { t: 'CONSENT_RES', reqId: m.reqId, ok: d.ok, ...(d.remember ? { remember: d.remember } : {}) }));
      return ok(undefined);
    },
  });
}
