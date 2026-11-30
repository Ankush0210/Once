// Plain-words helpers for listing pages and cards.
import type { Trigger } from '@once/spec';
import type { ListingSummary } from '@once/ui';
import type { Badge, Listing } from '@once/store-client';

export const toSummary = (l: Listing): ListingSummary => ({
  id: l.id, title: l.title, description: l.description, authorName: l.authorName, kind: l.kind, category: l.category,
  price: l.price, rating: l.rating, ...(l.badge ? { badge: { levelShare: l.badge.levelShare } } : {}),
});

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function triggerText(t: Trigger): string {
  if (t.type === 'manual') return 'When you run it';
  if (t.type === 'page_visit') return `When you open ${t.urlPatterns.join(', ')}`;
  if (t.every) return `Every ${t.every.minutes} minutes`;
  if (t.dailyAt) return `Every day at ${t.dailyAt}`;
  if (t.weekly) return `Every ${DAYS[t.weekly.day]} at ${t.weekly.at}`;
  if (t.monthly) return `Day ${t.monthly.day} of every month at ${t.monthly.at}`;
  return 'On a schedule';
}

export function setupCostText(l: Pick<Listing, 'setupCost'>): string {
  const n = l.setupCost?.L2Calls ?? 0;
  return n > 0 ? `Setup may use up to ${n} cloud AI call${n === 1 ? '' : 's'}, once, with your consent.` : 'Setup runs on this device.';
}

export const formatDay = (at: number): string =>
  new Date(at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

export function badgeText(b: Badge): string {
  const text = `Passed ${Math.round(b.passRate * 100)}% of ${b.n} tests with ${b.model} on ${formatDay(b.measuredAt)}.`;
  return b.stale ? `${text} Stale: a recent re-test scored lower.` : text;
}
