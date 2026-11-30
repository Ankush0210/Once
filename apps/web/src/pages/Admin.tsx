// Admin (role from users/{uid}.roles): reports queue, unpublish/restore listings, ban/unban users.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AdminActionRequest } from '@once/store-client';
import { Button, ConfirmDialog, EmptyState, Toast } from '@once/ui';
import { useDeps, useLoad, useUser } from '../context';
import { SignInButton } from '../SignIn';
import { Status } from './common';

/** Destructive actions confirm first. */
const CONFIRM: Partial<Record<AdminActionRequest['action'], string>> = { unpublish: 'Unpublish listing', ban: 'Ban user' };

function AdminPanel() {
  const { api } = useDeps();
  const [reports, reload] = useLoad(() => api.reports(), 'reports');
  const [listingId, setListingId] = useState('');
  const [userId, setUserId] = useState('');
  const [pending, setPending] = useState<AdminActionRequest>();
  const [toast, setToast] = useState<{ tone: 'success' | 'danger'; text: string }>();

  const run = async (req: AdminActionRequest) => {
    setPending(undefined);
    const r = await api.admin(req);
    setToast(r.ok ? { tone: 'success', text: `Done: ${req.action} ${req.target}` } : { tone: 'danger', text: r.error.message });
    if (r.ok) reload();
  };
  const ask = (req: AdminActionRequest) => (CONFIRM[req.action] ? setPending(req) : void run(req));

  return (
    <>
      {toast && <Toast tone={toast.tone} onDismiss={() => setToast(undefined)}>{toast.text}</Toast>}
      <section aria-labelledby="a-reports">
        <h2 id="a-reports">Open reports</h2>
        <Status state={reports} retry={reload}>
          {(list) => list.length === 0 ? <EmptyState title="No open reports" /> : (
            <ul className="web-reports">
              {list.map((r) => (
                <li key={r.id}>
                  <p><Link to={`/l/${r.recipeId}`}>{r.recipeId}</Link> · {r.reason}</p>
                  <p>{r.text}</p>
                  <div className="once-row">
                    <Button size="sm" onClick={() => ask({ action: 'unpublish', target: r.recipeId })}>Unpublish {r.recipeId}</Button>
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
        onConfirm={() => pending && void run(pending)} onCancel={() => setPending(undefined)}
      >
        {pending && <p>{pending.action === 'ban' ? `User ${pending.target} can no longer publish or review.` : `${pending.target} disappears from the store until restored.`}</p>}
      </ConfirmDialog>
    </>
  );
}

export function Admin() {
  const user = useUser();
  return (
    <>
      <h1>Admin</h1>
      {user?.admin ? <AdminPanel /> : <p className="web-notice">Admins only. <SignInButton /></p>}
    </>
  );
}
