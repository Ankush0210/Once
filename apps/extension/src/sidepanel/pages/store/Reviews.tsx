// Reviews on a listing (card E10): the list with stars and creator replies, a write/edit form that only opens after
// a verified run (runMarks/{uid}_{recipeId}, written by reportRun), and a reply box for the listing's owner.
// submitReview also needs a Google-linked account; the server re-checks both (LLD §14.3).
import { useEffect, useState, type FormEvent } from 'react';
import { err } from '@once/spec';
import { storeError, type Listing, type Review } from '@once/store-client';
import { Button, Rating, Skeleton, Stars } from '@once/ui';
import type { StoreApi } from '../../state/services';
import { SignInGoogle, useAccount, type Account } from './account';
import { useLoad } from './common';
import { formatDay } from './listing-view';

export const REVIEW_MAX = 1000;

function ReviewForm({ store, recipeId, mine, onSaved }: { store: StoreApi; recipeId: string; mine?: Review; onSaved: () => void }) {
  const [rating, setRating] = useState(mine?.rating ?? 0);
  const [text, setText] = useState(mine?.text ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setRating(mine?.rating ?? 0); setText(mine?.text ?? ''); }, [mine]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (rating < 1) { setError('Choose 1 to 5 stars.'); return; }
    setBusy(true);
    const r = await store.submitReview({ recipeId, rating, text: text.trim().slice(0, REVIEW_MAX) });
    setBusy(false);
    if (!r.ok) { setError(r.error.message); return; }
    setError(null);
    onSaved();
  };
  return (
    <form className="st-review-form" aria-label={mine ? 'Edit your review' : 'Write a review'} onSubmit={(e) => void submit(e)}>
      <h3>{mine ? 'Edit your review' : 'Write a review'}</h3>
      <Rating label="Your rating" value={rating} onChange={setRating} />
      <div className="once-field">
        <label htmlFor="review-text">Review</label>
        <textarea id="review-text" rows={4} maxLength={REVIEW_MAX} value={text} onChange={(e) => setText(e.target.value)} />
        <span className="once-field__hint">{text.length} of {REVIEW_MAX} characters</span>
      </div>
      <Button type="submit" variant="primary" disabled={busy}>{mine ? 'Update review' : 'Post review'}</Button>
      {error && <p role="alert" className="once-field__error">{error}</p>}
    </form>
  );
}

/** Who may write: needs a verified run on this device's account, then a Google-linked account. */
function WritePanel({ store, listing, account, mine, onSaved }: { store: StoreApi; listing: Listing; account: Account | null; mine?: Review; onSaved: () => void }) {
  const [mark] = useLoad(
    () => (account ? store.getRunMark(listing.id) : Promise.resolve(err(storeError('UNAUTHENTICATED', 'Not signed in.')))),
    `${listing.id}|${account?.uid ?? ''}`,
  );
  if (account?.uid === listing.ownerUid) return <p className="once-muted">This is your listing. You can reply to reviews below.</p>;
  if (mark.status === 'loading') return <Skeleton lines={1} label="Checking for a verified run" />;
  const runs = mark.status === 'ok' ? mark.value.count : 0;
  if (runs < 1) {
    return (
      <p className="st-notice" data-testid="review-blocked">
        You can review after one verified run. Install this automation and run it once; when a run finishes, Once
        records that it ran (counts only, never page content). Then come back here.
      </p>
    );
  }
  if (!account?.google) return <SignInGoogle store={store} why="Sign in with Google to post a review." />;
  return <ReviewForm store={store} recipeId={listing.id} {...(mine ? { mine } : {})} onSaved={onSaved} />;
}

function ReplyForm({ store, recipeId, review, onSaved }: { store: StoreApi; recipeId: string; review: Review; onSaved: () => void }) {
  const [text, setText] = useState(review.reply?.text ?? '');
  const [error, setError] = useState<string | null>(null);
  const id = `reply-${review.uid}`;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const r = await store.replyReview({ recipeId, reviewerUid: review.uid, text: text.trim().slice(0, REVIEW_MAX) });
    if (!r.ok) { setError(r.error.message); return; }
    setError(null);
    onSaved();
  };
  return (
    <form className="st-reply-form" onSubmit={(e) => void submit(e)}>
      <div className="once-field">
        <label htmlFor={id}>{review.reply ? 'Edit your reply' : 'Reply as the creator'}</label>
        <textarea id={id} rows={2} maxLength={REVIEW_MAX} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <Button type="submit" size="sm">{review.reply ? 'Update reply' : 'Reply'}</Button>
      {error && <p role="alert" className="once-field__error">{error}</p>}
    </form>
  );
}

export function Reviews({ store, listing }: { store: StoreApi; listing: Listing }) {
  const account = useAccount(store);
  const [list, reload] = useLoad(() => store.listReviews(listing.id), listing.id);
  const reviews = list.status === 'ok' ? list.value : [];
  const mine = reviews.find((r) => r.uid === account?.uid);
  const owner = !!account && account.uid === listing.ownerUid;
  return (
    <>
      <Stars rating={listing.rating} />
      {list.status === 'loading' && <Skeleton lines={2} label="Loading reviews" />}
      {list.status === 'error' && <p className="once-muted">Reviews could not load: {list.error.message}</p>}
      {list.status === 'ok' && reviews.length === 0 && <p className="once-muted">No reviews yet.</p>}
      {reviews.length > 0 && (
        <ul className="st-reviews">
          {reviews.map((r) => (
            <li key={r.uid}>
              <p>
                <strong>{r.rating} of 5</strong>{' '}
                <span className="once-muted">· {r.verifiedRuns} verified run{r.verifiedRuns === 1 ? '' : 's'} · {formatDay(r.updatedAt)}</span>
                {r.uid === account?.uid && <span className="once-muted"> · your review</span>}
              </p>
              {r.text && <p>{r.text}</p>}
              {r.reply && <p className="st-reply"><strong>Creator reply:</strong> {r.reply.text}</p>}
              {owner && <ReplyForm store={store} recipeId={listing.id} review={r} onSaved={reload} />}
            </li>
          ))}
        </ul>
      )}
      <WritePanel store={store} listing={listing} account={account} {...(mine ? { mine } : {})} onSaved={reload} />
    </>
  );
}

