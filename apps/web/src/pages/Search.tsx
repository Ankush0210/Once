// Search with URL-synced filters (PLAN §8.1). Kind and category go to the query; the rest filter results.
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CATEGORIES, describePermission, PERMISSION_IDS } from '@once/spec';
import { Button, EmptyState } from '@once/ui';
import { useDeps, useLoad } from '../context';
import { applyFilters, KINDS, PRICES, readSearch, TRIGGERS, writeSearch, type SearchState } from '../search-filters';
import { ListingGrid, Status } from './common';

const TRIGGER_TEXT = { manual: 'When you run it', schedule: 'On a schedule', page_visit: 'When you open a page' } as const;
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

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

export function Search() {
  const { api } = useDeps();
  const [params, setParams] = useSearchParams();
  const s = readSearch(params);
  const [q, setQ] = useState(s.q);
  const [site, setSite] = useState(s.site ?? '');
  useEffect(() => setQ(s.q), [s.q]);
  useEffect(() => setSite(s.site ?? ''), [s.site]);
  const update = (next: Partial<SearchState>) => setParams(writeSearch({ ...s, ...next }));
  const [state, retry] = useLoad(
    () => api.search(s.q, { ...(s.kind && { kind: s.kind }), ...(s.category && { category: s.category }) }),
    `${s.q}|${s.kind}|${s.category}`,
  );
  const submit = (e: FormEvent) => { e.preventDefault(); update({ q: q.trim(), site: site.trim() || undefined }); };

  return (
    <>
      <h1>Search</h1>
      <form role="search" className="web-search" onSubmit={submit}>
        <label htmlFor="search-q" className="once-sr-only">Search recipes</label>
        <input id="search-q" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" variant="primary">Search</Button>
      </form>
      <fieldset className="web-filters">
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
    </>
  );
}
