// The hybrid Once page's store over @once/store-client: Firestore reads, the callables (only Cloud Functions write
// store data) and sign-in. Every method returns a Result and never throws.
import type { User } from 'firebase/auth';
import { err, ok, type Result } from '@once/spec';
import {
  createTestOrder, creatorSummary, demoStore, ensureSignedIn, getListing, getUserProfile, getVersion, hasEntitlement, isGoogleLinked,
  onUserChanged, publishRecipe, recordInstall, reportRun, searchListings, signInLocalGoogle, signOut, storeError,
  type OnceFirebase, type StoreError,
} from '@once/store-client';
import { popupSignIn } from '../../api';
import type { HybridStore, StoreUser } from './types';

export type HostSignIn = (fb: OnceFirebase, email?: string, name?: string) => Promise<Result<User, StoreError>>;

const defaultSignIn: HostSignIn = async (fb, email, name) => {
  // Emulator sign-in without an email would put every visitor in one shared blank account.
  const mail = email?.trim() ?? '';
  if (!fb.emulators) return popupSignIn(fb);
  if (!mail) return err(storeError('INVALID_ARGUMENT', 'Enter an email to sign in locally.'));
  return signInLocalGoogle(fb, mail, name);
};

export function createHybridStore(fb: OnceFirebase, o: { signIn?: HostSignIn } = {}): HybridStore {
  let current: StoreUser | null = null;
  const listeners = new Set<(u: StoreUser | null) => void>();
  const emit = (u: StoreUser | null) => { current = u; listeners.forEach((cb) => cb(u)); };

  async function storeUser(u: User): Promise<StoreUser> {
    const p = await getUserProfile(fb, u.uid);
    const profile = p.ok ? p.value : undefined;
    return {
      uid: u.uid,
      name: u.displayName ?? profile?.displayName ?? (u.isAnonymous ? 'Guest' : u.email ?? 'Signed in'),
      google: isGoogleLinked(u),
      sellerEligible: !!profile?.sellerEligible,
    };
  }
  // A profile read that finishes after a sign-out or account switch must not bring the old user back.
  const emitFor = async (u: User) => {
    const su = await storeUser(u);
    if (fb.auth.currentUser?.uid === u.uid) emit(su);
    return su;
  };
  onUserChanged(fb, (u) => { if (!u) emit(null); else void emitFor(u); });

  const asUser = async <T>(call: () => Promise<Result<T, StoreError>>): Promise<Result<T, StoreError>> => {
    const s = await ensureSignedIn(fb);
    return s.ok ? call() : s;
  };

  return {
    emulators: fb.emulators,
    user: () => current,
    onUser(cb) {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    async signIn(email, name) {
      const r = await (o.signIn ?? defaultSignIn)(fb, email, name);
      if (!r.ok) return r;
      const u = await storeUser(r.value);
      emit(u);
      return ok(u);
    },
    signOut: () => signOut(fb),
    async publish(req) {
      const r = await publishRecipe(fb, req);
      const u = fb.auth.currentUser;
      if (r.ok && u) await emitFor(u);
      return r;
    },
    search: (text, opts) => searchListings(fb, text, opts),
    async listing(id) {
      const l = await getListing(fb, id);
      if (!l.ok) return l;
      const listing = l.value;
      const uid = fb.auth.currentUser?.uid;
      const paid = listing.price.amount > 0;
      const mine = !!uid && listing.ownerUid === uid;
      const [version, entitled] = await Promise.all([
        getVersion(fb, id, listing.latestVersion),
        paid && uid ? hasEntitlement(fb, id) : Promise.resolve(ok(false)),
      ]);
      return ok({ listing, version, mine, owned: paid && ((entitled.ok && entitled.value) || mine) });
    },
    buy: (recipeId) => createTestOrder(fb, { recipeId }),
    recordInstall: (recipeId, version) => asUser(() => recordInstall(fb, { recipeId, version })),
    reportRun: (req) => asUser(() => reportRun(fb, req)),
    creatorSummary: () => creatorSummary(fb),
    async grantSeller() {
      const r = await demoStore(fb, { action: 'grantSeller' });
      const u = fb.auth.currentUser;
      if (r.ok && u) await emitFor(u);
      return r;
    },
  };
}
