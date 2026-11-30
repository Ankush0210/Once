// Scheduler logic (LLD §4.4), pure: the extension turns these times into chrome.alarms (§11.5).
import type { Recipe, Trigger } from '@once/spec';

const MINUTE = 60_000;
const DAY = 86_400_000;

// ---- Time zone math with Intl (no library) -------------------------------

interface Wall { y: number; m: number; d: number; h: number; min: number }

const formats = new Map<string, Intl.DateTimeFormat>();
function format(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formats.set(tz, f);
  }
  return f;
}

/** Wall-clock time in `tz` at instant `t`. */
function wall(t: number, tz: string): Wall & { s: number } {
  const p = Object.fromEntries(format(tz).formatToParts(t).map((x) => [x.type, Number(x.value)]));
  return { y: p.year!, m: p.month!, d: p.day!, h: p.hour! % 24, min: p.minute!, s: p.second! };
}

/** Offset of `tz` from UTC at instant `t`, in ms. */
function offset(t: number, tz: string): number {
  const w = wall(t, tz);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(t / 1000) * 1000;
}

/**
 * The instant of a wall-clock time in `tz`. In a DST gap (the time doesn't exist) it moves forward by the
 * gap; in an overlap (the time happens twice) it is the first occurrence.
 */
export function zonedTime(w: Wall, tz: string): number {
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.min);
  // The offsets a day before and after cover both sides of any DST change near this time.
  const tries = [asUtc - offset(asUtc - DAY, tz), asUtc - offset(asUtc + DAY, tz)];
  const exact = tries.filter((t) => { const x = wall(t, tz); return x.h === w.h && x.min === w.min && x.d === w.d && x.m === w.m; });
  return exact.length ? Math.min(...exact) : Math.max(...tries);
}

/** Calendar arithmetic on a local date (no time zone involved). */
function addDays(w: Wall, n: number): Wall {
  const t = new Date(Date.UTC(w.y, w.m - 1, w.d + n));
  return { ...w, y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
const weekday = (w: Wall) => new Date(Date.UTC(w.y, w.m - 1, w.d)).getUTCDay();
const hm = (at: string): [number, number] => at.split(':').map(Number) as [number, number];

/** The first local time "day + at" strictly after `after`, stepping by `next` from today. */
function firstAfter(after: number, tz: string, at: string, first: (today: Wall) => Wall, next: (w: Wall) => Wall): number {
  const [h, min] = hm(at);
  let w: Wall = { ...first(wall(after, tz)), h, min };
  for (let i = 0; i < 400; i++, w = next(w)) {
    const t = zonedTime(w, tz);
    if (t > after) return t;
  }
  throw new Error('nextFireAt: no time found');   // unreachable for valid triggers
}

/**
 * When a trigger should fire next. The result may be in the past (an overdue run): alarms fire it at once
 * and dueNow picks it up at startup, once. `every` fires right away on first install; daily, weekly and
 * monthly fire at the first matching time after the last run (or after now when there was none).
 * Manual and page_visit triggers never fire on a schedule (Infinity).
 */
export function nextFireAt(t: Trigger, lastRunAt: number | undefined, now: number, tz: string): number {
  if (t.type !== 'schedule') return Number.POSITIVE_INFINITY;
  if (t.every) return lastRunAt === undefined ? now : lastRunAt + t.every.minutes * MINUTE;
  const after = lastRunAt ?? now;
  if (t.dailyAt) return firstAfter(after, tz, t.dailyAt, (w) => w, (w) => addDays(w, 1));
  if (t.weekly) {
    const { day, at } = t.weekly;
    return firstAfter(after, tz, at, (w) => addDays(w, (day - weekday(w) + 7) % 7), (w) => addDays(w, 7));
  }
  if (t.monthly) {
    const { day, at } = t.monthly;
    const nextMonth = (w: Wall): Wall => (w.m === 12 ? { ...w, y: w.y + 1, m: 1 } : { ...w, m: w.m + 1 });
    // Day 1–28 by validator rule 10; a larger day is clamped to the month's last day, never spilled over.
    const onDay = (w: Wall): Wall => ({ ...w, d: Math.min(day, new Date(Date.UTC(w.y, w.m, 0)).getUTCDate()) });
    return firstAfter(after, tz, at, onDay, (w) => onDay(nextMonth(w)));
  }
  return Number.POSITIVE_INFINITY;
}

/** Storage key `schedules`, one entry per recipe. */
export interface ScheduleState { recipeId: string; nextAt: number; lastRunAt?: number; running?: boolean }

/** Schedules due now, each once however many runs it missed, oldest first. Running ones wait. */
export function dueNow(s: ScheduleState[], now: number): ScheduleState[] {
  return s.filter((x) => !x.running && x.nextAt <= now).sort((a, b) => a.nextAt - b.nextAt);
}

export interface RunSlot { recipeId: string; kind: Recipe['kind'] }

/**
 * Concurrency (LLD §4.4): one run at a time per recipe, and at most 2 runs at once, 1 act and 1 data
 * (watch or transform).
 */
export function canStart(running: RunSlot[], next: RunSlot): boolean {
  if (running.some((r) => r.recipeId === next.recipeId)) return false;
  const isAct = (k: Recipe['kind']) => k === 'act';
  return !running.some((r) => isAct(r.kind) === isAct(next.kind));
}
