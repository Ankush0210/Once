// Messages between extension contexts (LLD §11.3). Every message is Zod-validated on send and on receipt.
// Wire format: { to, msg }. chrome.runtime.sendMessage reaches every extension context, so `to` says
// which one handles it. Replies are Result values, so a missing receiver or a timeout is an error result.
// The LLD's DEBUG / DEBUG_EVENT are not here: the Studio debugger runs in the side panel with in-process
// DebugHooks (sidepanel/state/studio-debug.ts), so nothing sends them.
import { z } from 'zod';
import {
  JsonSchema, LevelSchema, LocatorSchema, OnceErrorSchema, PRESS_KEYS, RecipeIdSchema, RecordedEventSchema,
  err, isPlainObject, ok, onceError, type ErrorCode, type ImageRef, type Result,
} from '@once/spec';
import { CONSENT_PURPOSES } from '@once/ai';

export const CONTEXTS = ['sw', 'offscreen', 'panel'] as const;
export type Ctx = (typeof CONTEXTS)[number];
export type Dest = Ctx | 'all';

export const DEFAULT_TIMEOUT_MS = 30_000;

const str = (max = 2000) => z.string().max(max);
/** Largest consent preview a message carries: well above any step input or outline (device budget ~28k chars). */
export const CONSENT_PREVIEW_MAX = 200_000;
const id = z.string().min(1).max(128);
const tabId = z.number().int().nonnegative();
const handleId = z.string().regex(/^h_\d+$/);
const obj = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();

/** Only http(s) URLs may be opened from a message (no javascript:, data:, file:, chrome:). */
export const WebUrlSchema = z.string().max(4000).refine((u) => {
  try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; }
}, 'must be an http(s) URL');

export const RUN_MODES = ['foreground', 'background', 'debug', 'test'] as const;

// Runtime data carried in messages. Nested objects pass unknown fields through so additive
// runtime changes don't break messaging; the listed fields are checked.
export const LedgerEntrySchema = z.object({
  runId: id, recipeId: z.string(), recipeVersion: z.string(), stepId: z.string(), item: z.number().int().optional(),
  at: z.number(), kind: z.string(), level: z.enum(['L0', 'L1', 'L2', 'code', 'skipped']),
  attempt: z.number().int(), reason: str(), ms: z.number(), verdict: z.enum(['pass', 'fail']).optional(),
  failedChecks: z.array(z.string()).optional(), risk: z.enum(['read', 'interact', 'commit']).optional(),
  detectedCommit: z.boolean().optional(), dryRun: z.boolean().optional(), target: z.string().optional(),
  located: z.object({ level: LevelSchema, score: z.number(), name: z.string() }).optional(),
  leftDevice: z.boolean(), sentPreview: str(500).optional(), screenshotId: z.string().optional(),
  inputChars: z.number().int().optional(),
}).passthrough();
export type LedgerEntry = z.infer<typeof LedgerEntrySchema>;

export const RunResultSchema = z.object({
  runId: id, status: z.enum(['ok', 'stopped', 'failed', 'queued', 'paused']), error: OnceErrorSchema.optional(),
  outputs: z.record(JsonSchema), calls: z.object({ L1: z.number().int(), L2: z.number().int() }),
  levels: z.record(z.enum(['L0', 'L1', 'L2', 'code'])), staleBindings: z.array(z.string()), ms: z.number(),
}).passthrough();
export type RunResultMsg = z.infer<typeof RunResultSchema>;

// What a dom/cdp driver does to one element (LLD §7.4). Mirrors the act.* step params.
export const ActActionSchema = z.discriminatedUnion('kind', [
  obj({ kind: z.literal('click') }),
  obj({ kind: z.literal('type'), text: str(), clear: z.boolean().optional(), submit: z.boolean().optional() }),
  obj({ kind: z.literal('select'), option: str(500) }),
  obj({ kind: z.literal('check'), checked: z.boolean() }),
  obj({ kind: z.literal('press'), key: z.enum(PRESS_KEYS) }),
  obj({ kind: z.literal('scroll'), to: z.enum(['top', 'bottom', 'target']) }),
]);
export type ActAction = z.infer<typeof ActActionSchema>;

