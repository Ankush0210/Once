import { describe, expect, it } from 'vitest';
import type { Trigger } from '@once/spec';
import { canStart, dueNow, nextFireAt, zonedTime, type ScheduleState } from '../src/scheduler';

const NY = 'America/New_York';
const BERLIN = 'Europe/Berlin';
const iso = (t: number) => new Date(t).toISOString();
const at = (s: string) => Date.parse(s);
const sched = (t: Omit<Extract<Trigger, { type: 'schedule' }>, 'type'>): Trigger => ({ type: 'schedule', ...t }) as Trigger;

describe('zonedTime', () => {
  it('converts a wall-clock time in a zone to an instant', () => {
    expect(iso(zonedTime({ y: 2026, m: 1, d: 15, h: 9, min: 0 }, NY))).toBe('2026-01-15T14:00:00.000Z');   // EST
    expect(iso(zonedTime({ y: 2026, m: 7, d: 15, h: 9, min: 0 }, NY))).toBe('2026-07-15T13:00:00.000Z');   // EDT
    expect(iso(zonedTime({ y: 2026, m: 7, d: 15, h: 9, min: 0 }, 'UTC'))).toBe('2026-07-15T09:00:00.000Z');
    expect(iso(zonedTime({ y: 2026, m: 7, d: 15, h: 9, min: 0 }, 'Asia/Kolkata'))).toBe('2026-07-15T03:30:00.000Z');
  });

  it('moves a time inside the spring-forward gap forward, and picks the first of a repeated hour', () => {
    // 2026-03-08 02:30 does not exist in New York (02:00 → 03:00).
    expect(iso(zonedTime({ y: 2026, m: 3, d: 8, h: 2, min: 30 }, NY))).toBe('2026-03-08T07:30:00.000Z');   // 03:30 EDT
    // 2026-11-01 01:30 happens twice; the first is EDT (UTC-4).
    expect(iso(zonedTime({ y: 2026, m: 11, d: 1, h: 1, min: 30 }, NY))).toBe('2026-11-01T05:30:00.000Z');
  });
});

