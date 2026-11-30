// Listing page (card E4): every PLAN §8.1 section. Title, icon and description; the step diagram with level and risk
// per step; sites, trigger and permissions in plain words; setup cost and the measured badge (date, model, stale
// marked); versions and changelog; provenance and remix lineage; reviews (E10); Install / Buy / Remix / Report.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ok, type Result } from '@once/spec';
import { REPORT_REASONS, type Listing as ListingDoc, type StoreError, type Version } from '@once/store-client';
import {
  Badge, Button, Dialog, LevelShare, PermissionList, PriceTag, Provenance, StepDiagram, Stars, diagramSteps,
} from '@once/ui';
import { useServices, type StoreApi } from '../../state/services';
import { useAccount } from './account';
import { NoStore, Status, useLoad, useStore } from './common';
import { badgeText, formatDay, setupCostText, triggerText } from './listing-view';
import { remixDraft } from './remix';
import { Reviews } from './Reviews';

export interface ListingDetail {
  listing: ListingDoc;
  /** Fails with NOT_ENTITLED for a paid listing the viewer doesn't own. */
  version: Result<Version, StoreError>;
  /** Version history, newest first; empty when the viewer can't read the versions. */
  versions: Version[];
  /** Paid listing bought by (or made by) the viewer. */
  owned: boolean;
}

/** The listing, its latest version (when readable) and whether the viewer owns it. */
export async function loadListing(store: StoreApi, id: string, uid: string | null): Promise<Result<ListingDetail, StoreError>> {
  const l = await store.getListing(id);
  if (!l.ok) return l;
  const listing = l.value;
  const paid = listing.price.amount > 0;
  const [version, versions, entitled] = await Promise.all([
    store.getVersion(id, listing.latestVersion),
    store.listVersions(id),
    paid && uid ? store.hasEntitlement(id) : Promise.resolve(ok(false)),
  ]);
  return ok({ listing, version, versions: versions.ok ? versions.value : [], owned: paid && ((entitled.ok && entitled.value) || listing.ownerUid === uid) });
}

export const REASON_TEXT: Record<(typeof REPORT_REASONS)[number], string> = {
  harmful: 'Unsafe or harmful', deceptive: 'Misleading', impersonation: 'Pretends to be someone else', adult: 'Adult content',
  spam: 'Spam', brand: 'Uses a brand it does not own', broken: 'Broken', other: 'Other (copied, something else)',
};

