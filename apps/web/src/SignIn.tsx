// "Sign in with Google". On the auth emulator (local or hybrid mode) it asks for an email and signs in a fake Google user.
import { useState } from 'react';
import { Button, Dialog } from '@once/ui';
import { useDeps, useUser } from './context';

export function SignInButton({ label = 'Sign in' }: { label?: string }) {
  const { api } = useDeps();
  const user = useUser();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();

  if (user?.google) {
    return (
      <span className="web-user">
        <span>{user.name}</span>
        <Button size="sm" variant="ghost" onClick={() => void api.signOut()}>Sign out</Button>
      </span>
    );
  }

  const signIn = async (e?: string, n?: string) => {
    const r = await api.signIn(e, n);
    if (r.ok) setOpen(false);
    else setError(r.error.message);
  };

  // Keyed on emulators, not local: hybrid mode (real AI Logic config + emulators) signs in on the emulator too.
  if (!api.emulators) {
    return (
      <span className="web-user">
        <Button size="sm" onClick={() => void signIn()}>{label}</Button>
        {error && <span role="alert" className="once-field__error">{error}</span>}
      </span>
    );
  }
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>{label}</Button>
      <Dialog
        open={open} title="Sign in (local)" onClose={() => setOpen(false)}
        description="This store runs against the local emulators, so Google sign-in is simulated with any email."
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => void signIn(email, name || undefined)} disabled={!email.trim()}>Sign in with local Google</Button>
          </>
        }
      >
        <div className="once-field">
          <label htmlFor="signin-email">Email</label>
          <input id="signin-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </div>
        <div className="once-field">
          <label htmlFor="signin-name">Display name (optional)</label>
          <input id="signin-name" type="text" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        </div>
        {error && <p role="alert" className="once-field__error">{error}</p>}
      </Dialog>
    </>
  );
}
