import { describe, expect, it } from 'vitest';
import { createQuotaStore, isoWeek, localDay, type QuotaLimits, type QuotaState } from '../src/index';

const limits: QuotaLimits = { userDailyCloud: 2, setupPerInstall: 3, healPerInstallWeek: 1, creatorDailyBuild: 2, trustedCreatorDailyBuild: 4 };
const at = (s: string) => new Date(s).getTime();   // local time

function clock(start: string) {
  let t = at(start);
  return { now: () => t, set: (s: string) => { t = at(s); } };
}

describe('quota store', () => {
  it('allows run calls up to the daily limit and resets at local midnight', async () => {
    const c = clock('2026-11-28T10:00:00');
    const q = createQuotaStore({ limits: () => limits, now: c.now });
    expect(await q.remaining('run')).toBe(2);
    await q.spend('run');
    await q.spend('run');
    expect(await q.allow('run')).toBe(false);
    expect(await q.remaining('run')).toBe(0);
    c.set('2026-11-28T23:59:59');
    expect(await q.allow('run')).toBe(false);
    c.set('2026-11-29T00:00:00');
    expect(await q.allow('run')).toBe(true);
    expect(await q.remaining('run')).toBe(2);
  });

  it('counts setup per install, without reset', async () => {
    const c = clock('2026-11-28T10:00:00');
    const q = createQuotaStore({ limits: () => limits, now: c.now });
    for (let i = 0; i < 3; i++) await q.spend('setup', { installId: 'a' });
    expect(await q.allow('setup', { installId: 'a' })).toBe(false);
    expect(await q.allow('setup', { installId: 'b' })).toBe(true);
    c.set('2026-12-30T10:00:00');
    expect(await q.allow('setup', { installId: 'a' })).toBe(false);
  });

  it('counts heal per install per ISO week', async () => {
    const c = clock('2026-11-29T10:00:00');   // Sunday, ISO week 48
    const q = createQuotaStore({ limits: () => limits, now: c.now });
    await q.spend('heal', { installId: 'a' });
    expect(await q.allow('heal', { installId: 'a' })).toBe(false);
    expect(await q.allow('heal', { installId: 'b' })).toBe(true);
    c.set('2026-11-30T09:00:00');            // Monday, week 49
    expect(await q.allow('heal', { installId: 'a' })).toBe(true);
    await q.spend('heal', { installId: 'a' });
    expect(await q.remaining('heal', { installId: 'a' })).toBe(0);
  });

  it('uses the trusted creator build limit when asked', async () => {
    const q = createQuotaStore({ limits: () => limits, now: () => at('2026-11-28T10:00:00') });
    await q.spend('build');
    await q.spend('build');
    expect(await q.allow('build')).toBe(false);
    expect(await q.allow('build', { trusted: true })).toBe(true);
    expect(await q.remaining('build', { trusted: true })).toBe(2);
  });

  it('reads limits live, so a Remote Config change applies at once', async () => {
    let l = limits;
    const q = createQuotaStore({ limits: () => l, now: () => at('2026-11-28T10:00:00') });
    await q.spend('run');
    l = { ...limits, userDailyCloud: 1 };
    expect(await q.allow('run')).toBe(false);
  });

  it('persists through load/save in the storage shape and never loses concurrent spends', async () => {
    let saved: QuotaState | undefined = { day: '2026-11-28', run: 1, setup: { a: 1 }, heal: {}, build: 0 };
    const q = createQuotaStore({
      limits: () => ({ ...limits, userDailyCloud: 100 }),
      now: () => at('2026-11-28T10:00:00'),
      load: async () => (saved ? structuredClone(saved) : undefined),
      save: async (s) => { await new Promise((r) => setTimeout(r, 1)); saved = structuredClone(s); },
    });
    await Promise.all(Array.from({ length: 10 }, () => q.spend('run')));
    await q.spend('heal', { installId: 'a' });
    expect(saved).toEqual({ day: '2026-11-28', run: 11, setup: { a: 1 }, heal: { a: { week: '2026-W48', n: 1 } }, build: 0 });
  });

  it('localDay and isoWeek use local dates and ISO rules', () => {
    expect(localDay(at('2026-01-05T00:30:00'))).toBe('2026-01-05');
    expect(isoWeek(at('2026-01-01T12:00:00'))).toBe('2026-W01');   // Thursday
    expect(isoWeek(at('2027-01-01T12:00:00'))).toBe('2026-W53');   // Friday, belongs to 2026's last week
    expect(isoWeek(at('2024-12-30T12:00:00'))).toBe('2025-W01');   // Monday
    expect(isoWeek(at('2026-11-30T12:00:00'))).toBe('2026-W49');
  });
});
