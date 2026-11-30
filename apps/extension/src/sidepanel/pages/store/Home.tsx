// Store home (card E2, PLAN §8.1): featured (Remote Config), trending, new, "no model most days", browse by kind and
// by category; skeletons while loading and an empty state for an empty store.
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CATEGORIES, type Result } from '@once/spec';
import { REMOTE_DEFAULTS, type HomeShelves, type StoreError } from '@once/store-client';
import { Button, EmptyState } from '@once/ui';
import type { StoreApi } from '../../state/services';
import { ClassicNote, ONCE_STORE_HREF } from './classic';
import { cap, Shelf, Status, StorePage, useLoad } from './common';
import { NO_MODEL_MIN, noModelShare } from './search-filters';

export const SHELF_SIZE = 12;

const KIND_LINKS = [
  { kind: 'watch', name: 'Watch', text: 'Check pages and tell you when something changes.' },
  { kind: 'transform', name: 'Transform', text: 'Turn what you are reading into notes, replies or events.' },
  { kind: 'act', name: 'Act', text: 'Click through sites for you, and ask before anything irreversible.' },
] as const;

/** Featured ids from Remote Config (`featured_recipes`), or the built-in defaults when it can't load. */
export async function featuredIds(store: StoreApi): Promise<string[]> {
  try {
    const rc = await store.loadRemoteConfig();
    const ids: unknown = rc.values?.featured_recipes;
    return Array.isArray(ids) && ids.every((x) => typeof x === 'string') ? ids : REMOTE_DEFAULTS.featured_recipes;
  } catch {
    return REMOTE_DEFAULTS.featured_recipes;
  }
}

export async function loadHome(store: StoreApi): Promise<Result<HomeShelves, StoreError>> {
  return store.homeShelves(await featuredIds(store), SHELF_SIZE);
}

export function SearchBox({ id = 'home-q', initial = '' }: { id?: string; initial?: string }) {
  const navigate = useNavigate();
  const [q, setQ] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    navigate(q.trim() ? `/store/search?q=${encodeURIComponent(q.trim())}` : '/store/search');
  };
  return (
    <form role="search" className="st-search" onSubmit={submit}>
      <label htmlFor={id} className="once-sr-only">Search automations</label>
      <input id={id} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Price alert, reply, reorder…" />
      <Button type="submit" variant="primary">Search</Button>
    </form>
  );
}

function Shelves({ store }: { store: StoreApi }) {
  const [state, retry] = useLoad(() => loadHome(store), 'home');
  return (
    <Status state={state} retry={retry}>
      {(s) => {
        if (![s.featured, s.top, s.trending, s.newest].some((l) => l.length)) {
          return (
            <EmptyState title="No automations yet">
              Nothing is published in this store yet. Locally, start the emulators and run the seed script.
            </EmptyState>
          );
        }
        const noModel = s.top.filter((l) => noModelShare(l) >= NO_MODEL_MIN);
        return (
          <>
            <Shelf id="featured" title="Featured" listings={s.featured} />
            <Shelf id="trending" title="Trending this week" hint="Most verified runs in the last 7 days." listings={s.trending} />
            <Shelf id="new" title="New" listings={s.newest} />
            <Shelf id="nomodel" title="Runs with no model most days" hint="Measured: most runs use compiled rules, not AI." listings={noModel} />
          </>
        );
      }}
    </Status>
  );
}

export function Home() {
  return (
    <StorePage title="Store">
      {(store) => (
        <>
          <h1>Store</h1>
          <p className="once-muted">Small automations for the pages you use. Most runs need no AI model, and anything irreversible asks you first.</p>
          <ClassicNote href={ONCE_STORE_HREF} label="Open the store in Once" />
          <SearchBox />
          <Shelves store={store} />
          <section className="st-shelf" aria-labelledby="shelf-kinds" data-shelf="kinds">
            <h2 id="shelf-kinds">Browse by kind</h2>
            <ul className="st-kinds">
              {KIND_LINKS.map((k) => (
                <li key={k.kind}><Link to={`/store/search?kind=${k.kind}`}><strong>{k.name}</strong> <span>{k.text}</span></Link></li>
              ))}
            </ul>
          </section>
          <section className="st-shelf" aria-labelledby="shelf-categories" data-shelf="categories">
            <h2 id="shelf-categories">Categories</h2>
            <ul className="st-chips">
              {CATEGORIES.map((c) => <li key={c}><Link to={`/store/search?category=${c}`}>{cap(c)}</Link></li>)}
            </ul>
          </section>
        </>
      )}
    </StorePage>
  );
}
