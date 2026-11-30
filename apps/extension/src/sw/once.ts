// The Once app's side of the service worker: one chrome.alarm per runnable install ('hy:<id>', from the panel's
// HY_SCHEDULE), each run sent to an open Once panel or the offscreen document; one run of an install at a time
// (HY_LOCK); the only writer of the app's stored lists (HY_PUT merges each context's changes); and page reads for it
// (HY_SITE, the same checks as the web page's READ_PAGE). The service worker itself never runs a model.
import { ok } from '@once/spec';
import { LEDGER_MAX } from '@hybrid/storage';
import { ALLOW_LOCALHOST } from '../shared/env';
import type { HySchedule } from '../shared/keys';
import { send, type Handlers } from '../shared/messages';
import { local, session } from '../shared/storage';
import { apply, parseRows } from '../once/merge';
import { CHROME_MIN_DELAY_MS } from './alarms';
import { ensureOffscreen } from './offscreen';
import { hasSite, readPage } from './read-page';
import { renderPage } from './render-page';

export const HY_ALARM = 'hy:';
export const HY_LOCK_TTL_MS = 5 * 60_000;

const arm = (id: string, nextAt: number, now: number) => chrome.alarms.create(HY_ALARM + id, { when: Math.max(nextAt, now + CHROME_MIN_DELAY_MS) });
/** It ran at `at`: the next run is one interval later. */
const restart = (id: string, at: number) => local.update('hySchedules', (all = {}) => {
  const s = all[id];
  return s ? { ...all, [id]: { ...s, lastRunAt: at, nextAt: at + s.everyMs } } : all;
});

/** Who runs it: an open Once panel when the offscreen document has no Gemini Nano, else (or with no panel) offscreen. */
async function dispatch(id: string): Promise<void> {
  if (!(await session.get('hyOffscreenNano'))?.ok) {
    const p = await send('panel', { t: 'HY_RUN', id }, { timeoutMs: 2000 });
    if (p.ok && p.value.accepted) return;
  }
  await ensureOffscreen();
  const r = await send('offscreen', { t: 'HY_RUN', id });
  if (!r.ok) console.warn(`[once] scheduled run of ${id} did not start: ${r.error.message}`);
}

/** An alarm went off: the countdown restarts from now and the run is handed over. */
export async function fireOnce(id: string, now = Date.now()): Promise<void> {
  const s = (await local.get('hySchedules'))?.[id];
  if (!s || s.paused) { await chrome.alarms.clear(HY_ALARM + id); return; }
  await restart(id, now);
  await arm(id, now + s.everyMs, now);
  await dispatch(id);
}

/** Startup and install: every alarm again; each overdue install runs once, however many runs it missed. */
export async function catchUpOnce(now = Date.now()): Promise<string[]> {
  const fired: string[] = [];
  for (const [id, s] of Object.entries((await local.get('hySchedules')) ?? {})) {
    if (s.paused || s.nextAt === null) continue;
    if (s.nextAt <= now) { await fireOnce(id, now); fired.push(id); } else await arm(id, s.nextAt, now);
  }
  return fired;
}

export const onceHandlers: Handlers = {
  async HY_SCHEDULE(m) {
    const now = Date.now();
    const prev = (await local.get('hySchedules')) ?? {};
    const next: Record<string, HySchedule> = {};
    for (const w of m.wanted) {
      const p = prev[w.id];
      // Same interval and still running: keep its countdown. Otherwise count from the last run (or from now).
      const keep = p && !p.paused && !w.paused && p.everyMs === w.everyMs && p.nextAt !== null;
      const nextAt = w.paused ? null : keep ? p.nextAt : (p?.lastRunAt ?? now) + w.everyMs;
      next[w.id] = { everyMs: w.everyMs, paused: w.paused, ...(p?.lastRunAt !== undefined && { lastRunAt: p.lastRunAt }), nextAt };
    }
    await local.set('hySchedules', next);
    for (const a of await chrome.alarms.getAll()) {
      const id = a.name.slice(HY_ALARM.length);
      if (a.name.startsWith(HY_ALARM) && (!next[id] || next[id].paused)) await chrome.alarms.clear(a.name);
    }
    for (const [id, s] of Object.entries(next)) if (s.nextAt !== null) await arm(id, s.nextAt, now);
    return ok(undefined);
  },
  async HY_RAN(m) {
    const s = (await local.get('hySchedules'))?.[m.id];
    if (!s || s.paused) return ok(undefined);
    await restart(m.id, m.at);
    await arm(m.id, m.at + s.everyMs, Date.now());
    return ok(undefined);
  },
  async HY_LOCK(m) {
    let granted = false;
    await session.update('hyRunning', (all = {}) => {
      const now = Date.now();
      const held = Object.fromEntries(Object.entries(all).filter(([, v]) => now - v.at < HY_LOCK_TTL_MS));
      if (!m.on) {
        if (held[m.id]?.owner === m.owner) delete held[m.id];
        granted = true;
        return held;
      }
      if (held[m.id]) return held;
      granted = true;
      return { ...held, [m.id]: { owner: m.owner, at: now } };
    });
    return ok({ granted });
  },
  async HY_PUT(m) {
    const opts = m.key === 'once.ledger.v1' ? { sortBy: 'at' as const, max: LEDGER_MAX } : {};
    await local.update(m.key, (prev) => JSON.stringify(apply(parseRows(prev), m.delta, opts)));
    return ok(undefined);
  },
  async HY_SITE(m) {
    const { req } = m;
    if (req.t === 'HAS_SITE') return ok(await hasSite(req.url, ALLOW_LOCALHOST));
    return ok(await (req.render ? renderPage(req.url, ALLOW_LOCALHOST) : readPage(req.url, ALLOW_LOCALHOST)));
  },
};

export function initOnceAlarms(): void {
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name.startsWith(HY_ALARM)) void fireOnce(a.name.slice(HY_ALARM.length));
  });
  chrome.runtime.onStartup.addListener(() => void catchUpOnce());
  chrome.runtime.onInstalled.addListener(() => void catchUpOnce());
}
