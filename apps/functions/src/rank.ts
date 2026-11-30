// rankListings (card C10, LLD §14.4), hourly: rebuilds the 7-day stats from daily docs and runMarks,
// then rankScore and trending7d per listing, and trusted / sellerEligible / stats per creator.
import { getAuth } from 'firebase-admin/auth';
import { logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { dayKey, EMPTY_STATS, type ListingStats } from '@once/store-client/types';
import { adminApp, db, REGION, Timestamp, type Firestore } from './lib/admin';
import { serverConfig } from './lib/config';

const DAY_MS = 86_400_000;
export const BAYES_C = 5;
export const BAYES_M = 3.5;

export interface RankInput {
  stats: ListingStats;
  rating: { count: number; sum: number };
  /** epoch ms */
  updatedAt: number;
}

/** LLD §14.4 rankScore. */
export function rankScore({ stats: s, rating, updatedAt }: RankInput, now: number): number {
  const bayesRating = (BAYES_C * BAYES_M + rating.sum) / (BAYES_C + rating.count);
  const success = s.success7d / Math.max(s.runs7d, 1);
  const localRuns = s.L0_7d + s.L1_7d;
  const local = localRuns / Math.max(localRuns + s.L2_7d, 1);
  const retention = Math.min(s.activeUsers7d / Math.max(s.installs, 1), 1);
  const popularity = Math.min(Math.log10(1 + s.installs) / 4, 1);
  const recency = Math.exp(-Math.max(now - updatedAt, 0) / DAY_MS / 30);
  const reportRate = s.reports / Math.max(s.installs, 1);
  return 0.3 * success + 0.2 * local + 0.2 * (bayesRating / 5) + 0.1 * retention + 0.1 * popularity + 0.1 * recency
    - 0.5 * Math.min(reportRate, 1);
}

export const trending = (s: Pick<ListingStats, 'runs7d' | 'success7d'>): number => s.runs7d * (s.success7d / Math.max(s.runs7d, 1));

export interface CreatorTotals { listings: number; installs: number; ratingAvg: number; reports: number }

export const isTrusted = (c: CreatorTotals): boolean =>
  c.listings >= 2 && c.installs >= 50 && c.ratingAvg >= 4.0 && c.reports / Math.max(c.installs, 1) < 0.02;

/** Google-linked and owns a free listing with enough verified runs (by other people) and passRate ≥ 0.8. */
export const isSellerEligible = (google: boolean, freeListings: { verifiedRuns: number; passRate: number }[], minRuns: number): boolean =>
  google && freeListings.some((l) => l.verifiedRuns >= minRuns && l.passRate >= 0.8);

type Counts = Pick<ListingStats, 'runs7d' | 'success7d' | 'L0_7d' | 'L1_7d' | 'L2_7d'>;

/** Sums daily docs into the 7-day counters. */
export function sevenDay(daily: (Record<string, unknown> | undefined)[]): Counts {
  const sum = (f: string) => daily.reduce((n, d) => n + (typeof d?.[f] === 'number' ? (d[f] as number) : 0), 0);
  return { runs7d: sum('runs'), success7d: sum('success'), L0_7d: sum('L0'), L1_7d: sum('L1'), L2_7d: sum('L2') };
}

export interface RankDeps {
  minVerifiedRuns: number;
  isGoogle(uid: string): Promise<boolean>;
  /** demoStore on the emulator only: a `demoSeller` grant survives the pass. */
  keepDemoSellers?: boolean;
}

export async function googleLinked(uid: string): Promise<boolean> {
  try {
    return (await getAuth(adminApp()).getUser(uid)).providerData.some((p) => p.providerId === 'google.com');
  } catch {
    return false;
  }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const millis = (v: unknown): number => (v instanceof Timestamp ? v.toMillis() : num(v));

/** One ranking pass. Reads every listing (fine at store sizes this hackathon will see). */
export async function rankAll(store: Firestore, now: number, deps: RankDeps): Promise<{ listings: number; users: number }> {
  const listings = (await store.collection('listings').get()).docs;
  const days = Array.from({ length: 7 }, (_, i) => dayKey(now - i * DAY_MS));

  const active = new Map<string, number>();
  const recent = await store.collection('runMarks').where('lastAt', '>=', Timestamp.fromMillis(now - 7 * DAY_MS)).get();
  for (const m of recent.docs) {
    const id = m.get('recipeId') as string;
    active.set(id, (active.get(id) ?? 0) + 1);
  }

  const writer = store.bulkWriter();
  const creators = new Map<string, CreatorTotals & { ratingCount: number; ratingSum: number; free: { verifiedRuns: number; passRate: number }[] }>();
  for (const l of listings) {
    const daily = await store.getAll(...days.map((d) => l.ref.collection('daily').doc(d)));
    const stats: ListingStats = {
      ...EMPTY_STATS,
      installs: num(l.get('stats.installs')),
      reports: num(l.get('stats.reports')),
      activeUsers7d: active.get(l.id) ?? 0,
      ...sevenDay(daily.map((d) => d.data())),
    };
    const rating = { count: num(l.get('rating.count')), sum: num(l.get('rating.sum')) };
    writer.update(l.ref, {
      'stats.activeUsers7d': stats.activeUsers7d, 'stats.runs7d': stats.runs7d, 'stats.success7d': stats.success7d,
      'stats.L0_7d': stats.L0_7d, 'stats.L1_7d': stats.L1_7d, 'stats.L2_7d': stats.L2_7d,
      rankScore: rankScore({ stats, rating, updatedAt: millis(l.get('updatedAt')) }, now),
      trending7d: trending(stats),
    });

    if (l.get('status') !== 'published') continue;
    const owner = l.get('ownerUid') as string;
    const c = creators.get(owner) ?? { listings: 0, installs: 0, ratingAvg: 0, reports: 0, ratingCount: 0, ratingSum: 0, free: [] };
    c.listings += 1;
    c.installs += stats.installs;
    c.reports += stats.reports;
    c.ratingCount += rating.count;
    c.ratingSum += rating.sum;
    const passRate = num(l.get('badge.passRate'));
    if (num(l.get('price.amount')) === 0 && passRate >= 0.8) {
      const marks = await store.collection('runMarks').where('recipeId', '==', l.id).get();
      // The owner's own runs don't verify anything.
      const verifiedRuns = marks.docs.filter((m) => m.get('uid') !== owner).reduce((n, m) => n + num(m.get('count')), 0);
      c.free.push({ verifiedRuns, passRate });
    }
    creators.set(owner, c);
  }

  const demoSeller = (u: { get(f: string): unknown }) => deps.keepDemoSellers === true && u.get('demoSeller') === true;
  const users = creators.size ? await store.getAll(...[...creators.keys()].map((uid) => store.collection('users').doc(uid))) : [];
  let updated = 0;
  for (const u of users) {
    const c = creators.get(u.id);
    if (!u.exists || !c) continue;
    c.ratingAvg = c.ratingCount ? c.ratingSum / c.ratingCount : 0;
    writer.update(u.ref, {
      trusted: isTrusted(c),
      sellerEligible: demoSeller(u) || isSellerEligible(await deps.isGoogle(u.id), c.free, deps.minVerifiedRuns),
      'stats.listings': c.listings, 'stats.installs': c.installs, 'stats.ratingAvg': c.ratingAvg,
    });
    updated += 1;
  }

  // Creators with no published listing left (all removed or unpublished) lose their flags.
  const flagged = await Promise.all([
    store.collection('users').where('trusted', '==', true).get(),
    store.collection('users').where('sellerEligible', '==', true).get(),
  ]);
  const cleared = new Set<string>();
  for (const u of flagged.flatMap((q) => q.docs)) {
    if (creators.has(u.id) || cleared.has(u.id)) continue;
    cleared.add(u.id);
    writer.update(u.ref, { trusted: false, sellerEligible: demoSeller(u), 'stats.listings': 0 });
    updated += 1;
  }
  await writer.close();
  return { listings: listings.length, users: updated };
}

export const rankListings = onSchedule({ schedule: 'every 60 minutes', timeZone: 'UTC', region: REGION }, async () => {
  const out = await rankAll(db(), Date.now(), { minVerifiedRuns: serverConfig().sellerMinVerifiedRuns, isGoogle: googleLinked });
  logger.info('rankListings done', out);
});
