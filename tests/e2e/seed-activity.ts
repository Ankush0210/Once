// Seeds store activity into the emulator (global-setup runs it after `pnpm seed`, as a tsx process because the
// rank job's module imports JSON): `pnpm seed` publishes listings but no usage, so every published seeded listing
// gets `listings/{id}/daily/{yyyymmdd}` docs (what reportRun would have counted) for the last two weeks plus one older
// doc outside the dashboard's 30 days, and then the fields the hourly rankListings job derives from them (7-day stats,
// trending7d, rankScore), computed with that job's own functions.
//
//   pnpm exec tsx tests/e2e/seed-activity.ts      (emulators running and seeded)
import { pathToFileURL } from 'node:url';
import { rankScore, sevenDay, trending } from '../../apps/functions/src/rank';
import { ACTIVITY_DAYS, dailyCounts, OLD_DAY } from './fixtures/activity';
import { dayKey, getDoc, listIds, setDoc } from './fixtures/store';

const DAY_MS = 86_400_000;
const num = (v: unknown): number => (typeof v === 'number' ? v : 0);

/**
 * Writes the daily docs and the ranking fields for every published seeded listing (listings that specs create, with
 * ids starting "e2e-", stay without activity); returns the ids it touched.
 */
export async function seedActivity(now = Date.now()): Promise<string[]> {
  const ids = (await listIds('listings')).filter((id) => !id.startsWith('e2e-')).sort();
  const touched: string[] = [];
  for (const [i, id] of ids.entries()) {
    const l = await getDoc<{ status: string; stats?: Record<string, number>; rating?: { count: number; sum: number }; updatedAt?: number }>(`listings/${id}`);
    if (l?.status !== 'published') continue;
    const days = [...Array.from({ length: ACTIVITY_DAYS }, (_, d) => d), OLD_DAY];
    const daily = days.map((d) => ({ d, counts: dailyCounts(i, d) }));
    for (const { d, counts } of daily) await setDoc(`listings/${id}/daily/${dayKey(d, now)}`, { ...counts });
    const week = sevenDay(daily.filter(({ d }) => d < 7).map(({ counts }) => ({ ...counts })));
    const stats = {
      ...(l.stats ?? {}), ...week,
      installs: daily.reduce((n, { counts }) => n + counts.installs, 0),
      activeUsers7d: i + 2,
      reports: num(l.stats?.reports),
    };
    const rating = l.rating ?? { count: 0, sum: 0 };
    await setDoc(`listings/${id}`, {
      stats,
      trending7d: trending(week),
      rankScore: rankScore({ stats: stats as Parameters<typeof rankScore>[0]['stats'], rating, updatedAt: l.updatedAt ?? now - DAY_MS }, now),
    });
    touched.push(id);
  }
  return touched;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  seedActivity().then(
    (ids) => {
      console.log(`activity seeded for ${ids.length} listings: ${ids.join(', ')}`);
      process.exit(ids.length ? 0 : 1);
    },
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
