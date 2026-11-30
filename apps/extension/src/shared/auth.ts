// Auth in the extension (B10, LLD §11.6 steps 4–5): anonymous at first run, then "Sign in with Google", which
// links the anonymous uid. Against the auth emulator (local and hybrid runs) Google sign-in uses the emulator's
// local Google account; with real auth it goes through chrome.identity [VERIFY in S5].
import type { User } from 'firebase/auth';
import {
  ensureSignedIn, isGoogleLinked, signInLocalGoogle, signInWithChromeIdentity, type OnceFirebase, type StoreError,
} from '@once/store-client';
import type { Result } from '@once/spec';

export const LOCAL_GOOGLE_EMAIL = 'creator@example.com';

export const startAuth = (fb: OnceFirebase): Promise<Result<User, StoreError>> => ensureSignedIn(fb);

export async function signInWithGoogle(fb: OnceFirebase, o: { email?: string; displayName?: string } = {}): Promise<Result<User, StoreError>> {
  await ensureSignedIn(fb);                         // there is always an anonymous user to link
  return fb.emulators ? signInLocalGoogle(fb, o.email ?? LOCAL_GOOGLE_EMAIL, o.displayName) : signInWithChromeIdentity(fb);
}

export interface AuthInfo { uid: string | null; anonymous: boolean; googleLinked: boolean; emulator: boolean }

export function authInfo(fb: OnceFirebase): AuthInfo {
  const u = fb.auth.currentUser;
  return { uid: u?.uid ?? null, anonymous: u?.isAnonymous ?? false, googleLinked: isGoogleLinked(u), emulator: fb.emulators };
}
