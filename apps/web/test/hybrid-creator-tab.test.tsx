// @vitest-environment happy-dom
// Creator tab: what I published, its store counts and the test-mode sales the functions recorded.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { err, ok } from '@once/spec';
import type { CreatorSummary, ListingSummary } from '@once/store-client';
import { SALES_NOTE } from '@once/store-client/creator';
import { CreatorTab } from '../src/hybrid/components/CreatorTab';
import { fakeStore } from '../src/hybrid/store/fake';
import type { HybridStore, StoreUser } from '../src/hybrid/store/types';

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; });

const ME: StoreUser = { uid: 'me', name: 'Demo Creator', google: true, sellerEligible: true };

const row = (id: string, over: Partial<ListingSummary> = {}): ListingSummary => ({
  id, title: `Title ${id}`, status: 'published', price: { amount: 299, currency: 'USD' }, rating: { count: 2, sum: 9 },
  installs: 7, runs7d: 12, orders: 0, grossCents: 0, ...over,
});
/** What store-client creatorSummary returns: the totals are the sums of the rows. */
const summary = (listings: ListingSummary[]): CreatorSummary => {
  const sum = (k: 'installs' | 'runs7d' | 'orders' | 'grossCents') => listings.reduce((n, l) => n + l[k], 0);
  return { listings, totals: { installs: sum('installs'), runs7d: sum('runs7d'), orders: sum('orders'), grossCents: sum('grossCents') }, mode: 'test' };
};
const has = (...rows: ListingSummary[]) => async () => ok(summary(rows));

type Props = Partial<{ onView: (id: string) => void; onCreate: () => void; active: boolean }>;
function view(store: HybridStore | undefined, props: Props = {}) {
  return <CreatorTab store={store} active={props.active ?? true} onView={props.onView ?? (() => {})} onCreate={props.onCreate ?? (() => {})} />;
}
async function render(store: HybridStore | undefined, props: Props = {}) {
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root!.render(view(store, props)));
  return el;
}

const btn = (el: HTMLElement, name: string) => [...el.querySelectorAll('button')].filter((b) => b.textContent?.includes(name));

it('says so plainly when no store is connected', async () => {
  const el = await render(undefined);
  expect(el.textContent).toContain('The store is not connected here.');
});

it('asks for sign-in and loads nothing while signed out', async () => {
  const creatorSummary = vi.fn(has());
  const el = await render(fakeStore({ creatorSummary }));
  expect(el.textContent).toContain('Sign in to see what you have published.');
  expect(creatorSummary).not.toHaveBeenCalled();
});

it('asks an anonymous user to sign in with Google', async () => {
  const el = await render(fakeStore({}, { ...ME, google: false }));
  expect(el.textContent).toContain('Sign in to see what you have published.');
});

it('shows each listing with its store counts and test-mode sales', async () => {
  const onView = vi.fn();
  const store = fakeStore({
    creatorSummary: has(
      row('bill-due-date', { orders: 2, grossCents: 598 }),
      row('memo-cleaner', { title: 'Memo cleaner', price: { amount: 0, currency: 'USD' }, status: 'unlisted', installs: 3, runs7d: 0, rating: { count: 0, sum: 0 } }),
    ),
  }, ME);
  const el = await render(store, { onView });

  const rows = [...el.querySelectorAll('tbody tr')];
  expect(rows).toHaveLength(2);
  const first = rows[0]!.textContent!;
  expect(first).toContain('Title bill-due-date');
  expect(first).toContain('published');
  expect(first).toContain('$2.99');
  expect(first).toContain('7');
  expect(first).toContain('12');
  expect(first).toContain('4.5');
  expect(first).toContain('$5.98');
  const second = rows[1]!.textContent!;
  expect(second).toContain('unlisted');
  expect(second).toContain('Free');
  expect(second).toContain('No ratings yet');

  expect(el.textContent).toContain('Test mode: no real money moves');
  expect(el.textContent).toContain(SALES_NOTE);
  expect(el.textContent).toMatch(/2 listings · 10 installs · 12 runs in 7 days · 2 test-mode sales · \$5\.98 gross/);
  expect(el.textContent).not.toMatch(/%/);

  const views = btn(el, 'View in store');
  expect(views[0]!.disabled).toBe(false);
  expect(views[1]!.disabled).toBe(true);
  expect(second).toContain('Not in the store while unlisted');
  act(() => views[0]!.click());
  expect(onView).toHaveBeenCalledWith('bill-due-date');
});

