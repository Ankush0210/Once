// Creator dashboard (card D14): per listing installs, active users, runs, success, level share, failures per step,
// re-locate/heal events, reviews with reply, and test-mode sales (gross: no fee is defined); plus the creator's build quota.
import { useCallback, useEffect, useState } from 'react';
import type { Recipe } from '@once/spec';
import { SALES_NOTE } from '@once/store-client/creator';
import type { Daily, Listing, Order, Review } from '@once/store-client/types';
import { Button, Card, EmptyState, formatPrice, QuotaMeter, Skeleton, Stars, Toast } from '@once/ui';
import type { LedgerEntry } from '../../../shared/messages';
import { useStudioServices } from '../../state/studio-test-services';
import { ClassicNote, ONCE_CREATOR_HREF } from '../store/classic';
import {
  levelShare, pct, ratio, relocateEvents, revenueByRecipe, stepFailures, successRate7d, sumDaily,
} from './stats';

export const DASHBOARD_DAYS = 30;

// Chart colors: the first three slots of the validated categorical palette (light and dark steps), so the three
// levels stay distinct for color-blind readers. Every segment also carries a text label and a table.
const CHART_CSS = `
.once-share { --share-L0: #257de0; --share-L1: #f47230; --share-L2: #00b894; }
@media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) .once-share { --share-L0: #338ced; --share-L1: #e76624; --share-L2: #00a888; } }
:root[data-theme="dark"] .once-share { --share-L0: #338ced; --share-L1: #e76624; --share-L2: #00a888; }
.once-share__bar { display: flex; gap: 2px; height: 14px; max-width: 480px; }
.once-share__seg { border-radius: 4px; min-width: 4px; }
.once-share__legend { display: flex; flex-wrap: wrap; gap: 12px; list-style: none; padding: 0; margin: 6px 0; }
.once-share__swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; }
.once-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin: 0; }
.once-stats dt { color: var(--fg-muted); font-size: 13px; }
.once-stats dd { margin: 0; font-size: 20px; font-weight: 600; }
`;

const LEVEL_TEXT = { L0: 'No model', L1: 'On device', L2: 'Cloud' } as const;

