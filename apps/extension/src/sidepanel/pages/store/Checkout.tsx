// Test-mode checkout (card E5): no real payment. Order summary with a clear "Test mode, no charge" label, a
// Google-linked account required, then confirm → createTestOrder → back to the listing, which now reads "Owned"
// (the entitlement unlocks the paid version read and the install).
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Badge, Button, Card, ConfirmDialog, PriceTag, formatPrice } from '@once/ui';
import { useServices, type StoreApi } from '../../state/services';
import { SignInGoogle, useAccount } from './account';
import { Status, StorePage, useLoad } from './common';
import { loadListing, type ListingDetail } from './Listing';

function Summary({ store, d }: { store: StoreApi; d: ListingDetail }) {
  const { toasts } = useServices();
  const account = useAccount(store);
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const l = d.listing;

  if (l.price.amount === 0) return <p>This automation is free. <Link to={`/install/${l.id}`}>Install it</Link>.</p>;
  if (d.owned) return <p>You already own this automation. <Link to={`/install/${l.id}`}>Install it</Link> or <Link to={`/store/l/${l.id}`}>go back to the listing</Link>.</p>;

  const buy = async () => {
    setConfirming(false);
    setBusy(true);
    const r = await store.createTestOrder({ recipeId: l.id });
    setBusy(false);
    if (!r.ok) { setError(r.error.message); return; }
    toasts.show(`Bought ${l.title} in test mode. You can install it now.`, { tone: 'success' });
    navigate(`/store/l/${l.id}`);
  };

  return (
    <>
      <Card title="Order summary" headingLevel={2}>
        <dl className="st-facts">
          <dt>Automation</dt><dd>{l.title}</dd>
          <dt>Creator</dt><dd>{l.authorName}</dd>
          <dt>Price</dt><dd><PriceTag amount={l.price.amount} currency={l.price.currency} /></dd>
        </dl>
        <p><Badge tone="warn">Test mode, no charge</Badge></p>
        <p className="once-muted">This store has no real payments. Buying records a test order and lets you install the automation.</p>
      </Card>
      {!account?.google && <SignInGoogle store={store} why="Buying needs a Google account, so the purchase follows you to other devices." />}
      <div className="once-row st-actions">
        <Button variant="primary" disabled={!account?.google || busy} onClick={() => setConfirming(true)}>{busy ? 'Buying…' : 'Buy in test mode'}</Button>
        <Link to={`/store/l/${l.id}`}>Back to the listing</Link>
      </div>
      {error && <p role="alert" className="once-field__error">{error}</p>}
      <ConfirmDialog
        open={confirming} title={`Buy ${l.title}?`} tone="primary" confirmLabel="Buy, no charge"
        onConfirm={() => void buy()} onCancel={() => setConfirming(false)}
      >
        Test mode: a {formatPrice(l.price.amount, l.price.currency)} test order is recorded. No money moves.
      </ConfirmDialog>
    </>
  );
}

function CheckoutBody({ store, id }: { store: StoreApi; id: string }) {
  const account = useAccount(store);
  const uid = account?.uid ?? null;
  const [state, retry] = useLoad(() => loadListing(store, id, uid), `${id}|${uid ?? ''}`);
  return (
    <>
      <h1>Checkout</h1>
      <Status state={state} retry={retry} notFound="This automation isn't available">{(d) => <Summary store={store} d={d} />}</Status>
    </>
  );
}

export function Checkout() {
  const { id = '' } = useParams();
  return <StorePage title="Checkout">{(store) => <CheckoutBody store={store} id={id} />}</StorePage>;
}
