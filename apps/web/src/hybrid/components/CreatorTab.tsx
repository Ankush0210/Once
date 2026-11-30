// Creator tab: what I published and how it is doing. Every number is a count the Cloud Functions wrote to the store
// (store-client creatorSummary: runs from the daily docs every receipt moves); sales are test-mode orders only, shown
// gross because no platform fee is defined (SALES_NOTE).
import { Button, formatPrice, PriceTag, Stars } from '@once/ui';
import type { CreatorSummary, StoreError } from '@once/store-client';
import { SALES_NOTE } from '@once/store-client/creator';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { HybridStore, StoreUser } from '../store/types';
import { OIcon } from './icons';
import { StoreSignIn, useStoreUser } from './StoreSignIn';

export const SELL_LOCKED = 'Selling unlocks after one of your free listings has enough verified runs and a pass rate of at least 80%.';

export interface CreatorTabProps {
  store?: HybridStore | undefined;
  /** This tab is the one shown. Every panel stays mounted, so it loads again each time it is shown. */
  active?: boolean;
  onView(id: string): void;
  onCreate(): void;
}

type Load = { state: 'loading' } | { state: 'error'; error: StoreError } | { state: 'ready'; summary: CreatorSummary; refreshing?: boolean };

// Orders are always USD (OrderSchema), and formatPrice(0) reads "Free", which is wrong for money earned.
const gross = (cents: number) => (cents === 0 ? '$0.00' : formatPrice(cents));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const COLS = ['Title', 'Status', 'Price', 'Installs', 'Runs (7 days)', 'Rating', 'Test-mode sales', 'Test-mode gross'] as const;
/** On narrow screens the header row is hidden, so each cell shows its column's name (hybrid.css .o-table--creator). */
const cell = (i: number) => ({ role: 'cell', 'data-label': COLS[i] });

export function CreatorTab({ store, active = true, onView, onCreate }: CreatorTabProps) {
  const user = useStoreUser(store);
  if (!store) return <p className="o-small">The store is not connected here.</p>;
  if (!user?.google) return <StoreSignIn store={store} why="Sign in to see what you have published." />;
  return <MyListings store={store} user={user} active={active} onView={onView} onCreate={onCreate} />;
}

function MyListings({ store, user, active, onView, onCreate }: CreatorTabProps & { store: HybridStore; user: StoreUser }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  // Shown again: load again, so a publish, an install or a sale made since then appears.
  const wasActive = useRef(active);
  useEffect(() => {
    const was = wasActive.current;
    wasActive.current = active;
    if (active && !was) refresh();
  }, [active, refresh]);

  useEffect(() => {
    let live = true;
    // A reload keeps the table on screen; only a first load (or one after an error) says "Loading".
    setLoad((l) => (l.state === 'ready' ? { ...l, refreshing: true } : { state: 'loading' }));
    void store.creatorSummary().then((r) => {
      if (live) setLoad(r.ok ? { state: 'ready', summary: r.value } : { state: 'error', error: r.error });
    });
    return () => { live = false; };
  }, [store, user.uid, attempt]);

  const selling = <p className="o-small">{user.sellerEligible ? 'Selling is on: you can set a price when you publish.' : SELL_LOCKED}</p>;

  if (load.state === 'loading') return <p role="status" className="o-small">Loading your listings…</p>;
  if (load.state === 'error') {
    return (
      <div>
        <p role="alert" className="o-error"><OIcon name="alert" size={14} />Could not load your listings: {load.error.message}</p>
        <Button onClick={refresh}>Retry</Button>
      </div>
    );
  }
  const refreshButton = (
    <Button size="sm" variant="ghost" onClick={refresh} disabled={load.refreshing}>{load.refreshing ? 'Refreshing…' : 'Refresh'}</Button>
  );
  const { listings, totals } = load.summary;
  if (listings.length === 0) {
    return (
      <div>
        <p>You have not published anything yet.</p>
        <div className="once-row">
          <Button variant="primary" onClick={onCreate}>Create one with cloud <span aria-hidden="true">→</span></Button>
          {refreshButton}
        </div>
        {selling}
      </div>
    );
  }

  return (
    <div>
      <StoreSignIn store={store} />
      <div className="o-testmode" role="note">
        <p><strong>Test mode: no real money moves.</strong></p>
        <p className="o-small">{SALES_NOTE}</p>
      </div>
      <p className="o-small">Counts below are from the store. Runs are the run receipts people&apos;s devices sent in the last 7 days.</p>
      <div className="o-table-wrap" tabIndex={0} role="region" aria-label="My listings">
        <table className="o-table o-table--creator" role="table">
          <thead role="rowgroup">
            <tr role="row">
              {COLS.map((h) => <th key={h} scope="col" role="columnheader">{h}</th>)}
              <th scope="col" role="columnheader"><span className="once-sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {listings.map((l) => {
              const published = l.status === 'published';
              return (
                <tr key={l.id} role="row">
                  <td role="cell" className="o-td-name">{l.title}</td>
                  <td {...cell(1)}>{l.status}</td>
                  <td {...cell(2)}><PriceTag amount={l.price.amount} currency={l.price.currency} /></td>
                  <td {...cell(3)} className="o-td-num">{l.installs}</td>
                  <td {...cell(4)} className="o-td-num">{l.runs7d}</td>
                  <td {...cell(5)}><Stars rating={l.rating} /></td>
                  <td {...cell(6)} className="o-td-num">{l.orders}</td>
                  <td {...cell(7)} className="o-td-num">{gross(l.grossCents)}</td>
                  <td role="cell" className="o-td-actions">
                    <Button size="sm" disabled={!published} onClick={() => onView(l.id)} aria-label={`View ${l.title} in store`}>View in store</Button>
                    {!published && <p className="o-small">Not in the store while {l.status}.</p>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="o-creator__totals">
        From the store: {plural(listings.length, 'listing', 'listings')} · {plural(totals.installs, 'install', 'installs')} · {plural(totals.runs7d, 'run', 'runs')} in 7 days · {plural(totals.orders, 'test-mode sale', 'test-mode sales')} · {gross(totals.grossCents)} gross (test mode)
      </p>
      {refreshButton}
      {selling}
    </div>
  );
}
