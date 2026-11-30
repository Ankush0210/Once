import { Icon } from './icons';

/** Listing `rating` aggregate (LLD §14.1). */
export interface RatingAggregate { count: number; sum: number }

export const averageRating = (r: RatingAggregate): number => (r.count > 0 ? r.sum / r.count : 0);

export function Stars({ rating }: { rating: RatingAggregate }) {
  if (rating.count <= 0) return <span className="once-stars__text">No ratings yet</span>;
  const avg = Math.round(averageRating(rating) * 10) / 10;
  const full = Math.round(avg);
  const label = `${avg.toFixed(1)} out of 5 stars, ${rating.count} rating${rating.count === 1 ? '' : 's'}`;
  return (
    <span className="once-stars" role="img" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => <Icon key={n} name="star" filled={n <= full} />)}
      <span className="once-stars__text">{avg.toFixed(1)} ({rating.count})</span>
    </span>
  );
}
