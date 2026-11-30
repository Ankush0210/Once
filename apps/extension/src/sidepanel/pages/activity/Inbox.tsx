// Inbox (E9, PLAN §10, LLD §11.7 #/inbox): approvals for paused unattended runs, repair requests, sign-in needed,
// queued steps and runs waiting for on-device AI. Decisions go through B9's actOnInbox; when the network comes back,
// offline-queued runs are retried.
import { useEffect, useState } from 'react';
import { Badge, Button, EmptyState, Skeleton } from '@once/ui';
import { actOnInbox, retryOffline, type InboxDecision } from '../../../run/inbox-actions';
import type { InboxItem } from '../../../shared/inbox';
import { useServices } from '../../state/services';
import { when } from '../install/install-flow';
import { useInstalled, useLocalKey } from '../library/installed';
import { actionsFor, inboxDeps, KIND_TEXT, syncActionBadge } from './inbox-ui';
import '../library/lib.css';

const HANDLED_SHOWN = 20;

export function Inbox() {
  const services = useServices();
  const { toasts, screens } = services;
  const inbox = useLocalKey('inbox');
  const installed = useInstalled();
  const [busy, setBusy] = useState<string>();
  const [shots, setShots] = useState<Record<string, string | null>>({});
  const items = [...(inbox.value ?? [])].reverse();
  const open = items.filter((x) => x.status === 'open');
  const handled = items.filter((x) => x.status !== 'open').slice(0, HANDLED_SHOWN);

  useEffect(() => { void syncActionBadge(open.length); }, [open.length]);

  useEffect(() => {
    const onOnline = () => {
      void retryOffline(inboxDeps(services)).then((ids) => {
        if (ids.length) toasts.show(`Back online: running ${ids.length} waiting automation${ids.length === 1 ? '' : 's'} again`, { tone: 'info' });
      });
    };
    addEventListener('online', onOnline);
    return () => removeEventListener('online', onOnline);
  }, [services, toasts]);

  const decide = async (item: InboxItem, decision: InboxDecision) => {
    setBusy(item.id);
    try {
      const r = await actOnInbox(item, decision, inboxDeps(services));
      toasts.show(r.ok ? cap(r.value) : r.error.message, { tone: r.ok ? 'success' : 'danger' });
    } finally {
      setBusy(undefined);
    }
  };

  const showShot = async (item: InboxItem) => {
    const img = item.screenshotId ? await screens?.get(item.screenshotId) : undefined;
    setShots((s) => ({ ...s, [item.id]: img ? `data:${img.mime};base64,${img.data}` : null }));
  };

  const titleOf = (item: InboxItem) => installed.value?.[item.recipeId]?.recipe.title ?? item.recipeId;
  const expired = (item: InboxItem) => item.expiresAt !== undefined && item.expiresAt < Date.now();

  const card = (item: InboxItem, actions: boolean) => (
    <li key={item.id} className="lib-item" data-inbox={item.id} data-kind={item.kind}>
      <p className="once-row lib-meta"><Badge tone={item.kind === 'approval' ? 'warn' : 'neutral'}>{KIND_TEXT[item.kind]}</Badge> {titleOf(item)} · {when(item.at)}</p>
      <h2>{item.title}</h2>
      {item.body && <p>{item.body}</p>}
      {item.expiresAt !== undefined && item.status === 'open' && (
        <p className="lib-meta">{expired(item) ? 'This request has expired; approving now will not continue the run.' : `Waits until ${when(item.expiresAt)}.`}</p>
      )}
      {item.screenshotId && screens && (shots[item.id] === undefined
        ? <p><Button size="sm" variant="ghost" onClick={() => void showShot(item)}>Show screenshot</Button></p>
        : shots[item.id] === null ? <p className="lib-meta">The screenshot is no longer stored.</p>
          : <figure className="once-shot"><img src={shots[item.id]!} alt={`The page when ${titleOf(item)} stopped`} /></figure>)}
      {actions ? (
        <p className="once-row">
          {actionsFor(item).map((a) => (
            <Button key={a.decision} size="sm" variant={a.primary ? 'primary' : 'secondary'} disabled={busy === item.id}
              onClick={() => void decide(item, a.decision)}>{a.label}</Button>
          ))}
        </p>
      ) : <p className="lib-meta">{item.status === 'done' ? 'Done' : 'Dismissed'}</p>}
    </li>
  );

  return (
    <section className="sp-page lib-page">
      <h1>Inbox</h1>
      {!inbox.loaded ? <Skeleton lines={3} label="Loading" />
        : open.length === 0 ? <EmptyState title="Nothing needs you">Approvals, repairs and sign-in requests show up here.</EmptyState>
          : <ul className="lib-list" aria-label="Needs you">{open.map((x) => card(x, true))}</ul>}
      {handled.length > 0 && (
        <details>
          <summary>Handled ({handled.length})</summary>
          <ul className="lib-list">{handled.map((x) => card(x, false))}</ul>
        </details>
      )}
    </section>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
