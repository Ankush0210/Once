// Auth helpers (LLD §11.6 steps 4–5): anonymous first, then link Google so the uid is kept.
import {
  GoogleAuthProvider, linkWithCredential, onAuthStateChanged, signInAnonymously, signInWithCredential,
  signOut as firebaseSignOut, type OAuthCredential, type User,
} from 'firebase/auth';
import { err, ok, type Result } from '@once/spec';
import { storeError, toStoreError } from './errors';
import type { OnceFirebase } from './firebase';
import type { StoreError } from './types';
import { localGoogleSub } from './local-identity';

type AuthCtx = Pick<OnceFirebase, 'auth' | 'emulators'>;

export const isGoogleLinked = (user: Pick<User, 'providerData'> | null | undefined): boolean =>
  !!user?.providerData.some((p) => p.providerId === GoogleAuthProvider.PROVIDER_ID);

export const currentUid = (fb: Pick<OnceFirebase, 'auth'>): string | null => fb.auth.currentUser?.uid ?? null;

export const onUserChanged = (fb: Pick<OnceFirebase, 'auth'>, cb: (user: User | null) => void): (() => void) =>
  onAuthStateChanged(fb.auth, cb);

/** Restores the saved session, or signs in anonymously at first run. */
export async function ensureSignedIn(fb: Pick<OnceFirebase, 'auth'>): Promise<Result<User, StoreError>> {
  try {
    await fb.auth.authStateReady();
    if (fb.auth.currentUser) return ok(fb.auth.currentUser);
    return ok((await signInAnonymously(fb.auth)).user);
  } catch (e) {
    return err(toStoreError(e));
  }
}

/** Links the credential to the anonymous user (keeps the uid), or signs in to the existing Google account. */
const STALE_SESSION = new Set(['auth/user-token-expired', 'auth/user-not-found', 'auth/invalid-user-token', 'auth/user-disabled']);

export async function signInWithGoogleCredential(fb: Pick<OnceFirebase, 'auth'>, credential: OAuthCredential): Promise<Result<User, StoreError>> {
  try {
    const current = fb.auth.currentUser;
    if (!current?.isAnonymous) return ok((await signInWithCredential(fb.auth, credential)).user);
    try {
      return ok((await linkWithCredential(current, credential)).user);
    } catch (e) {
      const code = (e as { code?: string }).code;
      // A saved anonymous session the auth server no longer knows (expired, deleted, or the emulators were reset):
      // start over with the Google account instead of failing the sign-in.
      if (code && STALE_SESSION.has(code)) {
        await firebaseSignOut(fb.auth);
        return ok((await signInWithCredential(fb.auth, credential)).user);
      }
      if (code !== 'auth/credential-already-in-use') throw e;
      // [VERIFY in S5] the anonymous uid's local data is not merged into the existing account.
      const existing = GoogleAuthProvider.credentialFromError(e as Parameters<typeof GoogleAuthProvider.credentialFromError>[0]);
      return ok((await signInWithCredential(fb.auth, existing ?? credential)).user);
    }
  } catch (e) {
    return err(toStoreError(e));
  }
}

/**
 * Emulator only: "Sign in with Google" without Google. The auth emulator accepts an unsigned JSON id token,
 * so local runs get a real google.com-linked user (needed for publish, reviews and orders).
 */
export function signInLocalGoogle(fb: AuthCtx, email: string, displayName?: string): Promise<Result<User, StoreError>> {
  if (!fb.emulators) {
    return Promise.resolve(err(storeError('FAILED_PRECONDITION', 'Local Google sign-in works only against the auth emulator.')));
  }
  const normalized = email.trim().toLowerCase();
  const idToken = JSON.stringify({
    sub: localGoogleSub(normalized),
    email: normalized,
    email_verified: true,
    ...(displayName ? { name: displayName } : {}),
  });
  return signInWithGoogleCredential(fb, GoogleAuthProvider.credential(idToken));
}

/**
 * Emulator only: one-browser demo of both sides of a sale. The creator is the seed's "Demo creator 1" (the seed makes
 * it seller-eligible in the emulator); buying your own listing is refused, so the buyer is a second invented account.
 */
export const DEMO_IDENTITIES = {
  creator: { email: 'demo-creator-1@example.com', name: 'Demo creator 1' },
  buyer: { email: 'demo-buyer@example.com', name: 'Demo buyer' },
} as const;
export type DemoRole = keyof typeof DEMO_IDENTITIES;

export function signInDemoIdentity(fb: AuthCtx, role: DemoRole): Promise<Result<User, StoreError>> {
  if (!fb.emulators) return Promise.resolve(err(storeError('FAILED_PRECONDITION', 'Demo accounts exist only in the local emulators.')));
  const d = DEMO_IDENTITIES[role];
  return signInLocalGoogle(fb, d.email, d.name);
}

interface ChromeIdentity {
  getAuthToken(details: { interactive: boolean }): Promise<string | { token?: string } | undefined>;
}

/** Production path in the extension: chrome.identity token → Google credential. */
export async function signInWithChromeIdentity(fb: Pick<OnceFirebase, 'auth'>): Promise<Result<User, StoreError>> {
  const identity = (globalThis as { chrome?: { identity?: ChromeIdentity } }).chrome?.identity;
  if (!identity) return err(storeError('FAILED_PRECONDITION', 'chrome.identity is not available in this context.'));
  try {
    // [VERIFY in S5] getAuthToken (OAuth client in the manifest) returns an access token that
    // GoogleAuthProvider.credential(null, token) accepts for linkWithCredential/signInWithCredential.
    const res = await identity.getAuthToken({ interactive: true });
    const token = typeof res === 'string' ? res : res?.token;
    if (!token) return err(storeError('UNAUTHENTICATED', 'Google sign-in was cancelled.'));
    return signInWithGoogleCredential(fb, GoogleAuthProvider.credential(null, token));
  } catch (e) {
    return err(toStoreError(e));
  }
}

export async function signOut(fb: Pick<OnceFirebase, 'auth'>): Promise<void> {
  await firebaseSignOut(fb.auth);
}
