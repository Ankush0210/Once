// Tests only: an in-memory HybridStore. Every store call fails with UNAVAILABLE unless the test overrides it; sign-in,
// sign-out and grantSeller change the fake account the way the emulator store does.
import { err, ok } from '@once/spec';
import { storeError } from '@once/store-client/errors';
import type { HybridStore, StoreUser } from './types';

export function fakeStore(over: Partial<HybridStore> = {}, user: StoreUser | null = null): HybridStore {
  let current = user;
  const listeners = new Set<(u: StoreUser | null) => void>();
  const emit = (u: StoreUser | null) => { current = u; listeners.forEach((cb) => cb(u)); };
  const down = () => Promise.resolve(err(storeError('UNAVAILABLE', 'The store is not available in this test.')));
  return {
    emulators: true,
    user: () => current,
    onUser(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    async signIn(email, name) {
      const u: StoreUser = { uid: `u-${email ?? 'google'}`, name: name ?? email ?? 'Signed in', google: true, sellerEligible: false };
      emit(u);
      return ok(u);
    },
    async signOut() { emit(null); },
    async grantSeller() {
      if (!current?.google) return err(storeError('GOOGLE_REQUIRED', 'Sign in with Google to sell.'));
      emit({ ...current, sellerEligible: true });
      return ok({ ok: true as const });
    },
    publish: down, search: down, listing: down, buy: down, recordInstall: down, reportRun: down, creatorSummary: down,
    ...over,
  };
}
