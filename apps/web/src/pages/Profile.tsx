// Creator profile: listings, installs, trusted badge.
import { useParams } from 'react-router-dom';
import { Badge, EmptyState } from '@once/ui';
import { useDeps, useLoad } from '../context';
import { ListingGrid, Status } from './common';

export function Profile() {
  const { uid = '' } = useParams();
  const { api } = useDeps();
  const [state, retry] = useLoad(() => api.profile(uid), uid);
  return (
    <Status state={state} retry={retry} notFound="This creator isn't available">
      {({ user, listings }) => (
        <>
          <h1>{user.displayName}</h1>
          <div className="once-row">
            {user.trusted && <Badge tone="success">Trusted creator</Badge>}
            <span>{user.stats.listings} listings · {user.stats.installs} installs{user.stats.ratingAvg > 0 ? ` · ${user.stats.ratingAvg.toFixed(1)} average rating` : ''}</span>
          </div>
          <section aria-labelledby="p-listings">
            <h2 id="p-listings">Recipes</h2>
            {listings.length ? <ListingGrid listings={listings} /> : <EmptyState title="No published recipes" />}
          </section>
        </>
      )}
    </Status>
  );
}
