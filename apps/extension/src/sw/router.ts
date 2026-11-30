// Service-worker message router. Core handlers live here; later units (alarms, CDP, recorder)
// pass theirs to startRouter. The service worker never runs AI or long work: runs go to offscreen.
import { err, ok, onceError } from '@once/spec';
import { on, send, type Handlers, type MsgOf } from '../shared/messages';
import { ensureOffscreen } from './offscreen';
import { notify } from './notifications';
import { callContent, closeTab, endRun, openTab, tabUrl } from './tabs';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Forwards a run request to the offscreen document, creating it first (also used by alarms). */
export async function toOffscreen<M extends MsgOf<'RUN' | 'RESUME'>>(msg: M) {
  await ensureOffscreen();
  return send('offscreen', msg);
}

export const coreHandlers: Handlers = {
  async PING(m) {
    const self = { from: 'sw' as const, at: Date.now() };
    if (!m.relay) return ok(self);
    if (m.relay === 'offscreen') await ensureOffscreen();
    const r = await send(m.relay, { t: 'PING' }, { timeoutMs: 5000 });
    return r.ok ? ok({ ...self, via: r.value }) : r;
  },
  RUN: (m) => toOffscreen(m),
  RESUME: (m) => toOffscreen(m),
  async RUN_RESULT(m) {
    if (m.result.status !== 'paused') await endRun(m.result.runId);
    return ok(undefined);
  },
  async TAB_OPEN(m) {
    try {
      return ok({ t: 'TAB_OPENED' as const, tabId: await openTab(m.url, m.background, m.runId) });
    } catch (e) {
      return err(onceError('STEP_FAILED', `could not open ${m.url}: ${text(e)}`));
    }
  },
  async TAB_CLOSE(m) {
    await closeTab(m.tabId);
    return ok(undefined);
  },
  TAB_URL: (m) => tabUrl(m.tabId),
  CS: (m) => callContent(m.tabId, m.call),
  async NOTIFY(m) {
    await notify(m);
    return ok(undefined);
  },
};

export function startRouter(extra: Handlers = {}): () => void {
  return on('sw', { ...coreHandlers, ...extra });
}
