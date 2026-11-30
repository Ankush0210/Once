// The web page's schedules: one in-tab timer per runnable install (scheduler.ts), in step with its interval and
// paused flag. Runs happen only while this tab is open.
import type { ScheduleInfo } from '../components/MyAutomations';
import { createScheduler, type Scheduler } from '../scheduler';
import type { Install } from '../storage';
import type { ScheduleHost } from './types';

/** "Every N minutes" field, at least one minute (2 when unset). */
export const everyMs = (inst: Install): number => Math.max(1, Number(inst.fields.every) || 2) * 60_000;

export function webSchedules(task: (id: string) => Promise<void>): ScheduleHost {
  const map = new Map<string, { s: Scheduler; ms: number }>();
  const listeners = new Set<() => void>();
  const changed = () => { for (const f of listeners) f(); };
  return {
    sync(wanted) {
      for (const [id, { s }] of map) if (!wanted.some((w) => w.id === id)) { s.stop(); map.delete(id); }
      for (const w of wanted) {
        const have = map.get(w.id);
        if (!have) {
          map.set(w.id, { ms: w.everyMs, s: createScheduler({ intervalMs: w.everyMs, paused: w.paused, task: () => task(w.id), onChange: changed }) });
          continue;
        }
        if (have.ms !== w.everyMs) { have.s.setInterval(w.everyMs); have.ms = w.everyMs; }
        if (w.paused && !have.s.isPaused()) have.s.pause();
        if (!w.paused && have.s.isPaused()) have.s.resume();
      }
      changed();
    },
    runNow: (id) => map.get(id)?.s.runNow() ?? Promise.resolve(),
    info: () => Object.fromEntries([...map].map(([id, { s }]): [string, ScheduleInfo] => [id, { nextAt: s.nextAt(), running: s.isRunning() }])),
    subscribe(f) { listeners.add(f); return () => { listeners.delete(f); }; },
    stop() { for (const { s } of map.values()) s.stop(); map.clear(); listeners.clear(); },
  };
}
