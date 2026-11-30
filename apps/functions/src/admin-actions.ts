// adminAction (card C9, LLD §14.3). Admin = the `admin` custom claim or 'admin' in users/{uid}.roles
// (the same role the Firestore rules check).
import { CALLABLES, type AdminActionRequest } from '@once/store-client/types';
import { db, FieldValue, type Firestore } from './lib/admin';
import { fail } from './lib/errors';
import { callable, type Caller } from './lib/guards';

export async function isAdmin(store: Firestore, caller: Caller): Promise<boolean> {
  if (caller.token.admin === true) return true;
  const roles = (await store.collection('users').doc(caller.uid).get()).get('roles') as unknown;
  return Array.isArray(roles) && roles.includes('admin');
}

/** Applies one moderation action. `target` is a recipe id, a uid or a report id (see AdminActionRequestSchema). */
export async function applyAdminAction(store: Firestore, { action, target }: AdminActionRequest, adminUid: string): Promise<void> {
  const now = FieldValue.serverTimestamp();
  switch (action) {
    case 'unpublish':
    case 'restore': {
      const ref = store.collection('listings').doc(target);
      if (!(await ref.get()).exists) fail('NOT_FOUND', `No listing "${target}".`);
      // updatedAt is left alone: it feeds the recency term of the rank.
      await ref.update({ status: action === 'unpublish' ? 'removed' : 'published' });
      return;
    }
    case 'ban':
    case 'unban': {
      const ref = store.collection('users').doc(target);
      const user = await ref.get();
      if (user.exists) {
        await ref.update({ banned: action === 'ban' });
      } else {
        // Reviewers and reporters may have no profile yet; write a complete one so reads still parse.
        await ref.set({
          displayName: 'User', createdAt: now, roles: [], trusted: false, sellerEligible: false,
          stats: { listings: 0, installs: 0, ratingAvg: 0 }, banned: action === 'ban',
        });
      }
      return;
    }
    case 'resolveReport': {
      const ref = store.collection('reports').doc(target);
      if (!(await ref.get()).exists) fail('NOT_FOUND', `No report "${target}".`);
      await ref.update({ status: 'resolved', resolvedAt: now, resolvedBy: adminUid });
      return;
    }
  }
}

export const adminAction = callable(
  { name: 'adminAction', schema: CALLABLES.adminAction.request, auth: 'google' },
  async ({ data, caller }): Promise<{ ok: true }> => {
    const store = db();
    if (!(await isAdmin(store, caller))) fail('PERMISSION_DENIED', 'Only admins can do this.');
    await applyAdminAction(store, data, caller.uid);
    return { ok: true };
  },
);
