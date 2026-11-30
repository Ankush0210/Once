// Listing page: every section in PLAN §8.1.
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { REPORT_REASONS, type Listing as ListingDoc, type Review } from '@once/store-client';
import {
  Badge, Button, Dialog, LevelShare, PermissionList, PriceTag, Provenance, StepDiagram, Stars, Toast, diagramSteps,
} from '@once/ui';
import { useDeps, useLoad } from '../context';
import type { ListingDetail } from '../api';
import { badgeText, formatDay, setupCostText, triggerText } from '../listing-view';
import { Status } from './common';

const REASON_TEXT: Record<(typeof REPORT_REASONS)[number], string> = {
  harmful: 'Unsafe or harmful', deceptive: 'Misleading', impersonation: 'Pretends to be someone else', adult: 'Adult content',
  spam: 'Spam', brand: 'Uses a brand it does not own', broken: 'Broken', other: 'Other (copied, something else)',
};

function ReportDialog({ recipeId, open, onClose }: { recipeId: string; open: boolean; onClose: (sent: boolean) => void }) {
  const { api } = useDeps();
  const [reason, setReason] = useState<(typeof REPORT_REASONS)[number]>('broken');
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string>();
  const send = async () => {
    const r = await api.report({ recipeId, reason, text: details.slice(0, 1000) });
    if (r.ok) onClose(true);
    else setError(r.error.message);
  };
  return (
    <Dialog
      open={open} title="Report this listing" onClose={() => onClose(false)}
      description="Tell us what is wrong. Reports go to the store admins."
      footer={<><Button onClick={() => onClose(false)}>Cancel</Button><Button variant="danger" onClick={() => void send()}>Send report</Button></>}
    >
      <div className="once-field">
        <label htmlFor="report-reason">Reason</label>
        <select id="report-reason" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
          {REPORT_REASONS.map((r) => <option key={r} value={r}>{REASON_TEXT[r]}</option>)}
        </select>
      </div>
      <div className="once-field">
        <label htmlFor="report-text">Details</label>
        <textarea id="report-text" rows={4} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </div>
      {error && <p role="alert" className="once-field__error">{error}</p>}
    </Dialog>
  );
}

function ListingIcon({ id }: { id: string }) {
  const { api } = useDeps();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api.icon(id).then((u) => live && setSrc(u));
    return () => { live = false; };
  }, [api, id]);
  return src ? <img src={src} alt="" width={64} height={64} /> : null;
}

function Actions({ d, onReport }: { d: ListingDetail; onReport: () => void }) {
  const { listing } = d;
  const locked = listing.price.amount > 0 && !d.owned;
  return (
    <div className="once-row web-actions">
      {locked
        ? <Link className="once-btn once-btn--primary" to={`/checkout/${listing.id}`}>Buy (test mode)</Link>
        : <Link className="once-btn once-btn--primary" to={`/install/${listing.id}`}>Install</Link>}
      {d.version.ok && <Link className="once-btn" to={`/studio?remix=${listing.id}`}>Remix in Studio</Link>}
      <Button variant="ghost" onClick={onReport}>Report</Button>
    </div>
  );
}

function ReviewList({ reviews, rating }: { reviews: Review[]; rating: ListingDoc['rating'] }) {
  return (
    <>
      <Stars rating={rating} />
      {reviews.length === 0 ? <p className="once-muted">No reviews yet.</p> : (
        <ul className="web-reviews">
          {reviews.map((r) => (
            <li key={r.uid}>
              <p><strong>{r.rating} of 5</strong> <span className="once-muted">· {r.verifiedRuns} verified run{r.verifiedRuns === 1 ? '' : 's'} · {formatDay(r.updatedAt)}</span></p>
              <p>{r.text}</p>
              {r.reply && <p className="web-reply"><strong>Creator reply:</strong> {r.reply.text}</p>}
            </li>
          ))}
        </ul>
      )}
      <p className="once-muted">Only people with a verified run can review. Write yours from the Once extension after running it.</p>
    </>
  );
}