describe('nextFireAt', () => {
  it('manual and page_visit triggers never fire on a schedule', () => {
    expect(nextFireAt({ type: 'manual' }, undefined, 0, 'UTC')).toBe(Infinity);
    expect(nextFireAt({ type: 'page_visit', urlPatterns: ['https://shop.example.org/*'] } as Trigger, undefined, 0, 'UTC')).toBe(Infinity);
  });

  it('every: right away on first install, then every N minutes after the last run', () => {
    const t = sched({ every: { minutes: 30 } });
    const now = at('2026-11-28T10:00:00Z');
    expect(nextFireAt(t, undefined, now, NY)).toBe(now);
    expect(iso(nextFireAt(t, at('2026-11-28T09:50:00Z'), now, NY))).toBe('2026-11-28T10:20:00.000Z');
    expect(nextFireAt(t, at('2026-11-28T08:00:00Z'), now, NY)).toBeLessThan(now);   // overdue: fires once now
  });

  it('daily: today when the time is still ahead, else tomorrow, in the zone', () => {
    const t = sched({ dailyAt: '09:00' });
    expect(iso(nextFireAt(t, undefined, at('2026-11-28T13:00:00Z'), NY))).toBe('2026-11-28T14:00:00.000Z');   // 08:00 EST → 09:00
    expect(iso(nextFireAt(t, undefined, at('2026-11-28T14:00:00Z'), NY))).toBe('2026-11-29T14:00:00.000Z');   // exactly 09:00 → tomorrow
    expect(iso(nextFireAt(t, at('2026-11-28T14:00:05Z'), at('2026-11-28T20:00:00Z'), NY))).toBe('2026-11-29T14:00:00.000Z');
  });

  it('daily keeps the wall-clock time across both DST changes', () => {
    const t = sched({ dailyAt: '09:00' });
    // Last run Sat 7 Mar 09:00 EST; next is Sun 8 Mar 09:00 EDT, 23 h later.
    const spring = nextFireAt(t, at('2026-03-07T14:00:00Z'), at('2026-03-07T15:00:00Z'), NY);
    expect(iso(spring)).toBe('2026-03-08T13:00:00.000Z');
    expect(spring - at('2026-03-07T14:00:00Z')).toBe(23 * 3_600_000);
    // Fall back: Sat 31 Oct 09:00 EDT → Sun 1 Nov 09:00 EST, 25 h later.
    const fall = nextFireAt(t, at('2026-10-31T13:00:00Z'), at('2026-10-31T14:00:00Z'), NY);
    expect(iso(fall)).toBe('2026-11-01T14:00:00.000Z');
    // A daily time inside the gap runs at the first valid minute after it.
    expect(iso(nextFireAt(sched({ dailyAt: '02:30' }), at('2026-03-07T07:30:00Z'), at('2026-03-07T08:00:00Z'), NY))).toBe('2026-03-08T07:30:00.000Z');
    // Europe changes on a different date (29 Mar 2026).
    expect(iso(nextFireAt(t, at('2026-03-28T08:00:00Z'), at('2026-03-28T09:00:00Z'), BERLIN))).toBe('2026-03-29T07:00:00.000Z');
  });

  it('weekly: the next matching weekday and time', () => {
    const t = sched({ weekly: { day: 1, at: '08:30' } });   // Mondays
    // Sat 28 Nov 2026 → Mon 30 Nov.
    expect(iso(nextFireAt(t, undefined, at('2026-11-28T12:00:00Z'), 'UTC'))).toBe('2026-11-30T08:30:00.000Z');
    // Monday before the time → same day; after it → next Monday.
    expect(iso(nextFireAt(t, undefined, at('2026-11-30T08:00:00Z'), 'UTC'))).toBe('2026-11-30T08:30:00.000Z');
    expect(iso(nextFireAt(t, undefined, at('2026-11-30T09:00:00Z'), 'UTC'))).toBe('2026-12-07T08:30:00.000Z');
    // The weekday is the zone's: Monday 08:30 in Kolkata is Monday 03:00 UTC.
    expect(iso(nextFireAt(t, undefined, at('2026-11-29T23:00:00Z'), 'Asia/Kolkata'))).toBe('2026-11-30T03:00:00.000Z');
  });

  it('weekly: a missed week fires once (overdue), then moves on from that run', () => {
    const t = sched({ weekly: { day: 1, at: '08:30' } });
    const lastRun = at('2026-11-02T08:30:00Z');   // three weeks ago
    const now = at('2026-11-28T12:00:00Z');
    const next = nextFireAt(t, lastRun, now, 'UTC');
    expect(iso(next)).toBe('2026-11-09T08:30:00.000Z');
    expect(next).toBeLessThan(now);
    const s: ScheduleState[] = [{ recipeId: 'weekly', nextAt: next, lastRunAt: lastRun }];
    expect(dueNow(s, now)).toHaveLength(1);   // once, not three times
    expect(iso(nextFireAt(t, now, now, 'UTC'))).toBe('2026-11-30T08:30:00.000Z');
  });

  it('monthly: the day this month or next, across month and year ends', () => {
    const t = sched({ monthly: { day: 28, at: '10:00' } });
    expect(iso(nextFireAt(t, undefined, at('2026-02-10T00:00:00Z'), 'UTC'))).toBe('2026-02-28T10:00:00.000Z');
    expect(iso(nextFireAt(t, at('2026-01-28T10:00:00Z'), at('2026-01-28T11:00:00Z'), 'UTC'))).toBe('2026-02-28T10:00:00.000Z');
    expect(iso(nextFireAt(t, at('2026-12-28T10:00:00Z'), at('2026-12-28T11:00:00Z'), 'UTC'))).toBe('2027-01-28T10:00:00.000Z');
    const first = sched({ monthly: { day: 1, at: '00:15' } });
    expect(iso(nextFireAt(first, undefined, at('2026-12-31T23:59:00Z'), 'UTC'))).toBe('2027-01-01T00:15:00.000Z');
    // Midnight local in Berlin on the 1st is still the previous month in UTC.
    expect(iso(nextFireAt(sched({ monthly: { day: 1, at: '00:30' } }), undefined, at('2026-11-15T00:00:00Z'), BERLIN))).toBe('2026-11-30T23:30:00.000Z');
  });

  it('monthly: a day past the month end is clamped to the last day', () => {
    const t = sched({ monthly: { day: 31, at: '10:00' } });   // rejected by the validator; still never spills over
    expect(iso(nextFireAt(t, at('2026-01-31T10:00:00Z'), at('2026-01-31T11:00:00Z'), 'UTC'))).toBe('2026-02-28T10:00:00.000Z');
    expect(iso(nextFireAt(t, at('2026-02-28T10:00:00Z'), at('2026-02-28T11:00:00Z'), 'UTC'))).toBe('2026-03-31T10:00:00.000Z');
  });
});

describe('dueNow', () => {
  const now = at('2026-11-28T12:00:00Z');

  it('returns overdue schedules once each, oldest first, skipping running and future ones', () => {
    const s: ScheduleState[] = [
      { recipeId: 'b', nextAt: now - 1000 },
      { recipeId: 'future', nextAt: now + 1 },
      { recipeId: 'a', nextAt: now - 7 * 86_400_000 },   // missed for a week
      { recipeId: 'busy', nextAt: now - 5, running: true },
      { recipeId: 'exact', nextAt: now },
    ];
    expect(dueNow(s, now).map((x) => x.recipeId)).toEqual(['a', 'b', 'exact']);
  });

  it('never-scheduled (Infinity) recipes are never due', () => {
    expect(dueNow([{ recipeId: 'manual', nextAt: Infinity }], now)).toEqual([]);
  });
});

describe('canStart', () => {
  it('allows one run per recipe and at most one act plus one data run', () => {
    expect(canStart([], { recipeId: 'a', kind: 'watch' })).toBe(true);
    expect(canStart([{ recipeId: 'a', kind: 'watch' }], { recipeId: 'a', kind: 'watch' })).toBe(false);
    expect(canStart([{ recipeId: 'a', kind: 'watch' }], { recipeId: 'b', kind: 'transform' })).toBe(false);
    expect(canStart([{ recipeId: 'a', kind: 'watch' }], { recipeId: 'c', kind: 'act' })).toBe(true);
    expect(canStart([{ recipeId: 'c', kind: 'act' }], { recipeId: 'd', kind: 'act' })).toBe(false);
    expect(canStart([{ recipeId: 'a', kind: 'watch' }, { recipeId: 'c', kind: 'act' }], { recipeId: 'e', kind: 'watch' })).toBe(false);
    expect(canStart([{ recipeId: 'c', kind: 'act' }], { recipeId: 'c', kind: 'act' })).toBe(false);
  });
});
