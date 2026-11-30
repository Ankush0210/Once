// The web store's data seam. Pages call StoreApi only; firebaseStoreApi wires it to @once/store-client,
// and tests pass an in-memory fake. Every method returns a Result and never throws.
import { GoogleAuthProvider, linkWithPopup, signInWithPopup, type User } from 'firebase/auth';
import { err, ok, type Result } from '@once/spec';
import {
  adminAction, createTestOrder, ensureSignedIn, getListing, getUserProfile, getVersion, hasEntitlement, homeShelves,
  iconUrl, isGoogleLinked, listByOwner, listReports, listReviews, listVersions, loadRemoteConfig, onUserChanged, reportListing,
  searchListings, signInLocalGoogle, signOut, storeError, toStoreError,
  type AdminActionRequest, type CreateTestOrderResponse, type HomeShelves, type Listing, type ListOptions, type OnceFirebase,
  type Report, type ReportListingRequest, type ReportListingResponse, type Review, type StoreError, type UserProfile, type Version,
} from '@once/store-client';

export type R<T> = Promise<Result<T, StoreError>>;

export interface WebUser {
  uid: string;
  name: string;
  /** Google-linked: needed to buy, publish and review. */
  google: boolean;
  admin: boolean;
}

export interface ListingDetail {
  listing: Listing;
  /** Fails with NOT_ENTITLED for a paid listing the viewer doesn't own. */
  version: Result<Version, StoreError>;
  /** Version history, newest first; empty when the viewer can't read the versions. */
  versions: Version[];
  reviews: Review[];
  /** Paid listing bought by (or made by) the viewer. */
  owned: boolean;
}

export interface ProfileView { user: UserProfile; listings: Listing[] }

export interface StoreApi {
  /** No real Firebase project (demo-once): AI Logic, App Check and Remote Config are off. */
  readonly local: boolean;
  /**
   * Data and sign-in go to the local emulators. True for a local config and for hybrid mode (a real config for
   * AI Logic plus VITE_USE_EMULATORS=1). Sign-in is then the emulator's and needs an email.
   */
  readonly emulators: boolean;
  home(): R<HomeShelves>;
  search(text: string, o?: ListOptions): R<Listing[]>;
  listing(id: string): R<ListingDetail>;
  /** Icon URL, or null. Separate from listing(): Storage retries a missing server for a long time. */
  icon(id: string): Promise<string | null>;
  profile(uid: string): R<ProfileView>;
  reports(): R<Report[]>;
  buy(recipeId: string): R<CreateTestOrderResponse>;
  report(req: ReportListingRequest): R<ReportListingResponse>;
  admin(req: AdminActionRequest): R<{ ok: true }>;
  user(): WebUser | null;
  onUser(cb: (u: WebUser | null) => void): () => void;
  /** Local (emulator) sign-in needs an email; the real one opens the Google popup. */
  signIn(email?: string, name?: string): R<WebUser>;
  signOut(): Promise<void>;
}

async function webUser(fb: OnceFirebase, u: User): Promise<WebUser> {
  const profile = await getUserProfile(fb, u.uid);
  const p = profile.ok ? profile.value : undefined;
  return {
    uid: u.uid,
    name: u.displayName ?? p?.displayName ?? (u.isAnonymous ? 'Guest' : u.email ?? 'Signed in'),
    google: isGoogleLinked(u),
    admin: !!p?.roles.includes('admin'),
  };
}

/** Real Google sign-in on the web: link to the anonymous user (keeps the uid), else sign in. [VERIFY in S5] */
export async function popupSignIn(fb: OnceFirebase): Promise<Result<User, StoreError>> {
  const provider = new GoogleAuthProvider();
  try {
    const current = fb.auth.currentUser;
    if (!current?.isAnonymous) return ok((await signInWithPopup(fb.auth, provider)).user);
    try {
      return ok((await linkWithPopup(current, provider)).user);
    } catch (e) {
      if ((e as { code?: string }).code !== 'auth/credential-already-in-use') throw e;
      return ok((await signInWithPopup(fb.auth, provider)).user);
    }
  } catch (e) {
    return err(toStoreError(e));
  }
}

export function firebaseStoreApi(fb: OnceFirebase): StoreApi {
  let current: WebUser | null = null;
  const listeners = new Set<(u: WebUser | null) => void>();
  const emit = (u: WebUser | null) => { current = u; listeners.forEach((cb) => cb(u)); };
  onUserChanged(fb, (u) => { if (!u) emit(null); else void webUser(fb, u).then(emit); });
  // Anonymous at first visit (LLD §11.6 step 4); reads of published listings work without it.
  void ensureSignedIn(fb).then((r) => { if (!r.ok) console.warn(`[once] anonymous sign-in failed: ${r.error.message}`); });

  let featured: Promise<string[]> | undefined;
  const featuredIds = () => (featured ??= loadRemoteConfig(fb).then((rc) => rc.values.featured_recipes));

  return {
    local: fb.local,
    emulators: fb.emulators,
    async home() {
      return homeShelves(fb, await featuredIds());
    },
    search: (text, o) => searchListings(fb, text, o),
    async listing(id) {
      const l = await getListing(fb, id);
      if (!l.ok) return l;
      const listing = l.value;
      const uid = fb.auth.currentUser?.uid;
      const paid = listing.price.amount > 0;
      const [version, versions, reviews, entitled] = await Promise.all([
        getVersion(fb, id, listing.latestVersion),
        listVersions(fb, id),
        listReviews(fb, id),
        paid && uid ? hasEntitlement(fb, id) : Promise.resolve(ok(false)),
      ]);
      return ok({
        listing, version, versions: versions.ok ? versions.value : [],
        reviews: reviews.ok ? reviews.value : [],
        owned: paid && ((entitled.ok && entitled.value) || listing.ownerUid === uid),
      });
    },
    icon: (id) => iconUrl(fb, id).then((r) => (r.ok ? r.value : null)),
    async profile(uid) {
      const [user, listings] = await Promise.all([getUserProfile(fb, uid), listByOwner(fb, uid)]);
      if (!user.ok) return user;
      return ok({ user: user.value, listings: listings.ok ? listings.value : [] });
    },
    reports: () => listReports(fb, 'open'),
    buy: (recipeId) => createTestOrder(fb, { recipeId }),
    report: (req) => reportListing(fb, req),
    admin: (req) => adminAction(fb, req),
    user: () => current,
    onUser(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async signIn(email, name) {
      // Emulator sign-in without an email would put every visitor in one shared blank account.
      const mail = email?.trim() ?? '';
      if (fb.emulators && !mail) return err(storeError('INVALID_ARGUMENT', 'Enter an email to sign in locally.'));
      const r = fb.emulators
        ? await signInLocalGoogle(fb, mail, name)
        : await popupSignIn(fb);
      if (!r.ok) return r;
      const u = await webUser(fb, r.value);
      emit(u);
      return ok(u);
    },
    signOut: () => signOut(fb),
  };
}