// act.wait states plus 'stable' (DOM unchanged for 300 ms). `value` is the url/text to wait for.
export const WaitCondSchema = obj({
  state: z.enum(['visible', 'hidden', 'url', 'text', 'stable']),
  handle: handleId.optional(),
  css: str(500).optional(),
  value: str(500).optional(),
});
export type WaitCond = z.infer<typeof WaitCondSchema>;

export const ContentCallSchema = z.discriminatedUnion('fn', [
  obj({ fn: z.literal('outline'), kind: z.enum(['interactive', 'fields']), max: z.number().int().positive().max(500).optional() }),
  obj({ fn: z.literal('query'), locator: LocatorSchema }),
  obj({ fn: z.literal('fingerprintOf'), cid: str(32) }),
  obj({ fn: z.literal('act'), handle: handleId, action: ActActionSchema }),
  obj({ fn: z.literal('waitFor'), cond: WaitCondSchema, timeoutMs: z.number().int().nonnegative().max(120_000) }),
  obj({ fn: z.literal('readText'), target: z.union([handleId, obj({ css: str(500).min(1) })]), as: z.enum(['text', 'value', 'list']) }),
  obj({ fn: z.literal('highlight'), handle: handleId.nullable(), label: str(200).optional() }),
  obj({ fn: z.literal('html') }),
  // Recorder on/off in the tab (B4; sent by the service worker for REC_START/REC_STOP).
  obj({ fn: z.literal('record'), on: z.boolean() }),
  // CDP driver (B6): scrolls the element into view and returns its center in viewport CSS pixels, with a hit test
  // (is the element itself on top at that point?).
  obj({ fn: z.literal('rect'), handle: handleId }),
  // CDP driver: is the focused element this one (or inside it), and is it a secret field? Checked before insertText.
  obj({ fn: z.literal('focused'), handle: handleId }),
  // Run-time risk (LLD §3.3): the element's own form, as a handle (same form, same id), or null.
  obj({ fn: z.literal('closestForm'), handle: handleId }),
]);
export type ContentCall = z.infer<typeof ContentCallSchema>;

// The Once app (apps/web/src/hybrid) in the side panel and its background runs (src/once, sw/once.ts).
/** An install id there (`inst-…`); also part of its alarm's name. */
export const HyIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** Its chrome.storage.local keys. Only the service worker writes them (HY_PUT), so writes from the panel and the offscreen runner merge. */
export const HY_KEYS = ['once.installs.v1', 'once.ledger.v1', 'once.pending.v1'] as const;
export type HyKey = (typeof HY_KEYS)[number];
const Row = z.record(z.unknown());
export const DeltaSchema = obj({
  // ifRev: the config revision the writer saw; a run's `state` for an older setup is dropped (once/merge.ts).
  put: z.array(obj({ id: HyIdSchema, whole: Row.optional(), patch: Row.optional(), ifRev: z.number().int().nonnegative().optional() })).max(1000),
  del: z.array(HyIdSchema).max(1000),
});
export type Delta = z.infer<typeof DeltaSchema>;
const PageUrl = z.string().max(2048);

