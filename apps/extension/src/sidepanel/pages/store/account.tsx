// The signed-in account for store pages: one small observable per StoreApi, fed by onUserChanged and by the
// result of a sign-in (linking keeps the uid, so onAuthStateChanged does not fire again). Admin comes from
// users/{uid}.roles. Sign-in uses the Auth emulator's local Google account when emulators are on, otherwise
// chrome.identity (LLD §11.6 step 5) [VERIFY in S5: getAuthToken → linkWithCredential in a real project].
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import { isGoogleLinked } from '@once/store-client';
import { Button } from '@once/ui';
import type { StoreApi } from '../../state/services';

export interface Account {
  uid: string;
  name: string;
  /** Google-linked: needed to buy, review, reply and publish. */
  google: boolean;
  anonymous: boolean;
  admin: boolean;
}

interface AccountStore { get(): Account | null; subscribe(fn: () => void): () => void; setUser(u: User | null): void }

const stores = new WeakMap<StoreApi, AccountStore>();

function toAccount(u: User, admin = false): Account {
  return {
    uid: u.uid,
    name: u.displayName ?? (u.isAnonymous ? 'Guest' : u.email ?? 'Signed in'),
    google: isGoogleLinked(u),
    anonymous: u.isAnonymous,
    admin,
  };
}

function accountStore(store: StoreApi): AccountStore {
  const have = stores.get(store);
  if (have) return have;
  let current: Account | null = null;
  const subs = new Set<() => void>();
  const emit = (a: Account | null) => { current = a; subs.forEach((f) => f()); };
  const setUser = (u: User | null) => {
    if (!u) return emit(null);
    emit(toAccount(u, current?.uid === u.uid && current.admin));
    void store.getUserProfile(u.uid).then((p) => {
      if (current?.uid === u.uid) emit({ ...current, admin: p.ok && p.value.roles.includes('admin'), ...(p.ok && !u.displayName ? { name: p.value.displayName } : {}) });
    });
  };
  // Firebase calls back right away with the current user. Fakes may not return an unsubscribe; that is fine here.
  store.onUserChanged(setUser);
  const s: AccountStore = {
    get: () => current,
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    setUser,
  };
  stores.set(store, s);
  return s;
}

/** The current account (null while signed out or not yet known). */
export function useAccount(store: StoreApi): Account | null {
  const s = accountStore(store);
  return useSyncExternalStore(s.subscribe, s.get);
}

/** Sign-in goes through the Auth emulator (no real Google) when this context uses the emulators. */
export const usesLocalSignIn = (store: StoreApi): boolean => Boolean((store.fb as { emulators?: boolean }).emulators ?? store.local);

export async function signInGoogle(store: StoreApi, local?: { email: string; name?: string }): Promise<string | null> {
  const r = usesLocalSignIn(store)
    ? await store.signInLocalGoogle(local?.email ?? '', local?.name)
    : await store.signInWithChromeIdentity();
  if (!r.ok) return r.error.message;
  accountStore(store).setUser(r.value);
  return null;
}

export async function signOutAccount(store: StoreApi): Promise<void> {
  await store.signOut();
  accountStore(store).setUser(null);
  // Back to an anonymous session so reads keep working (LLD §11.6 step 4).
  const r = await store.ensureSignedIn();
  if (r.ok) accountStore(store).setUser(r.value);
}

/** "Sign in with Google" (or, locally, a test Google account on the Auth emulator). */
export function SignInGoogle({ store, why }: { store: StoreApi; why?: string }) {
  const local = usesLocalSignIn(store);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (local && !email.trim()) { setError('Enter an email for the local test account.'); return; }
    setBusy(true);
    const problem = await signInGoogle(store, { email: email.trim(), ...(name.trim() ? { name: name.trim() } : {}) });
    setBusy(false);
    setError(problem);
  };
  return (
    <form className="st-signin" onSubmit={(e) => void submit(e)} aria-label="Sign in with Google">
      {why && <p>{why}</p>}
      {local && (
        <>
          <p className="once-muted">Local mode: this signs in a test Google account on the Auth emulator. Nothing leaves this machine.</p>
          <div className="once-field">
            <label htmlFor="signin-email">Email</label>
            <input id="signin-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="once-field">
            <label htmlFor="signin-name">Display name (optional)</label>
            <input id="signin-name" type="text" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        </>
      )}
      <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in with Google'}</Button>
      {error && <p role="alert" className="once-field__error">{error}</p>}
    </form>
  );
}
