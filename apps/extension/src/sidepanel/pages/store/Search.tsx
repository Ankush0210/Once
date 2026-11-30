// Search (card E3): query box, filters (kind, category, trigger, price, permission, site, no-model share) and a
// results grid. All state is in the URL, so back/forward and shared links keep it.
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CATEGORIES, describePermission, PERMISSION_IDS } from '@once/spec';
import { Button, EmptyState } from '@once/ui';
import type { StoreApi } from '../../state/services';
import { cap, ListingGrid, Status, StorePage, useLoad } from './common';
import { applyFilters, KINDS, PRICES, readSearch, TRIGGERS, writeSearch, type SearchState } from './search-filters';

const TRIGGER_TEXT = { manual: 'When you run it', schedule: 'On a schedule', page_visit: 'When you open a page' } as const;

function Select<T extends string>({ id, label, value, options, onChange }: {
  id: string; label: string; value: T | undefined; options: readonly { value: T; text: string }[]; onChange: (v: T | undefined) => void;
}) {
  return (
    <div className="once-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as T | undefined)}>
        <option value="">Any</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.text}</option>)}
      </select>
    </div>
  );
}

function Results({ store, s }: { store: StoreApi; s: SearchState }) {
  const [state, retry] = useLoad(
    () => store.searchListings(s.q, { ...(s.kind && { kind: s.kind }), ...(s.category && { category: s.category }) }),
    `${s.q}|${s.kind ?? ''}|${s.category ?? ''}`,
  );
  return (
    <section id="results" aria-labelledby="results-title">
      <h2 id="results-title" className="once-sr-only">Results</h2>
      <Status state={state} retry={retry}>
        {(list) => {
          const shown = applyFilters(list, s);
          return (
            <>
              <p id="result-count" aria-live="polite">{shown.length} result{shown.length === 1 ? '' : 's'}</p>
              {shown.length ? <ListingGrid listings={shown} /> : <EmptyState title="No matches">Try fewer words or clear a filter.</EmptyState>}
            </>
          );
        }}
      </Status>
    </section>
  );
}

function SearchBody({ store }: { store: StoreApi }) {
  const [params, setParams] = useSearchParams();
  const s = readSearch(params);
  const [q, setQ] = useState(s.q);
  const [site, setSite] = useState(s.site ?? '');
  useEffect(() => setQ(s.q), [s.q]);
  useEffect(() => setSite(s.site ?? ''), [s.site]);
  const update = (next: Partial<SearchState>) => setParams(writeSearch({ ...s, ...next }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const siteText = site.trim();
    update({ q: q.trim(), site: siteText || undefined });
  };

  return (
    <>
      <h1>Search</h1>
      <form role="search" className="st-search" onSubmit={submit}>
        <label htmlFor="search-q" className="once-sr-only">Search automations</label>
        <input id="search-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" variant="primary">Search</Button>
      </form>
      <fieldset className="st-filters">
        <legend>Filters</legend>
        <Select id="f-kind" label="Kind" value={s.kind} options={KINDS.map((k) => ({ value: k, text: cap(k) }))} onChange={(kind) => update({ kind })} />
        <Select id="f-category" label="Category" value={s.category} options={CATEGORIES.map((c) => ({ value: c, text: cap(c) }))} onChange={(category) => update({ category })} />
        <Select id="f-trigger" label="Trigger" value={s.trigger} options={TRIGGERS.map((t) => ({ value: t, text: TRIGGER_TEXT[t] }))} onChange={(trigger) => update({ trigger })} />
        <Select id="f-price" label="Price" value={s.price} options={PRICES.map((p) => ({ value: p, text: cap(p) }))} onChange={(price) => update({ price })} />
        <Select id="f-perm" label="Uses permission" value={s.perm} options={PERMISSION_IDS.map((p) => ({ value: p, text: describePermission(p) }))} onChange={(perm) => update({ perm })} />
        <form className="once-field" onSubmit={submit}>
          <label htmlFor="f-site">Site it acts on</label>
          <input id="f-site" type="text" value={site} onChange={(e) => setSite(e.target.value)} onBlur={() => site.trim() !== (s.site ?? '') && update({ site: site.trim() || undefined })} />
        </form>
        <label className="once-check">
          <input type="checkbox" checked={s.noModel} onChange={(e) => update({ noModel: e.target.checked })} />
          Runs with no model most days
        </label>
      </fieldset>
      <Results store={store} s={s} />
    </>
  );
}

export function Search() {
  return <StorePage title="Search">{(store) => <SearchBody store={store} />}</StorePage>;
}