export const MsgSchema = z.discriminatedUnion('t', [
  // Health check. `relay` asks the service worker to ping that context too (E2E-01).
  obj({ t: z.literal('PING'), relay: z.enum(['offscreen', 'panel']).optional() }),
  // `triggerUrl` and `tabId` (page_visit runs): the page that was opened ({{trigger.url}}) and the tab showing it.
  obj({
    t: z.literal('RUN'), recipeId: RecipeIdSchema, mode: z.enum(RUN_MODES), dryRun: z.boolean().optional(), inputs: z.record(JsonSchema).optional(),
    triggerUrl: WebUrlSchema.optional(), tabId: tabId.optional(),
  }),
  obj({ t: z.literal('RUN_RESULT'), result: RunResultSchema }),
  obj({ t: z.literal('LEDGER_APPENDED'), entries: z.array(LedgerEntrySchema).max(1000) }),
  obj({ t: z.literal('RESUME'), runId: id, decision: z.enum(['approve', 'reject']) }),
  obj({ t: z.literal('CONFIRM_REQ'), reqId: id, stepId: z.string(), summary: str(), preview: str(4000).optional(), screenshotId: z.string().optional() }),
  obj({ t: z.literal('CONFIRM_RES'), reqId: id, ok: z.boolean() }),
  obj({ t: z.literal('CONSENT_REQ'), reqId: id, recipeId: RecipeIdSchema, purpose: z.enum(CONSENT_PURPOSES), preview: str(CONSENT_PREVIEW_MAX), reason: str() }),
  obj({ t: z.literal('CONSENT_RES'), reqId: id, ok: z.boolean(), remember: z.enum(['always', 'never']).optional() }),
  // `runId` (optional, not in LLD) lets the service worker close a run's tabs when it ends.
  obj({ t: z.literal('TAB_OPEN'), url: WebUrlSchema, background: z.boolean(), runId: id.optional() }),
  obj({ t: z.literal('TAB_OPENED'), tabId }),
  obj({ t: z.literal('TAB_CLOSE'), tabId }),
  obj({ t: z.literal('TAB_URL'), tabId }),
  obj({ t: z.literal('CDP_ATTACH'), tabId }),
  obj({ t: z.literal('CDP_CMD'), tabId, method: str(100), params: JsonSchema }),
  obj({ t: z.literal('CS'), tabId, call: ContentCallSchema }),
  obj({ t: z.literal('REC_START'), tabId }),
  obj({ t: z.literal('REC_STOP'), tabId }),
  obj({ t: z.literal('REC_EVENT'), event: RecordedEventSchema }),
  // The in-page recording banner's Stop (content → panel); the panel then stops through REC_STOP.
  obj({ t: z.literal('REC_STOPPED') }),
  obj({ t: z.literal('NOTIFY'), title: str(200), body: str(), url: WebUrlSchema.optional() }),
  obj({ t: z.literal('SCHEDULES_CHANGED') }),
  // Run tabs (B5): navigate and wait for the load, wait until a tab finished loading, screenshot.
  obj({ t: z.literal('TAB_NAVIGATE'), tabId, url: WebUrlSchema }),
  obj({ t: z.literal('TAB_READY'), tabId, timeoutMs: z.number().int().nonnegative().max(120_000) }),
  obj({ t: z.literal('TAB_SHOT'), tabId }),
  obj({ t: z.literal('CDP_DETACH'), tabId }),
  // Offscreen documents only have chrome.runtime, so their chrome.storage goes through the service worker (B7).
  obj({
    t: z.literal('STORAGE'), area: z.enum(['local', 'session']), op: z.enum(['get', 'set', 'remove']),
    keys: z.array(z.string().max(300)).max(1000).nullable().optional(), items: z.record(z.unknown()).optional(),
  }),
  obj({ t: z.literal('PERM_HAS'), permissions: z.array(z.string().max(40)).max(10) }),
  // Once app. HY_RUN: run one install unattended (no cloud, no commit). HY_SCHEDULE: the panel's runnable installs.
  // HY_RAN: one ran in the panel, so its countdown restarts. HY_LOCK: one run of an install at a time, across contexts.
  obj({ t: z.literal('HY_RUN'), id: HyIdSchema }),
  obj({ t: z.literal('HY_SCHEDULE'), wanted: z.array(obj({ id: HyIdSchema, everyMs: z.number().int().min(60_000).max(7 * 86_400_000), paused: z.boolean() })).max(200) }),
  obj({ t: z.literal('HY_RAN'), id: HyIdSchema, at: z.number() }),
  obj({ t: z.literal('HY_LOCK'), id: HyIdSchema, owner: z.enum(['panel', 'offscreen']), on: z.boolean() }),
  obj({ t: z.literal('HY_PUT'), key: z.enum(HY_KEYS), delta: DeltaSchema }),
  // A page read for the Once app, as the web page's READ_PAGE / HAS_SITE (sw/read-page.ts), from inside the extension.
  obj({
    t: z.literal('HY_SITE'),
    req: z.discriminatedUnion('t', [
      obj({ t: z.literal('READ_PAGE'), url: PageUrl, render: z.literal(true).optional() }),
      obj({ t: z.literal('HAS_SITE'), url: PageUrl }),
    ]),
  }),
]);
export type Msg = z.infer<typeof MsgSchema>;
export type MsgType = Msg['t'];
export type MsgOf<T extends MsgType> = Extract<Msg, { t: T }>;
export const MSG_TYPES = MsgSchema.options.map((o) => o.shape.t.value) as MsgType[];

export interface Pong { from: Ctx; at: number; via?: Pong }

