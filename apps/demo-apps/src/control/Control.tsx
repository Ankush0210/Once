// /demo/control: layout switch, reset, "require sign-in", and the fetch-based demo pages' state.
// Query params (?layout=v2, ?reset=1, ?requireSignIn=1) apply the same settings, for test harnesses.
// ?pages=http://localhost:5173 drives the demo pages of another local server (the Once page's), which keeps its own state.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BASE, useDemo } from '../demo-context';
import { defaultState, type Layout } from '../state';
import { ALL_DEMO_PAGE_NAMES, DEFAULT_DEMO_PAGE_STATE, MAX_NEW_POSTS, type DemoPageState } from '../../server/pages';

const DROP_PRICE = 18.99;
const MEDIA = [
  { file: 'receipt-mossgate-cafe.png', label: 'Receipt photo (Mossgate Cafe)' },
  { file: 'bill-riverbend-water.png', label: 'Bill photo (Riverbend Utilities)' },
];

/** Only another local dev server; anything else falls back to this server's own pages. */
export function pagesOriginOf(param: string | null): string {
  return param && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(param) ? param : '';
}

async function postPagesState(stateUrl: string, patch: Partial<DemoPageState> | { reset: true }): Promise<DemoPageState> {
  const res = await fetch(stateUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  if (!res.ok) throw new Error(`demo pages state: ${res.status}`);
  return (await res.json()) as DemoPageState;
}

export function Control() {
  const { layout, state, setLayout, update } = useDemo();
  const [params] = useSearchParams();
  const [pagesOrigin] = useState(() => pagesOriginOf(params.get('pages')));
  const stateUrl = `${pagesOrigin}/demo-pages/__state`;
  const [pages, setPages] = useState<DemoPageState | null>(null);
  const [message, setMessage] = useState('');

  const pagesCall = (p: Promise<DemoPageState>) =>
    p.then(setPages).catch(() => setMessage(`Demo pages state is not reachable${pagesOrigin ? ` on ${pagesOrigin}` : ' from this server'}.`));

  const chooseLayout = (l: Layout) => {
    setLayout(l);
    void pagesCall(postPagesState(stateUrl, { layout: l }));
    setMessage(`Layout set to ${l}.`);
  };
  const reset = () => {
    update(() => defaultState());
    void pagesCall(postPagesState(stateUrl, { reset: true }));
    setMessage('Demo data reset.');
  };
  const setRequireSignIn = (on: boolean) => update((s) => ({ ...s, requireSignIn: on, signedIn: false }));
  const setPrice = (price: number) => {
    void pagesCall(postPagesState(stateUrl, { price }));
    setMessage(`Kettle price set to $${price.toFixed(2)}.`);
  };
  const setNewPosts = (newPosts: number) => {
    void pagesCall(postPagesState(stateUrl, { newPosts }));
    setMessage(newPosts ? `${newPosts} new post${newPosts === 1 ? '' : 's'} on the notice board.` : 'Notice board back to its first posts.');
  };

  useEffect(() => {
    const l = params.get('layout');
    if (l === 'v1' || l === 'v2') chooseLayout(l);
    if (params.get('reset') === '1') reset();
    const r = params.get('requireSignIn');
    if (r === '0' || r === '1') setRequireSignIn(r === '1');
    if (!l && params.get('reset') !== '1') {
      void pagesCall(fetch(stateUrl).then((res) => (res.ok ? (res.json() as Promise<DemoPageState>) : Promise.reject(new Error()))));
    }
    // Runs once on load: query params are a one-shot instruction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main id="control" className="app control">
      <h1>Demo control</h1>
      <p><Link to="/">All demo apps</Link></p>

      <fieldset>
        <legend>Layout (apps and demo pages)</legend>
        {(['v1', 'v2'] as const).map((l) => (
          <label key={l}>
            <input type="radio" name="layout" value={l} checked={layout === l} onChange={() => chooseLayout(l)} /> {l}
          </label>
        ))}
      </fieldset>

      <fieldset>
        <legend>Demo Portal</legend>
        <label>
          <input type="checkbox" name="requireSignIn" checked={state.requireSignIn} onChange={(e) => setRequireSignIn(e.target.checked)} /> Require sign-in
        </label>
      </fieldset>

      <fieldset>
        <legend>Demo pages{pagesOrigin ? ` on ${pagesOrigin}` : ''}</legend>
        {pages ? (
          <>
            <label>
              <input type="checkbox" name="resultsPosted" checked={pages.resultsPosted}
                onChange={(e) => void pagesCall(postPagesState(stateUrl, { resultsPosted: e.target.checked }))} /> Results posted
            </label>
            <label>
              <input type="checkbox" name="inStock" checked={pages.inStock}
                onChange={(e) => void pagesCall(postPagesState(stateUrl, { inStock: e.target.checked }))} /> Kettle in stock
            </label>
            <label>
              Kettle price{' '}
              <input type="number" name="price" min="0" step="0.01" defaultValue={pages.price} key={pages.price}
                onBlur={(e) => {
                  const price = Number(e.target.value);
                  if (Number.isFinite(price) && price >= 0 && price !== pages.price) void pagesCall(postPagesState(stateUrl, { price }));
                }} />
            </label>
            <p>
              <button type="button" onClick={() => setPrice(DROP_PRICE)}>Drop price to ${DROP_PRICE.toFixed(2)}</button>{' '}
              <button type="button" onClick={() => setPrice(DEFAULT_DEMO_PAGE_STATE.price)}>Price back to ${DEFAULT_DEMO_PAGE_STATE.price.toFixed(2)}</button>
            </p>
            <p>
              Notice board: <output name="newPosts">{pages.newPosts ?? 0}</output> of {MAX_NEW_POSTS} new posts{' '}
              <button type="button" disabled={(pages.newPosts ?? 0) >= MAX_NEW_POSTS} onClick={() => setNewPosts((pages.newPosts ?? 0) + 1)}>Add a post</button>{' '}
              <button type="button" disabled={!pages.newPosts} onClick={() => setNewPosts(0)}>Clear new posts</button>
            </p>
            <p>
              Pages: {ALL_DEMO_PAGE_NAMES.map((p) => (
                <a key={p} href={`${pagesOrigin}/demo-pages/${p}`}>{p} </a>
              ))}
            </p>
          </>
        ) : <p>Loading demo pages state...</p>}
      </fieldset>

      <fieldset>
        <legend>Demo photos (invented)</legend>
        {MEDIA.map((m) => (
          <p key={m.file}><a href={`${BASE}/media/${m.file}`} download>{m.label}</a></p>
        ))}
      </fieldset>

      <button type="button" onClick={reset}>Reset demo data</button>
      <p role="status">{message}</p>
    </main>
  );
}