function Detail({ d }: { d: ListingDetail }) {
  const { listing: l, version, versions } = d;
  const [params] = useSearchParams();
  const [reporting, setReporting] = useState(false);
  const [toast, setToast] = useState(params.get('bought') === '1' ? 'Bought in test mode. You can install it now.' : '');
  return (
    <article className="web-listing">
      <header className="web-listing__head">
        <ListingIcon id={l.id} />
        <div>
          <h1>{l.title}</h1>
          <p>by <Link to={`/u/${l.ownerUid}`}>{l.authorName}</Link> · {l.stats.installs} installs</p>
          <div className="once-row">
            <PriceTag amount={l.price.amount} currency={l.price.currency} />
            {d.owned && <Badge tone="success">Owned</Badge>}
            <Stars rating={l.rating} />
          </div>
        </div>
      </header>
      {toast && <Toast tone="success" onDismiss={() => setToast('')}>{toast}</Toast>}
      <Actions d={d} onReport={() => setReporting(true)} />
      <ReportDialog recipeId={l.id} open={reporting} onClose={(sent) => { setReporting(false); if (sent) setToast('Thanks. We will review this listing.'); }} />

      <section aria-labelledby="s-what">
        <h2 id="s-what">What it does</h2>
        <p>{l.description}</p>
        {version.ok
          ? <StepDiagram steps={diagramSteps(version.value.recipe)} />
          : <p className="once-muted">{version.error.code === 'NOT_ENTITLED' ? 'Buy this recipe to see its steps.' : 'Steps are not available right now.'}</p>}
      </section>

      <section aria-labelledby="s-where">
        <h2 id="s-where">Where and when it runs</h2>
        <dl className="web-facts">
          <dt>Trigger</dt><dd>{triggerText(l.trigger)}</dd>
          <dt>Sites it acts on</dt><dd>{l.sites.length ? l.sites.join(', ') : 'None: it only reads what you give it.'}</dd>
        </dl>
      </section>

      <section aria-labelledby="s-perms">
        <h2 id="s-perms">Permissions</h2>
        <PermissionList permissions={l.permissions} sites={l.sites} />
      </section>

      <section aria-labelledby="s-measured">
        <h2 id="s-measured">Setup and measured results</h2>
        <p>{setupCostText(l)}</p>
        {l.badge ? (
          <>
            <LevelShare share={l.badge.levelShare} />
            <p>{badgeText(l.badge)}</p>
            {l.badge.stale && <Badge tone="warn">Stale badge</Badge>}
          </>
        ) : <p className="once-muted">Not measured yet.</p>}
      </section>

      <section aria-labelledby="s-versions">
        <h2 id="s-versions">Versions</h2>
        <p>Latest: {l.latestVersion}, updated {formatDay(l.updatedAt)}</p>
        {version.ok && (
          <>
            <p>{version.value.changelog || 'No changelog.'}</p>
            <p className="once-muted">Tested on {version.value.testReport.n} cases, {Math.round(version.value.testReport.passRate * 100)}% passed.</p>
          </>
        )}
        {versions.length > 1 && (
          <>
            <h3>Version history</h3>
            <ol className="once-versions" aria-label="Version history">
              {versions.map((v) => <li key={v.version}><strong>{v.version}</strong>, {formatDay(v.createdAt)}: {v.changelog || 'No changelog.'}</li>)}
            </ol>
          </>
        )}
      </section>

      <section aria-labelledby="s-prov">
        <h2 id="s-prov">Provenance</h2>
        <Provenance authorName={l.authorName} version={l.latestVersion} contentHash={l.latestHash} firstPublishedAt={l.firstPublishedAt} {...(l.parent ? { parent: l.parent } : {})} />
        {l.parent && <p>Remixed from <Link to={`/l/${l.parent.id}`}>{l.parent.id} {l.parent.version}</Link></p>}
      </section>

      <section aria-labelledby="s-reviews">
        <h2 id="s-reviews">Reviews</h2>
        <ReviewList reviews={d.reviews} rating={l.rating} />
      </section>
    </article>
  );
}

export function Listing() {
  const { id = '' } = useParams();
  const { api } = useDeps();
  const [state, retry] = useLoad(() => api.listing(id), id);
  return <Status state={state} retry={retry} notFound="This recipe isn't available">{(d) => <Detail d={d} />}</Status>;
}