function ReportDialog({ store, recipeId, open, onClose }: { store: StoreApi; recipeId: string; open: boolean; onClose: (sent: boolean) => void }) {
  const [reason, setReason] = useState<(typeof REPORT_REASONS)[number]>('broken');
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string>();
  const send = async () => {
    const r = await store.reportListing({ recipeId, reason, text: details.slice(0, 1000) });
    if (r.ok) onClose(true);
    else setError(r.error.message);
  };
  return (
    <Dialog
      open={open} title="Report this listing" onClose={() => onClose(false)}
      description="Tell the store admins what is wrong."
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

/** Loaded on its own: Storage keeps retrying when its emulator is down, which must not hold up the page. */
function ListingIcon({ store, id }: { store: StoreApi; id: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve(store.iconUrl(id)).then((r) => { if (live && r.ok) setSrc(r.value); }, () => undefined);
    return () => { live = false; };
  }, [store, id]);
  return src ? <img className="st-icon" src={src} alt="" width={48} height={48} /> : null;
}

function Actions({ d, onReport }: { d: ListingDetail; onReport: () => void }) {
  const { toasts } = useServices();
  const navigate = useNavigate();
  const { listing, version } = d;
  const locked = listing.price.amount > 0 && !d.owned;
  const remix = async () => {
    if (!version.ok) return;
    try {
      const draftId = await remixDraft(listing.id, version.value);
      toasts.show(`Remix of ${listing.title} saved as draft ${draftId}.`, { tone: 'success' });
      navigate(`/studio/${draftId}`);
    } catch (e) {
      toasts.show(`Could not create the remix: ${e instanceof Error ? e.message : String(e)}`, { tone: 'danger' });
    }
  };
  return (
    <div className="once-row st-actions">
      {locked
        ? <Link className="once-btn once-btn--primary" to={`/store/buy/${listing.id}`}>Buy (test mode)</Link>
        : <Link className="once-btn once-btn--primary" to={`/install/${listing.id}`}>Install</Link>}
      {version.ok && <Button onClick={() => void remix()}>Remix in Studio</Button>}
      <Button variant="ghost" onClick={onReport}>Report</Button>
    </div>
  );
}

function Detail({ store, d }: { store: StoreApi; d: ListingDetail }) {
  const { toasts } = useServices();
  const { listing: l, version, versions } = d;
  const [reporting, setReporting] = useState(false);
  return (
    <article className="st-listing">
      <header className="st-listing__head">
        <ListingIcon store={store} id={l.id} />
        <div>
          <h1>{l.title}</h1>
          <p>by <Link to={`/profile/${l.ownerUid}`}>{l.authorName}</Link> · {l.stats.installs} install{l.stats.installs === 1 ? '' : 's'}</p>
          <div className="once-row">
            <PriceTag amount={l.price.amount} currency={l.price.currency} />
            {d.owned && <Badge tone="success">Owned</Badge>}
            <Stars rating={l.rating} />
          </div>
        </div>
      </header>
      <Actions d={d} onReport={() => setReporting(true)} />
      <ReportDialog
        store={store} recipeId={l.id} open={reporting}
        onClose={(sent) => { setReporting(false); if (sent) toasts.show('Thanks. The store admins will look at this listing.', { tone: 'success' }); }}
      />

      <section aria-labelledby="s-what" data-section="what">
        <h2 id="s-what">What it does</h2>
        <p>{l.description}</p>
        {version.ok
          ? <StepDiagram steps={diagramSteps(version.value.recipe)} />
          : <p className="once-muted">{version.error.code === 'NOT_ENTITLED' ? 'Buy this automation to see its steps.' : 'Steps are not available right now.'}</p>}
      </section>

      <section aria-labelledby="s-where" data-section="where">
        <h2 id="s-where">Where and when it runs</h2>
        <dl className="st-facts">
          <dt>Trigger</dt><dd>{triggerText(l.trigger)}</dd>
          <dt>Sites it acts on</dt><dd>{l.sites.length ? l.sites.join(', ') : 'None: it only reads what you give it.'}</dd>
        </dl>
      </section>

      <section aria-labelledby="s-perms" data-section="permissions">
        <h2 id="s-perms">Permissions</h2>
        <PermissionList permissions={l.permissions} sites={l.sites} />
      </section>

      <section aria-labelledby="s-measured" data-section="measured">
        <h2 id="s-measured">Setup and measured results</h2>
        <p>{setupCostText(l)}</p>
        {l.badge ? (
          <>
            <LevelShare share={l.badge.levelShare} />
            <p>{badgeText(l.badge)}</p>
            {l.badge.stale && <p><Badge tone="warn">Stale badge</Badge> A recent re-test scored lower than this badge.</p>}
          </>
        ) : <p className="once-muted">Not measured yet.</p>}
      </section>

      <section aria-labelledby="s-versions" data-section="versions">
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

      <section aria-labelledby="s-prov" data-section="provenance">
        <h2 id="s-prov">Provenance</h2>
        <Provenance authorName={l.authorName} version={l.latestVersion} contentHash={l.latestHash} firstPublishedAt={l.firstPublishedAt} {...(l.parent ? { parent: l.parent } : {})} />
        {l.parent
          ? <p>Remixed from <Link to={`/store/l/${l.parent.id}`}>{l.parent.id} {l.parent.version}</Link></p>
          : <p className="once-muted">Original: not a remix.</p>}
      </section>

      <section aria-labelledby="s-reviews" data-section="reviews">
        <h2 id="s-reviews">Reviews</h2>
        <Reviews store={store} listing={l} />
      </section>
    </article>
  );
}

function ListingBody({ store, id }: { store: StoreApi; id: string }) {
  const account = useAccount(store);
  const uid = account?.uid ?? null;
  const [state, retry] = useLoad(() => loadListing(store, id, uid), `${id}|${uid ?? ''}`);
  return (
    <>
      {state.status !== 'ok' && <h1>Listing</h1>}
      <Status state={state} retry={retry} notFound="This automation isn't available">
        {(d) => <Detail store={store} d={d} />}
      </Status>
    </>
  );
}

export function Listing() {
  const { id = '' } = useParams();
  const { store, reason } = useStore();
  return (
    <section className="sp-page st-page">
      {store ? <ListingBody store={store} id={id} /> : (
        <>
          <h1>Listing</h1>
          <p className="once-muted">{id}</p>
          <NoStore reason={reason} />
        </>
      )}
    </section>
  );
}
