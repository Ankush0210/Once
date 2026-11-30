// Creator profile (card E11): name, trusted badge, listings and install counts.
import { useParams } from 'react-router-dom';
import { ok } from '@once/spec';
import { Badge, EmptyState } from '@once/ui';
import type { StoreApi } from '../../state/services';
import { ListingGrid, Status, StorePage, useLoad } from '../store/common';

async function loadProfile(store: StoreApi, uid: string) {
  const [user, listings] = await Promise.all([store.getUserProfile(uid), store.listByOwner(uid)]);
  if (!user.ok) return user;
  return ok({ user: user.value, listings: listings.ok ? listings.value : [] });
}

function ProfileBody({ store, uid }: { store: StoreApi; uid: string }) {
  const [state, retry] = useLoad(() => loadProfile(store, uid), uid);
  return (
    <>
      {state.status !== 'ok' && <h1>Creator profile</h1>}
      <Status state={state} retry={retry} notFound="This creator isn't available">
        {({ user, listings }) => {
          const installs = listings.reduce((n, l) => n + l.stats.installs, 0);
          return (
            <>
              <h1>{user.displayName}</h1>
              <p className="once-muted">Creator profile</p>
              <div className="once-row">
                {user.trusted && <Badge tone="success">Trusted creator</Badge>}
                <span>
                  {listings.length} automation{listings.length === 1 ? '' : 's'} · {Math.max(installs, user.stats.installs)} installs
                  {user.stats.ratingAvg > 0 ? ` · ${user.stats.ratingAvg.toFixed(1)} average rating` : ''}
                </span>
              </div>
              <section aria-labelledby="p-listings">
                <h2 id="p-listings">Automations</h2>
                {listings.length ? <ListingGrid listings={listings} /> : <EmptyState title="No published automations" />}
              </section>
            </>
          );
        }}
      </Status>
    </>
  );
}

export function Profile() {
  const { uid = '' } = useParams();
  return <StorePage title="Creator profile">{(store) => <ProfileBody store={store} uid={uid} />}</StorePage>;
}
