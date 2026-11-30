import type { ReactNode } from 'react';
import { Button, EmptyState, ListingCard, Skeleton } from '@once/ui';
import type { Listing } from '@once/store-client';
import type { Loaded } from '../context';
import { toSummary } from '../listing-view';

export function ListingGrid({ listings }: { listings: Listing[] }) {
  return (
    <div className="web-grid">
      {listings.map((l) => <ListingCard key={l.id} listing={toSummary(l)} href={`/l/${l.id}`} />)}
    </div>
  );
}

export function Shelf({ id, title, hint, listings }: { id: string; title: string; hint?: string; listings: Listing[] }) {
  if (!listings.length) return null;
  return (
    <section className="web-shelf" aria-labelledby={`shelf-${id}`}>
      <h2 id={`shelf-${id}`}>{title}</h2>
      {hint && <p className="once-muted">{hint}</p>}
      <ListingGrid listings={listings} />
    </section>
  );
}

/** Loading skeleton, or an error with a retry, or the content. */
export function Status<T>({ state, retry, notFound, children }: {
  state: Loaded<T>;
  retry?: () => void;
  notFound?: string;
  children: (value: T) => ReactNode;
}) {
  if (state.status === 'loading') return <Skeleton lines={4} label="Loading" />;
  if (state.status === 'ok') return <>{children(state.value)}</>;
  if (notFound && state.error.code === 'NOT_FOUND') return <EmptyState title={notFound} action={<a href="/">Back to the store</a>} />;
  return (
    <EmptyState title="Something went wrong" action={retry && <Button onClick={retry}>Try again</Button>}>
      {state.error.message}
    </EmptyState>
  );
}
