// Studio Publish (card D13): listing details, icon, changelog, client-side gate pre-checks, an optional policy
// preview, the publishRecipe call, gate errors mapped to fixes, and on success the new listing page.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CATEGORIES } from '@once/spec';
import { Button, EmptyState, Toast } from '@once/ui';
import { useDraft } from '../../state/studio-drafts';
import { useStudioShell } from '../../state/studio-shell';
import {
  formFromRecipe, gateIssue, precheck, priceLockedReason, publishRequest, splitTags,
  type Account, type ListingForm, type PublishIssue,
} from '../../state/studio-test-publish';
import { useStudioServices } from '../../state/studio-test-services';
import { FAKE_AI } from '../../../shared/env';

const fixHref = (draftId: string, i: PublishIssue) => (i.tab === 'account' ? '/settings' : `/studio/${draftId}/${i.tab}`);

function Issues({ draftId, issues, label }: { draftId: string; issues: PublishIssue[]; label: string }) {
  if (!issues.length) return null;
  return (
    <ul aria-label={label} className="once-issues">
      {issues.map((i, k) => (
        <li key={k}>
          <strong>{i.message}</strong> {i.fix}{' '}
          {i.tab !== 'publish' && <Link to={fixHref(draftId, i)}>Go to {i.tab === 'account' ? 'Settings' : i.tab}</Link>}
        </li>
      ))}
    </ul>
  );
}

export function Publish({ draftId }: { draftId?: string }) {
  const params = useParams();
  const id = draftId ?? params.draftId ?? '';
  const s = useStudioServices();
  const navigate = useNavigate();
  const { draft, loaded } = useDraft(id);
  const { builder } = useStudioShell();

  const [form, setForm] = useState<ListingForm | null>(null);
  const [account, setAccount] = useState<Account>({ uid: null, googleLinked: false });
  const [icon, setIcon] = useState<File | null>(null);
  const [issues, setIssues] = useState<PublishIssue[]>([]);
  const [gate, setGate] = useState<PublishIssue | null>(null);
  const [policy, setPolicy] = useState<{ ok: boolean; reasons: string[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recipe = draft?.recipe;
  const parent = draft?.parent;

  useEffect(() => { if (recipe && !form) setForm(formFromRecipe(recipe)); }, [recipe, form]);
  useEffect(() => { void s.store?.account().then(setAccount); }, [s.store]);

  useEffect(() => {
    if (!recipe || !form) return;
    let live = true;
    void precheck({
      recipe, report: draft?.lastReport, form, account, minPassRate: s.publishMinPassRate,
      ...(icon ? { icon: { size: icon.size, type: icon.type } } : {}), allowLocalhost: s.allowLocalhost,
    }).then((r) => { if (live) setIssues(r); });
    return () => { live = false; };
  }, [recipe, draft?.lastReport, form, account, icon, s.publishMinPassRate, s.allowLocalhost]);

  const locked = useMemo(() => priceLockedReason(account), [account]);

  if (!loaded) return <p role="status">Loading…</p>;
  if (!draft || !recipe || !form) return <EmptyState title="Draft not found">It may have been deleted.</EmptyState>;

  const set = (k: keyof ListingForm) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  const checkPolicy = async () => {
    setBusy('Checking the listing against the store policy…');
    const r = await builder.moderate({
      title: form.title, description: form.description, category: form.category, tags: splitTags(form.tags), changelog: form.changelog,
    }, recipe);
    setBusy(null);
    if (r.ok) setPolicy(r.value);
    else setError(r.error.message);
  };

  const publish = async () => {
    const store = s.store;
    if (!store || issues.length || !draft.lastReport) return;
    setGate(null);
    setError(null);
    let iconUploadId: string | undefined;
    if (icon) {
      setBusy('Uploading the icon…');
      const u = await store.uploadIcon(recipe.id, icon);
      if (!u.ok) { setBusy(null); setGate(gateIssue(u.error)); return; }
      iconUploadId = u.value;
    }
    setBusy('Publishing…');
    const r = await store.publish(publishRequest({
      recipe, form, report: draft.lastReport, testCases: draft.testCases, ...(iconUploadId ? { iconUploadId } : {}), ...(parent ? { parent } : {}),
      fakeAi: FAKE_AI,
    }));
    setBusy(null);
    if (!r.ok) { setGate(gateIssue(r.error)); return; }
    navigate(`/store/l/${r.value.id}`);
  };

  return (
    <section aria-labelledby="publish-title">
      <h1 id="publish-title">Publish</h1>
      {!s.store && <p role="alert">{s.storeReason ?? 'The store is not available.'}</p>}

      <form className="once-stack" onSubmit={(e) => { e.preventDefault(); void publish(); }}>
        <div className="once-field">
          <label htmlFor="pub-title">Title</label>
          <input id="pub-title" value={form.title} maxLength={60} onChange={set('title')} required />
        </div>
        <div className="once-field">
          <label htmlFor="pub-desc">Description</label>
          <textarea id="pub-desc" value={form.description} maxLength={400} rows={4} onChange={set('description')} required />
        </div>
        <div className="once-field">
          <label htmlFor="pub-cat">Category</label>
          <select id="pub-cat" value={form.category} onChange={set('category')}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="once-field">
          <label htmlFor="pub-tags">Tags</label>
          <input id="pub-tags" value={form.tags} onChange={set('tags')} aria-describedby="pub-tags-hint" />
          <span id="pub-tags-hint" className="once-field__hint">Up to 5, separated by commas.</span>
        </div>
        <div className="once-field">
          <label htmlFor="pub-price">Price (USD, test mode)</label>
          <input id="pub-price" inputMode="decimal" value={locked ? '' : form.price} placeholder="Free" disabled={!!locked} onChange={set('price')} aria-describedby="pub-price-hint" />
          <span id="pub-price-hint" className="once-field__hint">{locked ?? 'Leave empty to publish free. Payments are test mode only.'}</span>
        </div>
        <div className="once-field">
          <label htmlFor="pub-icon">Icon (PNG, up to 256 KB)</label>
          <input id="pub-icon" type="file" accept="image/png" onChange={(e) => setIcon(e.target.files?.[0] ?? null)} />
        </div>
        <div className="once-field">
          <label htmlFor="pub-log">Changelog</label>
          <textarea id="pub-log" value={form.changelog} maxLength={1000} rows={3} onChange={set('changelog')} />
        </div>

        <h3>Before you publish</h3>
        {issues.length ? <Issues draftId={id} issues={issues} label="Problems to fix before publishing" /> : <p role="status">All checks pass on this computer. The store checks again when you publish.</p>}
        {draft.lastReport && <p className="once-muted">Test report: {draft.lastReport.pass} of {draft.lastReport.n} pass · hash {draft.lastReport.contentHash?.slice(0, 12)}</p>}

        <div className="once-row">
          <Button onClick={() => void checkPolicy()} disabled={!!busy}>Check against store policy</Button>
          <Button type="submit" variant="primary" disabled={!!busy || !s.store || issues.length > 0}>Publish</Button>
        </div>
      </form>

      {policy && <Toast tone={policy.ok ? 'success' : 'danger'} onDismiss={() => setPolicy(null)}>{policy.ok ? 'The listing looks fine for the store policy.' : `Policy problems: ${policy.reasons.join(' ')}`}</Toast>}
      {busy && <p role="status">{busy}</p>}
      {error && <Toast tone="danger" onDismiss={() => setError(null)}>{error}</Toast>}
      {gate && <div role="alert"><Issues draftId={id} issues={[gate]} label="The store did not publish this" /></div>}
    </section>
  );
}
