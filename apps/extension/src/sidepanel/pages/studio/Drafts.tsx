// Studio home (card D6): the drafts list (newest first) and new drafts from a description, a recording or a
// remix of a store listing (copied with `parent` set, so publishing records the lineage). Drafts autosave in
// chrome.storage.local, so they survive closing the panel.
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Badge, Button, ConfirmDialog, EmptyState, Skeleton } from '@once/ui';
import { remixDraft } from '../store/remix';
import { useServices } from '../../state/services';
import { createDraft, deleteDraft, useDrafts, type StudioDraft } from '../../state/studio-drafts';
import { passRate } from '../../state/studio-test-runner';

const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** A listing id, or a store link that contains one (…/l/<id>). */
const listingIdFrom = (s: string) => /\/l\/([a-z0-9][a-z0-9-]{2,63})/.exec(s)?.[1] ?? s.trim();

function DraftRow({ id, d, onDelete }: { id: string; d: StudioDraft; onDelete: () => void }) {
  const r = d.lastReport;
  return (
    <li className="once-card" data-draft={id}>
      <h3><Link to={`/studio/${encodeURIComponent(id)}/build`}>{d.recipe.title}</Link></h3>
      <p className="once-muted">
        {d.recipe.kind} · {d.recipe.steps.length} steps · {d.testCases.length} test cases · changed {when(d.updatedAt)}
      </p>
      <div className="once-row">
        {d.parent && <Badge tone="info">Remix of {d.parent.id} {d.parent.version}</Badge>}
        {r && <Badge tone={passRate(r) >= 0.6 ? 'success' : 'warn'}>{r.pass} of {r.n} tests pass</Badge>}
      </div>
      <div className="once-row">
        <Link to={`/studio/${encodeURIComponent(id)}/edit`}>Edit</Link>
        <Link to={`/studio/${encodeURIComponent(id)}/tests`}>Tests</Link>
        <Button size="sm" variant="ghost" onClick={onDelete} aria-label={`Delete draft ${d.recipe.title}`}>Delete</Button>
      </div>
    </li>
  );
}

export function Drafts() {
  const drafts = useDrafts();
  const { store, storeReason, toasts } = useServices();
  const navigate = useNavigate();
  const [remixing, setRemixing] = useState(false);
  const [remixFrom, setRemixFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = async (source: 'describe' | 'record') => {
    const id = await createDraft({ source });
    navigate(`/studio/${encodeURIComponent(id)}/build`, { state: { focus: source } });
  };

  const remix = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!store) { setError(storeReason ?? 'The store is not connected.'); return; }
    const listingId = listingIdFrom(remixFrom);
    if (!listingId) { setError('Enter a listing id or store link.'); return; }
    setBusy(true);
    try {
      const v = await store.getVersion(listingId);
      if (!v.ok) { setError(`Could not load ${listingId}: ${v.error.message}`); return; }
      const id = await remixDraft(listingId, v.value);
      toasts.show(`Remix of ${v.value.recipe.title} saved as a draft.`, { tone: 'success' });
      navigate(`/studio/${encodeURIComponent(id)}/edit`);
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!removing) return;
    await deleteDraft(removing.id);
    toasts.show(`Deleted draft "${removing.title}".`);
    setRemoving(null);
  };

  return (
    <section className="sp-page" aria-labelledby="studio-title">
      <h1 id="studio-title">Studio</h1>
      <p className="once-muted">Make a recipe: describe it, record it once, or remix one from the store. Drafts stay on this computer until you publish.</p>
      <div className="once-row" role="group" aria-label="New draft">
        <Button variant="primary" onClick={() => void start('describe')}>Describe it</Button>
        <Button onClick={() => void start('record')}>Record it</Button>
        <Button onClick={() => setRemixing((x) => !x)} aria-expanded={remixing}>Remix from the store</Button>
      </div>
      {remixing && (
        <form onSubmit={(e) => void remix(e)} className="once-row" aria-label="Remix a listing">
          <div className="once-field">
            <label htmlFor="remix-from">Listing id or store link</label>
            <input id="remix-from" value={remixFrom} onChange={(e) => setRemixFrom(e.target.value)} placeholder="price-drop-alert" />
          </div>
          <Button type="submit" disabled={busy || !remixFrom.trim()}>Copy into a draft</Button>
          <span className="once-muted">Or open a listing in the <Link to="/store">store</Link> and choose Remix.</span>
        </form>
      )}
      {error && <p role="alert" className="once-field__error">{error}</p>}

      <h2>Drafts</h2>
      {drafts === null ? <Skeleton lines={3} label="Loading drafts" />
        : drafts.length === 0 ? <EmptyState title="No drafts yet">Start one above.</EmptyState>
          : <ul aria-label="Drafts" className="once-drafts">{drafts.map(({ id, draft }) => (
            <DraftRow key={id} id={id} d={draft} onDelete={() => setRemoving({ id, title: draft.recipe.title })} />
          ))}</ul>}

      <ConfirmDialog
        open={removing !== null} title="Delete this draft?" confirmLabel="Delete" cancelLabel="Keep it"
        onConfirm={() => void confirmDelete()} onCancel={() => setRemoving(null)}
      >
        &quot;{removing?.title}&quot; and its test cases are removed from this computer. Published listings are not affected.
      </ConfirmDialog>
    </section>
  );
}
