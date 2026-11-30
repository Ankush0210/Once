// Shared pieces for the store, profile, settings and admin pages: async loading with a retry, the listing grid
// (hash-router links), shelves, and the "no store in this context" notice.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useHref } from 'react-router-dom';
import type { Result } from '@once/spec';
import type { Listing, StoreError } from '@once/store-client';
import { Button, EmptyState, ListingCard, Skeleton } from '@once/ui';
import { useServices, type StoreApi } from '../../state/services';
import { toSummary } from './listing-view';
import './store.css';

export type Loaded<T> = { status: 'loading' } | { status: 'ok'; value: T } | { status: 'error'; error: StoreError };

/** Runs `load` whenever `key` changes; the second value re-runs it (retry, reload after a write). */
export function useLoad<T>(load: () => Promise<Result<T, StoreError>>, key: string): [Loaded<T>, () => void] {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  const [n, setN] = useState(0);
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    void latest.current().then(
      (r) => { if (live) setState(r.ok ? { status: 'ok', value: r.value } : { status: 'error', error: r.error }); },
      (e: unknown) => { if (live) setState({ status: 'error', error: { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e) } }); },
    );
    return () => { live = false; };
  }, [key, n]);
  return [state, () => setN((x) => x + 1)];
}

/** Loading skeleton, an error with a retry, or the content. */
export function Status<T>({ state, retry, notFound, children }: {
  state: Loaded<T>;
  retry?: () => void;
  notFound?: string;
  children: (value: T) => ReactNode;
}) {
  if (state.status === 'loading') return <Skeleton lines={4} label="Loading" />;
  if (state.status === 'ok') return <>{children(state.value)}</>;
  if (notFound && state.error.code === 'NOT_FOUND') {
    return <EmptyState title={notFound} action={<Link to="/store">Back to the store</Link>} />;
  }
  return (
    <EmptyState title="Something went wrong" action={retry && <Button onClick={retry}>Try again</Button>}>
      {state.error.message}
    </EmptyState>
  );
}

/** The store, or null plus the reason this context has none (no Firebase handle). */
export function useStore(): { store: StoreApi | null; reason: string } {
  const { store, storeReason } = useServices();
  return { store, reason: storeReason ?? 'The store is not connected in this build.' };
}

export function NoStore({ reason }: { reason: string }) {
  return <EmptyState title="The store is unavailable">{reason}</EmptyState>;
}

/** Page frame: heading first, then either the store-backed body or the "unavailable" notice. */
export function StorePage({ title, children }: { title: ReactNode; children: (store: StoreApi) => ReactNode }) {
  const { store, reason } = useStore();
  return (
    <section className="sp-page st-page">
      {store ? children(store) : <><h1>{title}</h1><NoStore reason={reason} /></>}
    </section>
  );
}

function Card({ listing }: { listing: Listing }) {
  return <ListingCard listing={toSummary(listing)} href={useHref(`/store/l/${listing.id}`)} />;
}

export function ListingGrid({ listings }: { listings: Listing[] }) {
  return <div className="st-grid">{listings.map((l) => <Card key={l.id} listing={l} />)}</div>;
}

export function Shelf({ id, title, hint, listings }: { id: string; title: string; hint?: string; listings: Listing[] }) {
  if (!listings.length) return null;
  return (
    <section className="st-shelf" aria-labelledby={`shelf-${id}`} data-shelf={id}>
      <h2 id={`shelf-${id}`}>{title}</h2>
      {hint && <p className="once-muted">{hint}</p>}
      <ListingGrid listings={listings} />
    </section>
  );
}

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
