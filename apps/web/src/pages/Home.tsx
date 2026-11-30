// Store home (PLAN §8.1): featured, trending, new, "no model most days", kinds and categories.
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CATEGORIES } from '@once/spec';
import { Button, EmptyState } from '@once/ui';
import { useDeps, useLoad } from '../context';
import { NO_MODEL_MIN, noModelShare } from '../search-filters';
import { Shelf, Status } from './common';

const KIND_LINKS = [
  { kind: 'watch', name: 'Watch', text: 'Check pages and tell you when something changes.' },
  { kind: 'transform', name: 'Transform', text: 'Turn what you are reading into notes, replies or events.' },
  { kind: 'act', name: 'Act', text: 'Click through sites for you, and ask before anything irreversible.' },
] as const;

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

export function SearchBox({ initial = '' }: { initial?: string }) {
  const navigate = useNavigate();
  const [q, setQ] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    navigate(q.trim() ? `/search?q=${encodeURIComponent(q.trim())}` : '/search');
  };
  return (
    <form role="search" className="web-search" onSubmit={submit}>
      <label htmlFor="home-q" className="once-sr-only">Search recipes</label>
      <input id="home-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Price alert, reply, reorder…" />
      <Button type="submit" variant="primary">Search</Button>
    </form>
  );
}

export function Home() {
  const { api } = useDeps();
  const [state, retry] = useLoad(() => api.home(), 'home');
  return (
    <>
      <section className="web-hero">
        <h1>Automations that run on your device</h1>
        <p>Small recipes for the pages you use every day. Most runs need no AI model at all, and anything irreversible asks you first.</p>
        <SearchBox />
      </section>
      <Status state={state} retry={retry}>
        {(s) => {
          if (![s.featured, s.top, s.trending, s.newest].some((l) => l.length)) {
            return <EmptyState title="No recipes yet">Nothing is published in this store yet. Locally, run the emulators and seed the store.</EmptyState>;
          }
          const noModel = s.top.filter((l) => noModelShare(l) >= NO_MODEL_MIN);
          return (
            <>
              <Shelf id="featured" title="Featured" listings={s.featured} />
              <Shelf id="trending" title="Trending this week" hint="Most verified runs in the last 7 days." listings={s.trending} />
              <Shelf id="new" title="New" listings={s.newest} />
              <Shelf id="nomodel" title="Runs with no model most days" hint="Measured: most runs use compiled rules, not AI." listings={noModel} />
              <section aria-labelledby="shelf-kinds">
                <h2 id="shelf-kinds">Browse by kind</h2>
                <ul className="web-kinds">
                  {KIND_LINKS.map((k) => (
                    <li key={k.kind}><Link to={`/search?kind=${k.kind}`}><strong>{k.name}</strong> <span>{k.text}</span></Link></li>
                  ))}
                </ul>
              </section>
              <section aria-labelledby="shelf-categories">
                <h2 id="shelf-categories">Categories</h2>
                <ul className="web-chips">
                  {CATEGORIES.map((c) => <li key={c}><Link to={`/search?category=${c}`}>{cap(c)}</Link></li>)}
                </ul>
              </section>
            </>
          );
        }}
      </Status>
    </>
  );
}