/** Reply value per request type; types not listed reply with nothing. */
export interface Replies {
  PING: Pong;
  RUN: { runId: string };                          // accepted; the result arrives later as RUN_RESULT
  RESUME: { runId: string };
  TAB_OPEN: MsgOf<'TAB_OPENED'>;
  TAB_URL: { url: string };
  CS: unknown;                                      // the content call's value; the tab driver checks it
  CDP_CMD: unknown;
  TAB_SHOT: ImageRef | null;
  STORAGE: Record<string, unknown>;
  PERM_HAS: boolean;
  HY_RUN: { accepted: boolean };
  HY_LOCK: { granted: boolean };
  HY_SITE: unknown;                                 // a ReadReply or SiteReply (sw/read-page.ts)
}
export type ReplyOf<T extends MsgType> = T extends keyof Replies ? Replies[T] : void;

type Sender = chrome.runtime.MessageSender;
export type Handler<T extends MsgType> = (m: MsgOf<T>, sender: Sender) => Result<ReplyOf<T>> | Promise<Result<ReplyOf<T>>>;
export type Handlers = { [T in MsgType]?: Handler<T> };

/** Content scripts run inside web pages; they may only send these. */
const FROM_TABS = new Set<MsgType>(['REC_EVENT', 'REC_STOPPED']);

const EnvelopeSchema = z.object({ to: z.enum([...CONTEXTS, 'all']), msg: z.unknown() }).strict();

const fail = (code: ErrorCode, message: string) => err(onceError(code, message));
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Accepts a reply only if it has the Result shape. */
export function asResult<T = unknown>(r: unknown): Result<T> {
  // A void reply arrives as { ok: true }: serialization drops `value: undefined`.
  if (isPlainObject(r) && r.ok === true) return { ok: true, value: r.value as T };
  if (isPlainObject(r) && r.ok === false && OnceErrorSchema.safeParse(r.error).success) return r as Result<T>;
  return fail('INTERNAL', r === undefined ? 'no reply' : 'malformed reply');
}

function validOut(msg: Msg): Result<Msg> {
  const p = MsgSchema.safeParse(msg);
  return p.success ? ok(p.data) : fail('INTERNAL', `invalid ${String((msg as { t?: unknown }).t)} message: ${p.error.issues[0]?.message ?? ''}`);
}

