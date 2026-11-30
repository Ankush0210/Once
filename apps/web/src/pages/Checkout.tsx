// Test-mode checkout (card E5): no real payment. Confirm → createTestOrder → back to the listing, owned.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Badge, Button, Card, ConfirmDialog, PriceTag, formatPrice } from '@once/ui';
import type { ListingDetail } from '../api';
import { useDeps, useLoad, useUser } from '../context';
import { SignInButton } from '../SignIn';
import { Status } from './common';

function Summary({ d }: { d: ListingDetail }) {
  const { api } = useDeps();
  const user = useUser();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string>();
  const l = d.listing;

  if (l.price.amount === 0) return <p>This recipe is free. <Link to={`/install/${l.id}`}>Install it</Link>.</p>;
  if (d.owned) return <p>You already own this recipe. <Link to={`/l/${l.id}`}>Back to the listing</Link>.</p>;

  const buy = async () => {
    setConfirming(false);
    const r = await api.buy(l.id);
    if (r.ok) navigate(`/l/${l.id}?bought=1`);
    else setError(r.error.message);
  };

  return (
    <>
      <Card title="Order summary" headingLevel={2}>
        <dl className="web-facts">
          <dt>Recipe</dt><dd>{l.title}</dd>
          <dt>Creator</dt><dd>{l.authorName}</dd>
          <dt>Price</dt><dd><PriceTag amount={l.price.amount} currency={l.price.currency} /></dd>
        </dl>
        <Badge tone="warn">Test mode, no charge</Badge>
        <p className="once-muted">This store has no real payments. Buying creates a test order and lets you install the recipe.</p>
      </Card>
      {!user?.google && (
        <p className="web-notice">Sign in with Google to buy. <SignInButton /></p>
      )}
      <div className="once-row web-actions">
        <Button variant="primary" disabled={!user?.google} onClick={() => setConfirming(true)}>Buy in test mode</Button>
        <Link to={`/l/${l.id}`}>Back to the listing</Link>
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

export function Checkout() {
  const { id = '' } = useParams();
  const { api } = useDeps();
  const user = useUser();
  const [state, retry] = useLoad(() => api.listing(id), `${id}|${user?.uid ?? ''}`);
  return (
    <>
      <h1>Checkout</h1>
      <Status state={state} retry={retry} notFound="This recipe isn't available">{(d) => <Summary d={d} />}</Status>
    </>
  );
}
