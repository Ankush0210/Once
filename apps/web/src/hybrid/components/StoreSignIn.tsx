// Store sign-in for the Once page. On the auth emulator it asks for an email and signs in a local Google user
// (the same email gives the same account in the web page and the extension); otherwise the host's Google sign-in.
import { Button, Dialog } from '@once/ui';
import { useEffect, useId, useState } from 'react';
import type { HybridStore, StoreUser } from '../store/types';

export function useStoreUser(store?: HybridStore): StoreUser | null {
  const [user, setUser] = useState<StoreUser | null>(() => store?.user() ?? null);
  useEffect(() => {
    if (!store) return undefined;
    setUser(store.user());
    return store.onUser(setUser);
  }, [store]);
  return user;
}

export function StoreSignIn({ store, label = 'Sign in with Google', why }: { store?: HybridStore; label?: string; why?: string }) {
  const user = useStoreUser(store);
  const emailId = useId();
  const nameId = useId();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (!store) return <p className="once-muted o-small">The store is not connected here.</p>;
  if (user?.google) {
    return (
      <p className="o-signin o-small">
        <span>Signed in as <strong>{user.name}</strong></span>
        <Button size="sm" variant="ghost" onClick={() => void store.signOut()}>Sign out</Button>
      </p>
    );
  }

  const signIn = async (e?: string, n?: string) => {
    setBusy(true);
    setError(undefined);
    const r = await store.signIn(e, n);
    setBusy(false);
    if (r.ok) setOpen(false);
    else setError(r.error.message);
  };

  return (
    <div className="o-signin">
      {why && <p className="o-small">{why}</p>}
      <Button size="sm" onClick={() => (store.emulators ? setOpen(true) : void signIn())} disabled={busy}>{label}</Button>
      {!open && error && <p role="alert" className="o-error o-small">{error}</p>}
      {store.emulators && (
        <Dialog
          open={open} title="Sign in (local)" onClose={() => setOpen(false)}
          description="The store runs on the local emulators here, so Google sign-in is simulated with any email."
          footer={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => void signIn(email, name.trim() || undefined)} disabled={busy || !email.trim()}>Sign in with local Google</Button>
            </>
          }
        >
          <div className="once-field">
            <label htmlFor={emailId}>Email</label>
            <input id={emailId} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </div>
          <div className="once-field">
            <label htmlFor={nameId}>Display name (optional, shown on your listings)</label>
            <input id={nameId} type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </div>
          {error && <p role="alert" className="o-error o-small">{error}</p>}
        </Dialog>
      )}
    </div>
  );
}
