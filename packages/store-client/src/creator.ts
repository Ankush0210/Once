// What a creator sees about their own listings (PLAN §8.2): installs and runs from the store's counters, and the
// test-mode sales the functions recorded. PLAN §8.5 and LLD §14 define no platform fee, so sales are gross.
import { ok, type Result } from '@once/spec';
import { listDaily, listMyListings, listMyOrders, type StoreCtx } from './reads';
import type { Listing, StoreError } from './types';

export interface ListingSummary {
  id: string;
  title: string;
  status: Listing['status'];
  price: Listing['price'];
  rating: Listing['rating'];
  installs: number;
  runs7d: number;
  orders: number;
  grossCents: number;
}

export interface CreatorSummary {
  listings: ListingSummary[];
  totals: Pick<ListingSummary, 'installs' | 'runs7d' | 'orders' | 'grossCents'>;
  /** Every order is a test order: no money moves. */
  mode: 'test';
}

/** Shown wherever sales are: the same words in the Once app's Creator tab and the classic dashboard. */
export const SALES_NOTE = 'No platform fee is set in this version, and no money moves (test mode). Real payouts come later.';

const WEEK_DAYS = 7;

export async function creatorSummary(ctx: StoreCtx, now = Date.now()): Promise<Result<CreatorSummary, StoreError>> {
  const [mine, sales] = await Promise.all([listMyListings(ctx), listMyOrders(ctx, 'seller')]);
  if (!mine.ok) return mine;
  if (!sales.ok) return sales;
  // Daily docs move with every receipt; listing.stats.runs7d only when the hourly rank job runs.
  const daily = await Promise.all(mine.value.map((l) => listDaily(ctx, l.id, WEEK_DAYS, now)));
  const listings = mine.value.map((l, i): ListingSummary => {
    const d = daily[i]!;
    const own = sales.value.filter((o) => o.recipeId === l.id && o.mode === 'test');
    return {
      id: l.id, title: l.title, status: l.status, price: l.price, rating: l.rating,
      installs: l.stats.installs,
      runs7d: d.ok ? d.value.reduce((n, x) => n + x.runs, 0) : l.stats.runs7d,
      orders: own.length,
      grossCents: own.reduce((n, o) => n + o.amount, 0),
    };
  });
  const sum = (k: keyof CreatorSummary['totals']) => listings.reduce((n, l) => n + l[k], 0);
  return ok({ listings, totals: { installs: sum('installs'), runs7d: sum('runs7d'), orders: sum('orders'), grossCents: sum('grossCents') }, mode: 'test' });
}