function LevelShareChart({ counts }: { counts: { L0: number; L1: number; L2: number } }) {
  const share = levelShare(counts);
  if (!share) return <p className="once-muted">No runs in the last {DASHBOARD_DAYS} days.</p>;
  const levels = ['L0', 'L1', 'L2'] as const;
  return (
    <figure className="once-share" aria-label="Level share of step answers">
      <div className="once-share__bar" aria-hidden="true">
        {levels.filter((l) => counts[l] > 0).map((l) => (
          <span key={l} className="once-share__seg" style={{ flexGrow: counts[l], background: `var(--share-${l})` }} title={`${LEVEL_TEXT[l]}: ${counts[l]} (${pct(share[l])})`} />
        ))}
      </div>
      <ul className="once-share__legend">
        {levels.map((l) => (
          <li key={l}><span className="once-share__swatch" style={{ background: `var(--share-${l})` }} aria-hidden="true" />{LEVEL_TEXT[l]} {pct(share[l])}</li>
        ))}
      </ul>
      <table className="once-table">
        <caption className="once-sr-only">Step answers by level, last {DASHBOARD_DAYS} days</caption>
        <thead><tr><th scope="col">Level</th><th scope="col">Answers</th><th scope="col">Share</th></tr></thead>
        <tbody>{levels.map((l) => <tr key={l}><th scope="row">{LEVEL_TEXT[l]}</th><td data-testid={`level-${l}`}>{counts[l]}</td><td>{pct(share[l])}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

function ReviewItem({ review, onReply }: { review: Review; onReply: (text: string) => Promise<string | null> }) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const fieldId = `reply-${review.uid}`;
  return (
    <li>
      <Stars rating={{ count: 1, sum: review.rating }} /> {review.text} <span className="once-muted">({review.verifiedRuns} verified runs)</span>
      {review.reply ? <p><strong>Your reply:</strong> {review.reply.text}</p> : (
        <form className="once-row" onSubmit={(e) => { e.preventDefault(); void onReply(text.trim()).then((err) => { setMsg(err ?? 'Reply posted.'); if (!err) setText(''); }); }}>
          <label htmlFor={fieldId} className="once-sr-only">Reply to this review</label>
          <input id={fieldId} value={text} maxLength={1000} placeholder="Reply" onChange={(e) => setText(e.target.value)} />
          <Button type="submit" size="sm" disabled={!text.trim()}>Reply</Button>
        </form>
      )}
      {msg && <p role="status">{msg}</p>}
    </li>
  );
}

interface ListingData { daily: Daily[]; reviews: Review[]; recipe?: Recipe; error?: string }

function ListingPanel({ listing, data, ledger, revenue, onReply }: {
  listing: Listing; data: ListingData; ledger: LedgerEntry[]; revenue?: { orders: number; cents: number };
  onReply: (reviewerUid: string, text: string) => Promise<string | null>;
}) {
  const t = sumDaily(data.daily);
  const lastStep = data.recipe?.steps.at(-1)?.id;
  const steps = stepFailures(ledger, listing.id, lastStep);
  const relocates = relocateEvents(ledger, listing.id);
  return (
    <Card title={listing.title} headingLevel={3} className="once-dash-listing">
      <p className="once-muted">{listing.id} · v{listing.latestVersion} · {listing.status}</p>
      <dl className="once-stats" aria-label={`${listing.title} numbers`}>
        <div><dt>Installs</dt><dd data-testid="installs">{listing.stats.installs}</dd></div>
        <div><dt>Active users (7 days)</dt><dd data-testid="active">{listing.stats.activeUsers7d}</dd></div>
        <div><dt>Runs ({DASHBOARD_DAYS} days)</dt><dd data-testid="runs">{t.runs}</dd></div>
        <div><dt>Success ({DASHBOARD_DAYS} days)</dt><dd data-testid="success">{pct(ratio(t.success, t.runs))}</dd></div>
        <div><dt>Success (7 days)</dt><dd>{pct(successRate7d(listing))}</dd></div>
        <div><dt>New installs ({DASHBOARD_DAYS} days)</dt><dd data-testid="daily-installs">{t.installs}</dd></div>
        <div><dt>Test-mode gross</dt><dd data-testid="revenue">{formatPrice(revenue?.cents ?? 0)}</dd></div>
      </dl>
      {data.error && <p role="alert">{data.error}</p>}

      <h4>Where answers came from</h4>
      <LevelShareChart counts={t} />

      <h4>Failures per step (runs on this computer)</h4>
      {steps.length ? (
        <table className="once-table">
          <thead><tr><th scope="col">Step</th><th scope="col">Runs</th><th scope="col">Failed</th><th scope="col">Failure rate</th></tr></thead>
          <tbody>{steps.map((s) => <tr key={s.stepId}><th scope="row">{s.stepId}</th><td>{s.runs}</td><td>{s.failures}</td><td>{pct(ratio(s.failures, s.runs))}</td></tr>)}</tbody>
        </table>
      ) : <p className="once-muted">No runs of this recipe on this computer yet. Store receipts carry counts only, never step details.</p>}
      <p>Re-locate and heal events (this computer): <strong data-testid="relocates">{relocates}</strong></p>

      <h4>Reviews</h4>
      {data.reviews.length ? (
        <ul aria-label={`Reviews of ${listing.title}`}>
          {data.reviews.map((r) => <ReviewItem key={r.uid} review={r} onReply={(text) => onReply(r.uid, text)} />)}
        </ul>
      ) : <p className="once-muted">No reviews yet.</p>}
    </Card>
  );
}

export function Dashboard() {
  const s = useStudioServices();
  const [listings, setListings] = useState<Listing[] | null>(null);
  const [data, setData] = useState<Record<string, ListingData>>({});
  const [orders, setOrders] = useState<Order[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [quota, setQuota] = useState<{ used: number; limit: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const store = s.store;
    void s.ledger().then(setLedger);
    if (!store) return;
    const account = await store.account();
    const q = s.policy().quotas;
    const limit = account.profile?.trusted ? q.trustedCreatorDailyBuild : q.creatorDailyBuild;
    const left = await s.quota.remaining('build', { trusted: account.profile?.trusted === true });
    setQuota({ used: limit - left, limit });
    const mine = await store.myListings();
    if (!mine.ok) { setError(mine.error.message); setListings([]); return; }
    setListings(mine.value);
    const sales = await store.sales();
    if (sales.ok) setOrders(sales.value);
    const entries = await Promise.all(mine.value.map(async (l): Promise<[string, ListingData]> => {
      const [daily, reviews, recipe] = await Promise.all([store.daily(l.id, DASHBOARD_DAYS), store.reviews(l.id), s.localRecipe?.(l.id)]);
      const errors = [daily, reviews].filter((r) => !r.ok).map((r) => (r.ok ? '' : r.error.message));
      return [l.id, {
        daily: daily.ok ? daily.value : [], reviews: reviews.ok ? reviews.value : [], ...(recipe ? { recipe } : {}),
        ...(errors.length ? { error: errors.join(' ') } : {}),
      }];
    }));
    setData(Object.fromEntries(entries));
  }, [s]);

  useEffect(() => { void load(); }, [load]);

  const reply = async (recipeId: string, reviewerUid: string, text: string): Promise<string | null> => {
    const r = await s.store?.reply(recipeId, reviewerUid, text);
    if (!r?.ok) return r ? r.error.message : 'The store is not available.';
    await load();
    return null;
  };

  const revenue = revenueByRecipe(orders);
  const total = Object.values(revenue).reduce((n, r) => n + r.cents, 0);

  return (
    <section aria-labelledby="dash-title">
      <style>{CHART_CSS}</style>
      <h1 id="dash-title">Creator dashboard</h1>
      {!s.store && <p role="alert">{s.storeReason ?? 'The store is not available.'}</p>}
      {quota && <QuotaMeter label="Build calls today" used={quota.used} limit={quota.limit} />}
      <ClassicNote href={ONCE_CREATOR_HREF} label="Open the Creator tab in Once" />
      <p>
        Test-mode gross, all listings: <strong data-testid="revenue-total">{formatPrice(total)}</strong> from {orders.length} test-mode {orders.length === 1 ? 'sale' : 'sales'}
      </p>
      <p className="once-muted"><strong>Test mode: no real money moves.</strong> {SALES_NOTE}</p>
      {error && <Toast tone="danger" onDismiss={() => setError(null)}>{error}</Toast>}
      {s.store && listings === null && <Skeleton lines={4} label="Loading your listings" />}
      {listings?.length === 0 && !error && <EmptyState title="No listings yet">Publish a recipe from the Studio to see its numbers here.</EmptyState>}
      {listings?.map((l) => (
        <ListingPanel
          key={l.id} listing={l} data={data[l.id] ?? { daily: [], reviews: [] }} ledger={ledger} revenue={revenue[l.id]}
          onReply={(uid, text) => reply(l.id, uid, text)}
        />
      ))}
    </section>
  );
}