/** Sends a request to one context and waits for its Result reply. */
export async function send<M extends Msg>(to: Ctx, msg: M, opts: { timeoutMs?: number } = {}): Promise<Result<ReplyOf<M['t']>>> {
  const v = validOut(msg);
  if (!v.ok) return v;
  const ms = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const label = `${msg.t} to ${to}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Result<never>>((res) => {
    timer = setTimeout(() => res(fail('TIMEOUT', `${label}: no reply in ${ms} ms`)), ms);
  });
  const reply = chrome.runtime.sendMessage({ to, msg: v.value }).then(
    (r: unknown) => {
      const res = asResult<ReplyOf<M['t']>>(r);
      return res.ok ? res : err({ ...res.error, message: `${label}: ${res.error.message}` });
    },
    (e: unknown) => fail('INTERNAL', `${label}: ${text(e)}`),
  );
  try {
    return await Promise.race([reply, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Fire-and-forget (broadcasts such as LEDGER_APPENDED, RUN_RESULT, CONFIRM_RES). */
export function emit(to: Dest, msg: Msg): void {
  const v = validOut(msg);
  if (!v.ok) { console.error(v.error.message); return; }
  chrome.runtime.sendMessage({ to, msg: v.value }).catch(() => undefined);   // nobody listening is fine
}

type Parsed = { kind: 'skip' } | { kind: 'invalid'; reason: string; direct: boolean } | { kind: 'msg'; msg: Msg };

function parseFor(ctx: Ctx, raw: unknown): Parsed {
  const env = EnvelopeSchema.safeParse(raw);
  if (!env.success || (env.data.to !== ctx && env.data.to !== 'all')) return { kind: 'skip' };
  const m = MsgSchema.safeParse(env.data.msg);
  if (!m.success) return { kind: 'invalid', reason: m.error.issues[0]?.message ?? 'invalid', direct: env.data.to === ctx };
  return { kind: 'msg', msg: m.data };
}

// Extension pages (also when opened in a tab) and the service worker have our origin as sender.url;
// content scripts have the web page's URL.
const fromExtension = (s: Sender) => s.id === chrome.runtime.id && !!s.url?.startsWith(chrome.runtime.getURL(''));
const trusted = (sender: Sender, t: MsgType) => fromExtension(sender) || (sender.id === chrome.runtime.id && FROM_TABS.has(t));

/** Registers this context's handlers. Returns an unsubscribe function. */
export function on(ctx: Ctx, handlers: Handlers): () => void {
  const listener = (raw: unknown, sender: Sender, respond: (r: unknown) => void): boolean => {
    const p = parseFor(ctx, raw);
    if (p.kind === 'skip') return false;
    if (p.kind === 'invalid') {
      console.warn(`[once:${ctx}] dropped invalid message: ${p.reason}`);
      if (p.direct) respond(fail('INTERNAL', `invalid message: ${p.reason}`));
      return false;
    }
    const h = handlers[p.msg.t] as ((m: Msg, s: Sender) => Result<unknown> | Promise<Result<unknown>>) | undefined;
    if (!h) return false;
    if (!trusted(sender, p.msg.t)) {
      respond(fail('PERMISSION_DENIED', `${p.msg.t} is not accepted from this sender`));
      return false;
    }
    Promise.resolve()
      .then(() => h(p.msg, sender))
      .then((r) => respond(r), (e: unknown) => respond(fail('INTERNAL', text(e))));
    return true;
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}

export const newReqId = (): string => `q_${crypto.randomUUID()}`;

type ResType = 'CONFIRM_RES' | 'CONSENT_RES';
const RES_FOR = { CONFIRM_REQ: 'CONFIRM_RES', CONSENT_REQ: 'CONSENT_RES' } as const;

/** Waits in `ctx` for the response message carrying `reqId`. */
export function awaitReply<T extends ResType>(ctx: Ctx, t: T, reqId: string, timeoutMs: number): Promise<Result<MsgOf<T>>> {
  return new Promise((resolve) => {
    const listener = (raw: unknown, sender: Sender): boolean => {
      const p = parseFor(ctx, raw);
      if (p.kind === 'msg' && p.msg.t === t && p.msg.reqId === reqId && trusted(sender, t)) done(ok(p.msg as MsgOf<T>));
      return false;
    };
    const timer = setTimeout(() => done(fail('TIMEOUT', `${t} ${reqId}: no answer in ${timeoutMs} ms`)), timeoutMs);
    function done(r: Result<MsgOf<T>>) {
      clearTimeout(timer);
      chrome.runtime.onMessage.removeListener(listener);
      resolve(r);
    }
    chrome.runtime.onMessage.addListener(listener);
  });
}

/** Sends a CONFIRM_REQ/CONSENT_REQ from `ctx` to `to` and waits for the matching *_RES. */
export function request<Q extends MsgOf<'CONFIRM_REQ'> | MsgOf<'CONSENT_REQ'>>(
  ctx: Ctx, to: Dest, req: Q, timeoutMs: number,
): Promise<Result<MsgOf<(typeof RES_FOR)[Q['t']]>>> {
  const wait = awaitReply(ctx, RES_FOR[req.t], req.reqId, timeoutMs);
  emit(to, req);
  return wait as Promise<Result<MsgOf<(typeof RES_FOR)[Q['t']]>>>;
}

// Content scripts get calls from tabs.sendMessage as { call } and reply with a Result.
export const ContentWireSchema = obj({ call: ContentCallSchema });
export type ContentWire = z.infer<typeof ContentWireSchema>;

export function onContentCall(handler: (call: ContentCall) => Result<unknown> | Promise<Result<unknown>>): () => void {
  const listener = (raw: unknown, sender: Sender, respond: (r: unknown) => void): boolean => {
    if (!fromExtension(sender)) return false;   // only the extension itself, never another page
    const p = ContentWireSchema.safeParse(raw);
    if (!p.success) { respond(fail('INTERNAL', `invalid content call: ${p.error.issues[0]?.message ?? ''}`)); return false; }
    Promise.resolve()
      .then(() => handler(p.data.call))
      .then((r) => respond(r), (e: unknown) => respond(fail('INTERNAL', text(e))));
    return true;
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => chrome.runtime.onMessage.removeListener(listener);
}
