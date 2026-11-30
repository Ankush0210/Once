// "From creators": automations people published to the store. Every number here is a field of the listing doc
// (stats.installs, rating, badge), written only by Cloud Functions; nothing is computed or invented on this page.
import { Button, LevelShare, PriceTag, Stars } from '@once/ui';
import { CATEGORIES, type Category } from '@once/spec';
import type { Listing, ListOptions } from '@once/store-client';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { badgeText } from '../../listing-view';
import type { Install } from '../storage';
import type { HybridStore } from '../store/types';
import { OIcon } from './icons';

export const NOT_CONNECTED = 'The store is not connected here.';

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** The facts a listing carries, as labelled pairs; shared with the listing dialog. */
export function ListingFacts({ l }: { l: Listing }) {
  return (
    <dl className="o-kvs">
      <div className="o-kv"><dt>Price</dt><dd><PriceTag amount={l.price.amount} currency={l.price.currency} /></dd></div>
      <div className="o-kv"><dt>Runs</dt><dd>{l.badge ? <LevelShare share={l.badge.levelShare} /> : 'Not measured yet'}</dd></div>
      <div className="o-kv"><dt>Rating</dt><dd><Stars rating={l.rating} /></dd></div>
      <div className="o-kv"><dt>Installs</dt><dd>{l.stats.installs}</dd></div>
    </dl>
  );
}

export interface CreatorsShelfProps {
  store?: HybridStore | undefined;
  installs: Install[];
  onView: (id: string) => void;
  /** Go to this store install in My automations. */
  onManage?: ((inst: Install) => void) | undefined;
  /** False while the Store tab is hidden or a listing is open; shown again, it runs the same search again. */
  visible?: boolean;
}

type Load = { s: 'loading' } | { s: 'error'; message: string } | { s: 'done'; list: Listing[] };

export function CreatorsShelf({ store, installs, onView, onManage, visible = true }: CreatorsShelfProps) {
  const ids = useId();
  const [text, setText] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const [load, setLoad] = useState<Load>({ s: 'loading' });
  const last = useRef<{ q: string; c: Category | '' }>({ q: '', c: '' });
  const seq = useRef(0);

  /** `quiet` keeps the rows on screen while it loads, so a focused View button stays put. */
  const run = useCallback(async (q: string, c: Category | '', quiet = false) => {
    if (!store) return;
    last.current = { q, c };
    const n = ++seq.current;
    if (!quiet) setLoad({ s: 'loading' });
    const o: ListOptions = c ? { category: c } : {};
    const r = await store.search(q, o);
    if (n !== seq.current) return; // a newer search has started
    setLoad(r.ok ? { s: 'done', list: r.value } : { s: 'error', message: r.error.message });
  }, [store]);

  useEffect(() => { void run('', ''); }, [run]);
  // Shown again (tab opened, a listing closed): the last search again, so a new listing and new counts appear.
  const wasVisible = useRef(visible);
  useEffect(() => {
    const was = wasVisible.current;
    wasVisible.current = visible;
    if (visible && !was) void run(last.current.q, last.current.c, true);
  }, [visible, run]);

  const heading = <h2 id={`${ids}-h`} className="s-sec__t" tabIndex={-1} data-creators-heading>From creators</h2>;
  if (!store) return <section className="o-creators" aria-labelledby={`${ids}-h`}>{heading}<p className="once-muted">{NOT_CONNECTED}</p></section>;

  const submit = (e: FormEvent) => { e.preventDefault(); void run(text.trim(), category); };
  return (
    <section className="o-creators" aria-labelledby={`${ids}-h`}>
      {heading}
      <p className="s-sec__sub">Made by people on Once. Publish yours from Create with cloud.</p>
      <form className="o-creators__find" role="search" onSubmit={submit}>
        <div className="once-field">
          <label htmlFor={`${ids}-q`}>Search creators' automations</label>
          <input id={`${ids}-q`} type="search" className="o-input" value={text} maxLength={100} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="once-field">
          <label htmlFor={`${ids}-c`}>Category</label>
          <select
            id={`${ids}-c`} className="o-input" value={category}
            onChange={(e) => { const c = e.target.value as Category | ''; setCategory(c); void run(text.trim(), c); }}
          >
            <option value="">All</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{cap(c)}</option>)}
          </select>
        </div>
        <Button type="submit">Search</Button>
      </form>
      <div aria-live="polite">
        {load.s === 'loading' && <p className="once-muted">Loading the store…</p>}
        {load.s === 'error' && (
          <p className="o-error" role="alert">
            <OIcon name="alert" size={14} />Could not load the store: {load.message}{' '}
            <Button size="sm" onClick={() => void run(text.trim(), category)}>Try again</Button>
          </p>
        )}
        {load.s === 'done' && load.list.length === 0 && <p className="once-muted">No automations from creators match yet.</p>}
      </div>
      {load.s === 'done' && load.list.length > 0 && (
        <ol className="s-store o-store" aria-label="From creators">
          {load.list.map((l) => {
            const mine = installs.find((i) => i.listing?.id === l.id);
            return (
              <li key={l.id} className={`s-item o-store-row o-creator-row${mine ? ' o-store-row--installed' : ''}`}>
                <span className="o-kind">{l.kind}</span>
                <div className="s-item__main">
                  <h3 className="s-item__t o-creator-row__t">{l.title}</h3>
                  <p className="o-creator-row__by">by {l.authorName} · {cap(l.category)}</p>
                  <p className="s-item__d">{l.description}</p>
                </div>
                <div>
                  <ListingFacts l={l} />
                  {l.badge && <p className="once-muted o-creator-row__badge">{badgeText(l.badge)}</p>}
                </div>
                <div className="o-store-row__actions">
                  {mine && onManage ? (
                    <Button onClick={() => onManage(mine)} aria-label={`Installed · Manage ${l.title}`}><OIcon name="check" size={14} />Installed · Manage</Button>
                  ) : (
                    <Button variant="primary" onClick={() => onView(l.id)} aria-label={`View ${l.title}`} data-listing-view={l.id}>View <span aria-hidden="true">→</span></Button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
