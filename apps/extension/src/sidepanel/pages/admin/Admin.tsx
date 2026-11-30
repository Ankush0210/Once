// Admin (card E11; role from users/{uid}.roles): the open reports queue, unpublish / restore listings, ban / unban
// users, resolve reports. Unpublish and ban confirm first. The server checks the role again (adminAction).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AdminActionRequest } from '@once/store-client';
import { Button, ConfirmDialog, EmptyState } from '@once/ui';
import { useServices, type StoreApi } from '../../state/services';
import { SignInGoogle, useAccount } from '../store/account';
import { Status, StorePage, useLoad } from '../store/common';
import { REASON_TEXT } from '../store/Listing';
import { formatDay } from '../store/listing-view';

/** Destructive actions confirm first. */
const CONFIRM: Partial<Record<AdminActionRequest['action'], string>> = { unpublish: 'Unpublish listing', ban: 'Ban user' };
const DONE: Record<AdminActionRequest['action'], string> = {
  unpublish: 'Unpublished', restore: 'Restored', ban: 'Banned', unban: 'Unbanned', resolveReport: 'Resolved report',
};

function AdminPanel({ store }: { store: StoreApi }) {
  const { toasts } = useServices();
  const [reports, reload] = useLoad(() => store.listReports('open'), 'reports');
  const [listingId, setListingId] = useState('');
  const [userId, setUserId] = useState('');
  const [pending, setPending] = useState<AdminActionRequest>();

  const run = async (req: AdminActionRequest) => {
    setPending(undefined);
    const r = await store.adminAction(req);
    if (r.ok) { toasts.show(`${DONE[req.action]}: ${req.target}`, { tone: 'success' }); reload(); }
    else toasts.show(`${req.action} ${req.target} failed: ${r.error.message}`, { tone: 'danger' });
  };
  const ask = (req: AdminActionRequest) => (CONFIRM[req.action] ? setPending(req) : void run(req));

  return (
    <>
      <section aria-labelledby="a-reports">
        <h2 id="a-reports">Open reports</h2>
        <Status state={reports} retry={reload}>
          {(list) => list.length === 0 ? <EmptyState title="No open reports" /> : (
            <ul className="st-reports">
              {list.map((r) => (
                <li key={r.id}>
                  <p><Link to={`/store/l/${r.recipeId}`}>{r.recipeId}</Link> · {REASON_TEXT[r.reason]} · <span className="once-muted">{formatDay(r.createdAt)}</span></p>
                  {r.text && <p>{r.text}</p>}
                  <div className="once-row">
                    <Button size="sm" variant="danger" onClick={() => ask({ action: 'unpublish', target: r.recipeId })}>Unpublish {r.recipeId}</Button>
                    <Button size="sm" onClick={() => ask({ action: 'resolveReport', target: r.id })}>Resolve</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Status>
      </section>
      <section aria-labelledby="a-listing">
        <h2 id="a-listing">Listing</h2>
        <div className="once-field">
          <label htmlFor="a-listing-id">Listing id</label>
          <input id="a-listing-id" type="text" value={listingId} onChange={(e) => setListingId(e.target.value.trim())} />
        </div>
        <div className="once-row">
          <Button variant="danger" disabled={!listingId} onClick={() => ask({ action: 'unpublish', target: listingId })}>Unpublish</Button>
          <Button disabled={!listingId} onClick={() => ask({ action: 'restore', target: listingId })}>Restore</Button>
        </div>
      </section>
      <section aria-labelledby="a-user">
        <h2 id="a-user">User</h2>
        <div className="once-field">
          <label htmlFor="a-user-id">User id</label>
          <input id="a-user-id" type="text" value={userId} onChange={(e) => setUserId(e.target.value.trim())} />
        </div>
        <div className="once-row">
          <Button variant="danger" disabled={!userId} onClick={() => ask({ action: 'ban', target: userId })}>Ban</Button>
          <Button disabled={!userId} onClick={() => ask({ action: 'unban', target: userId })}>Unban</Button>
        </div>
      </section>
      <ConfirmDialog
        open={!!pending} title={pending ? `${CONFIRM[pending.action]}?` : ''} confirmLabel={pending ? CONFIRM[pending.action] : 'Confirm'}
        onConfirm={() => { if (pending) void run(pending); }} onCancel={() => setPending(undefined)}
      >
        {pending && <p>{pending.action === 'ban' ? `User ${pending.target} can no longer publish or review.` : `${pending.target} disappears from the store and search until restored.`}</p>}
      </ConfirmDialog>
    </>
  );
}

function AdminBody({ store }: { store: StoreApi }) {
  const account = useAccount(store);
  return (
    <>
      <h1>Admin</h1>
      {account?.admin ? <AdminPanel store={store} /> : (
        <>
          <p className="st-notice">This view is for store admins only.</p>
          {!account?.google && <SignInGoogle store={store} why="Sign in with an admin Google account." />}
        </>
      )}
    </>
  );
}

export function Admin() {
  return <StorePage title="Admin">{(store) => <AdminBody store={store} />}</StorePage>;
}
