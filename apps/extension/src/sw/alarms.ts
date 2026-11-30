// Scheduler wiring (B8, LLD §11.5): one chrome.alarm per scheduled, enabled recipe ('recipe:<id>'). On an alarm
// the service worker sends a background RUN to the offscreen document (created on demand), stores lastRunAt and
// sets the next alarm. At startup every overdue schedule runs once (dueNow). Act recipes are scheduled only when
// the person turned "unattended" on; their tab opens in the minimized run window (drivers/dom-driver.ts).
import { dueNow, nextFireAt, type ScheduleState } from '@once/runtime';
import { ok } from '@once/spec';
import type { InstalledRecipe, ScheduleEntry } from '../shared/keys';
import type { Handlers } from '../shared/messages';
import { local } from '../shared/storage';
import { toOffscreen } from './router';

export const ALARM_PREFIX = 'recipe:';
/** Chrome fires alarms at most about every 30 s [VERIFY in S6]; never ask for sooner. */
export const CHROME_MIN_DELAY_MS = 30_000;

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Scheduled recipes that may run on their own now. */
export function schedulable(i: InstalledRecipe): boolean {
  if (!i.enabled || i.recipe.trigger.type !== 'schedule') return false;
  return i.recipe.kind !== 'act' || (i.unattended && i.recipe.permissions.includes('act.unattended'));
}

/** Recomputes every schedule and its alarm (install, enable, disable, startup, SCHEDULES_CHANGED). */
export async function syncAlarms(now = Date.now()): Promise<Record<string, ScheduleEntry>> {
  const installed = (await local.get('installed')) ?? {};
  const prev = (await local.get('schedules')) ?? {};
  const next: Record<string, ScheduleEntry> = {};
  for (const [id, inst] of Object.entries(installed)) {
    if (!schedulable(inst)) continue;
    const lastRunAt = prev[id]?.lastRunAt;
    const at = nextFireAt(inst.recipe.trigger, lastRunAt, now, tz());
    if (!Number.isFinite(at)) continue;
    next[id] = { ...(lastRunAt !== undefined ? { lastRunAt } : {}), nextAt: at };
  }
  await local.set('schedules', next);
  for (const a of await chrome.alarms.getAll()) {
    const id = a.name.slice(ALARM_PREFIX.length);
    if (a.name.startsWith(ALARM_PREFIX) && !next[id]) await chrome.alarms.clear(a.name);
  }
  for (const [id, s] of Object.entries(next)) {
    await chrome.alarms.create(ALARM_PREFIX + id, { when: Math.max(s.nextAt, now + CHROME_MIN_DELAY_MS) });
  }
  return next;
}

/** Runs one scheduled recipe in the background and sets its next alarm. Returns the run id, if it started. */
export async function fire(recipeId: string, now = Date.now()): Promise<string | undefined> {
  const inst = (await local.get('installed'))?.[recipeId];
  if (!inst || !schedulable(inst)) {
    await chrome.alarms.clear(ALARM_PREFIX + recipeId);
    return undefined;
  }
  const r = await toOffscreen({ t: 'RUN', recipeId, mode: 'background' });
  if (!r.ok) console.error(`[once] scheduled run of ${recipeId} did not start: ${r.error.message}`);
  const nextAt = nextFireAt(inst.recipe.trigger, now, now, tz());
  await local.update('schedules', (s = {}) => ({ ...s, [recipeId]: { lastRunAt: now, nextAt } }));
  if (Number.isFinite(nextAt)) await chrome.alarms.create(ALARM_PREFIX + recipeId, { when: Math.max(nextAt, now + CHROME_MIN_DELAY_MS) });
  return r.ok ? r.value.runId : undefined;
}

/** Startup: each overdue schedule runs once, however many runs it missed. */
export async function catchUp(now = Date.now()): Promise<string[]> {
  const schedules = await syncAlarms(now);
  const states: ScheduleState[] = Object.entries(schedules).map(([recipeId, s]) => ({ recipeId, ...s }));
  const started: string[] = [];
  for (const s of dueNow(states, now)) if (await fire(s.recipeId, now)) started.push(s.recipeId);
  return started;
}

export const alarmHandlers: Handlers = {
  async SCHEDULES_CHANGED() {
    await syncAlarms();
    return ok(undefined);
  },
};

export function initAlarms(): void {
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name.startsWith(ALARM_PREFIX)) void fire(a.name.slice(ALARM_PREFIX.length));
  });
  chrome.runtime.onStartup.addListener(() => void catchUp());
  chrome.runtime.onInstalled.addListener(() => void syncAlarms());
}