it('goes back to sign-in after signing out', async () => {
  const el = await render(fakeStore({ creatorSummary: has(row('bill-due-date')) }, ME));
  expect(el.textContent).toContain('Signed in as Demo Creator');
  await act(async () => btn(el, 'Sign out')[0]!.click());
  expect(el.textContent).toContain('Sign in to see what you have published.');
  expect(el.querySelector('table')).toBeNull();
});

it('explains when selling is locked', async () => {
  const store = fakeStore({ creatorSummary: has(row('bill-due-date', { price: { amount: 0, currency: 'USD' } })) }, { ...ME, sellerEligible: false });
  const el = await render(store);
  expect(el.textContent).toContain('Selling unlocks after one of your free listings has enough verified runs and a pass rate of at least 80%.');
});

it('offers Create when nothing is published yet', async () => {
  const onCreate = vi.fn();
  const el = await render(fakeStore({ creatorSummary: has() }, ME), { onCreate });
  expect(el.textContent).toContain('You have not published anything yet.');
  act(() => btn(el, 'Create one with cloud')[0]!.click());
  expect(onCreate).toHaveBeenCalled();
});

it('shows an error and loads again on retry', async () => {
  const creatorSummary = vi.fn()
    .mockResolvedValueOnce(err({ code: 'UNAVAILABLE', message: 'offline' }))
    .mockResolvedValueOnce(ok(summary([row('bill-due-date')])));
  const el = await render(fakeStore({ creatorSummary }, ME));
  expect(el.querySelector('[role="alert"]')?.textContent).toContain('offline');
  await act(async () => btn(el, 'Retry')[0]!.click());
  expect(creatorSummary).toHaveBeenCalledTimes(2);
  expect(el.querySelectorAll('tbody tr')).toHaveLength(1);
});

it('loads again each time the tab is shown, and on Refresh, keeping the table while it loads', async () => {
  let rows: ListingSummary[] = [];
  const creatorSummary = vi.fn(async () => ok(summary(rows)));
  const store = fakeStore({ creatorSummary }, ME);
  const el = await render(store, { active: true });
  expect(el.textContent).toContain('You have not published anything yet.');
  // Published from Create while this panel stayed mounted but hidden: nothing loads while hidden.
  await act(async () => root!.render(view(store, { active: false })));
  rows = [row('bill-due-date', { installs: 0, runs7d: 0 })];
  expect(creatorSummary).toHaveBeenCalledTimes(1);
  await act(async () => root!.render(view(store, { active: true })));
  expect(creatorSummary).toHaveBeenCalledTimes(2);
  expect(el.querySelectorAll('tbody tr')).toHaveLength(1);
  // Someone installs it and runs it: Refresh shows the new counts.
  rows = [row('bill-due-date', { installs: 1, runs7d: 4 })];
  await act(async () => btn(el, 'Refresh')[0]!.click());
  expect(creatorSummary).toHaveBeenCalledTimes(3);
  expect(el.textContent).toMatch(/1 listing · 1 install · 4 runs in 7 days/);
});

it('names each number on narrow screens, where the header row is hidden', async () => {
  const el = await render(fakeStore({ creatorSummary: has(row('bill-due-date', { orders: 3, grossCents: 897 })) }, ME));
  const cells = [...el.querySelectorAll('tbody td[data-label]')].map((td) => [td.getAttribute('data-label'), td.textContent]);
  expect(cells).toEqual([
    ['Status', 'published'], ['Price', '$2.99'], ['Installs', '7'], ['Runs (7 days)', '12'], ['Rating', expect.stringContaining('4.5')],
    ['Test-mode sales', '3'], ['Test-mode gross', '$8.97'],
  ]);
  const css = readFileSync(resolve(import.meta.dirname, '../src/hybrid/hybrid.css'), 'utf8');
  expect(css).toMatch(/\.o-table--creator td\[data-label\]::before \{ content: attr\(data-label\)/);
});
