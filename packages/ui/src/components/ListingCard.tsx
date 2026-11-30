import { useId } from 'react';
import type { Category, Level } from '@once/spec';
import { Badge } from './Badge';
import { LevelShare } from './LevelBadge';
import { PriceTag } from './PriceTag';
import { Stars, type RatingAggregate } from './Stars';

/** The listing fields a card needs (a subset of LLD §14.1 `listings/{id}`). */
export interface ListingSummary {
  id: string;
  title: string;
  description: string;
  authorName: string;
  kind: 'watch' | 'transform' | 'act';
  category: Category;
  price: { amount: number; currency: string };
  rating: RatingAggregate;
  badge?: { levelShare: Record<Level, number> };
}

const KIND_TEXT = { watch: 'Watch', transform: 'Transform', act: 'Act' } as const;

export function ListingCard({ listing, href }: { listing: ListingSummary; href: string }) {
  const titleId = useId();
  return (
    <article className="once-card once-listing" aria-labelledby={titleId}>
      <h3 className="once-listing__title" id={titleId}><a href={href}>{listing.title}</a></h3>
      <span className="once-muted">by {listing.authorName}</span>
      <p className="once-listing__desc">{listing.description}</p>
      <div className="once-row">
        <Badge tone="neutral">{KIND_TEXT[listing.kind]}</Badge>
        <PriceTag amount={listing.price.amount} currency={listing.price.currency} />
        <Stars rating={listing.rating} />
      </div>
      {listing.badge ? <LevelShare share={listing.badge.levelShare} /> : <span className="once-muted">Not measured yet</span>}
    </article>
  );
}
