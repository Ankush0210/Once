// The Once app's schedules in the extension (ScheduleHost): the service worker keeps one chrome.alarm per install
// (sw/once.ts) and runs it in the background, also with the panel closed. The panel only says what is wanted, shows
// the countdowns, and runs "Run now" itself, with the same lock a background run takes.
import type { ScheduleInfo } from '@hybrid/components/MyAutomations';
import type { ScheduleHost } from '@hybrid/platform/types';
import type { HySchedule } from '../shared/keys';
import { send } from '../shared/messages';
import { local, session } from '../shared/storage';

/** A lock held longer than this belongs to a run that died with its context. */
export const LOCK_TTL_MS = 5 * 60_000;

export function locks(owner: 'panel' | 'offscreen') {
  return {
    async lock(id: string): Promise<boolean> {
      const r = await send('sw', { t: 'HY_LOCK', id, owner, on: true });
      return r.ok && r.value.granted;
    },
    async unlock(id: string): Promise<void> {
      await send('sw', { t: 'HY_LOCK', id, owner, on: false });
    },
  };
}

type Running = Record<string, { at: number }>;

export function extensionSchedules(task: (id: string) => Promise<void>, now = Date.now): ScheduleHost {
  let sent = '';
  let sched: Record<string, HySchedule> = {};
  let running: Running = {};
  let info: Record<string, ScheduleInfo> = {};
  const subs = new Set<() => void>();
  const recompute = () => {
    info = Object.fromEntries(Object.entries(sched).map(([id, s]): [string, ScheduleInfo] => [
      id, { nextAt: s.paused ? null : s.nextAt, running: now() - (running[id]?.at ?? -Infinity) < LOCK_TTL_MS },
    ]));
    for (const f of [...subs]) f();
  };
  const onChanged = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && 'hySchedules' in c) { sched = (c.hySchedules!.newValue as typeof sched | undefined) ?? {}; recompute(); }
    if (area === 'session' && 'hyRunning' in c) { running = (c.hyRunning!.newValue as Running | undefined) ?? {}; recompute(); }
  };
  // Listening only while someone subscribes: React's StrictMode stops and then reuses a host in development.
  const attach = () => {
    chrome.storage.onChanged.addListener(onChanged);
    void Promise.all([local.get('hySchedules'), session.get('hyRunning')]).then(([s, r]) => { sched = s ?? {}; running = r ?? {}; recompute(); }, () => {});
  };
  const detach = () => chrome.storage.onChanged.removeListener(onChanged);
  const { lock, unlock } = locks('panel');

  return {
    sync(wanted) {
      const s = JSON.stringify(wanted);
      if (s === sent) return;
      sent = s;
      void send('sw', { t: 'HY_SCHEDULE', wanted }).then((r) => { if (!r.ok) { sent = ''; console.warn(`[once] schedules: ${r.error.message}`); } });
    },
    async runNow(id) {
      // Running somewhere already (a background run): this click is ignored, as on the web page.
      if (!await lock(id)) return;
      try {
        await task(id);
      } finally {
        await unlock(id);
        void send('sw', { t: 'HY_RAN', id, at: now() });
      }
    },
    info: () => info,
    subscribe(f) {
      if (subs.size === 0) attach();
      subs.add(f);
      return () => { if (subs.delete(f) && subs.size === 0) detach(); };
    },
    stop() { if (subs.size) detach(); subs.clear(); },
  };
}
