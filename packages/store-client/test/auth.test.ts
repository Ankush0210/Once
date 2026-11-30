import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  const credential = vi.fn((idToken: string | null, accessToken?: string) => ({ providerId: 'google.com', idToken, accessToken }));
  return {
    GoogleAuthProvider: { PROVIDER_ID: 'google.com', credential, credentialFromError: vi.fn(() => ({ providerId: 'google.com', fromError: true })) },
    linkWithCredential: vi.fn(),
    signInWithCredential: vi.fn(),
    signInAnonymously: vi.fn(),
    onAuthStateChanged: vi.fn(() => () => {}),
    signOut: vi.fn(),
  };
});
vi.mock('firebase/auth', () => m);

const a = await import('../src/auth');

const anonUser = { uid: 'anon1', isAnonymous: true, providerData: [] };
const googleUser = { uid: 'anon1', isAnonymous: false, providerData: [{ providerId: 'google.com' }] };
const makeFb = (currentUser: unknown, emulators = true) =>
  ({ auth: { currentUser, authStateReady: vi.fn(async () => {}) }, emulators }) as never;

beforeEach(() => vi.clearAllMocks());
afterEach(() => { delete (globalThis as { chrome?: unknown }).chrome; });

describe('ensureSignedIn', () => {
  it('keeps the restored user', async () => {
    expect(await a.ensureSignedIn(makeFb(googleUser))).toEqual({ ok: true, value: googleUser });
    expect(m.signInAnonymously).not.toHaveBeenCalled();
  });

  it('signs in anonymously at first run', async () => {
    m.signInAnonymously.mockResolvedValueOnce({ user: anonUser });
    expect(await a.ensureSignedIn(makeFb(null))).toEqual({ ok: true, value: anonUser });
  });

  it('maps failures', async () => {
    m.signInAnonymously.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'auth/network-request-failed' }));
    expect(await a.ensureSignedIn(makeFb(null))).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
  });
});

describe('localGoogleSub', () => {
  it('is the same id the seed gives its demo creators, so the app can sign in as them', async () => {
    const { localGoogleSub } = await import('../src/local-identity');
    expect(localGoogleSub(' Demo-Creator-1@Example.com ')).toBe('local-demo-creator-1-example-com');
    const seed = (await import('node:fs')).readFileSync(new URL('../../../scripts/seed-store.ts', import.meta.url), 'utf8');
    expect(seed).toContain('sub: localGoogleSub(email)');
  });
});

describe('signInLocalGoogle (emulator)', () => {
  it('links an unsigned fake Google id token to the anonymous user (uid kept)', async () => {
    m.linkWithCredential.mockResolvedValueOnce({ user: googleUser });
    const r = await a.signInLocalGoogle(makeFb(anonUser), ' Creator@Example.com ', 'Demo creator');
    expect(r).toEqual({ ok: true, value: googleUser });
    const token = JSON.parse(m.GoogleAuthProvider.credential.mock.calls[0]![0] as string);
    expect(token).toEqual({ sub: 'local-creator-example-com', email: 'creator@example.com', email_verified: true, name: 'Demo creator' });
    expect(m.linkWithCredential).toHaveBeenCalledWith(anonUser, expect.objectContaining({ providerId: 'google.com' }));
  });

  it('signs in to the existing account when the credential is already linked elsewhere', async () => {
    m.linkWithCredential.mockRejectedValueOnce(Object.assign(new Error('in use'), { code: 'auth/credential-already-in-use' }));
    m.signInWithCredential.mockResolvedValueOnce({ user: { ...googleUser, uid: 'other' } });
    const r = await a.signInLocalGoogle(makeFb(anonUser), 'a@b.c');
    expect(r).toMatchObject({ ok: true, value: { uid: 'other' } });
    expect(m.signInWithCredential).toHaveBeenCalledWith(expect.anything(), { providerId: 'google.com', fromError: true });
  });

  it('a stale saved session (e.g. after the emulators were reset) is signed out and replaced, not a failure', async () => {
    m.linkWithCredential.mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 'auth/user-token-expired' }));
    m.signInWithCredential.mockResolvedValueOnce({ user: googleUser });
    const r = await a.signInLocalGoogle(makeFb(anonUser), 'a@b.c');
    expect(r).toMatchObject({ ok: true, value: { uid: 'anon1' } });
    expect(m.signOut).toHaveBeenCalledTimes(1);
    expect(m.signInWithCredential).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ providerId: 'google.com' }));
  });

  it('signs in directly when there is no anonymous user', async () => {
    m.signInWithCredential.mockResolvedValueOnce({ user: googleUser });
    expect((await a.signInLocalGoogle(makeFb(null), 'a@b.c')).ok).toBe(true);
    expect(m.linkWithCredential).not.toHaveBeenCalled();
  });

  it('refuses outside the emulator', async () => {
    expect(await a.signInLocalGoogle(makeFb(anonUser, false), 'a@b.c')).toMatchObject({ ok: false, error: { code: 'FAILED_PRECONDITION' } });
    expect(m.GoogleAuthProvider.credential).not.toHaveBeenCalled();
  });

  it('other link errors are returned', async () => {
    m.linkWithCredential.mockRejectedValueOnce(Object.assign(new Error('bad'), { code: 'auth/invalid-credential' }));
    expect(await a.signInLocalGoogle(makeFb(anonUser), 'a@b.c')).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
  });
});

describe('signInDemoIdentity (emulator)', () => {
  it('switches to the seeded demo creator or the demo buyer, both invented example.com accounts', async () => {
    m.signInWithCredential.mockResolvedValueOnce({ user: googleUser }).mockResolvedValueOnce({ user: googleUser });
    expect((await a.signInDemoIdentity(makeFb(googleUser), 'creator')).ok).toBe(true);
    expect(JSON.parse(m.GoogleAuthProvider.credential.mock.calls[0]![0] as string)).toMatchObject({ email: 'demo-creator-1@example.com', name: 'Demo creator 1' });
    expect((await a.signInDemoIdentity(makeFb(googleUser), 'buyer')).ok).toBe(true);
    expect(JSON.parse(m.GoogleAuthProvider.credential.mock.calls[1]![0] as string)).toMatchObject({ email: 'demo-buyer@example.com', name: 'Demo buyer' });
    expect(Object.values(a.DEMO_IDENTITIES).every((d) => d.email.endsWith('@example.com'))).toBe(true);
  });

  it('refuses outside the emulator, before any credential is made', async () => {
    expect(await a.signInDemoIdentity(makeFb(anonUser, false), 'creator')).toMatchObject({ ok: false, error: { code: 'FAILED_PRECONDITION' } });
    expect(m.GoogleAuthProvider.credential).not.toHaveBeenCalled();
    expect(m.signInWithCredential).not.toHaveBeenCalled();
  });
});

describe('signInWithChromeIdentity', () => {
  it('uses the access token from chrome.identity', async () => {
    (globalThis as { chrome?: unknown }).chrome = { identity: { getAuthToken: vi.fn(async () => ({ token: 'tok' })) } };
    m.linkWithCredential.mockResolvedValueOnce({ user: googleUser });
    expect((await a.signInWithChromeIdentity(makeFb(anonUser))).ok).toBe(true);
    expect(m.GoogleAuthProvider.credential).toHaveBeenCalledWith(null, 'tok');
  });

  it('not available outside the extension; cancelled sign-in', async () => {
    expect(await a.signInWithChromeIdentity(makeFb(anonUser))).toMatchObject({ ok: false, error: { code: 'FAILED_PRECONDITION' } });
    (globalThis as { chrome?: unknown }).chrome = { identity: { getAuthToken: vi.fn(async () => undefined) } };
    expect(await a.signInWithChromeIdentity(makeFb(anonUser))).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
  });
});

describe('helpers', () => {
  it('isGoogleLinked and currentUid', () => {
    expect(a.isGoogleLinked(googleUser as never)).toBe(true);
    expect(a.isGoogleLinked(anonUser as never)).toBe(false);
    expect(a.isGoogleLinked(null)).toBe(false);
    expect(a.currentUid(makeFb(anonUser))).toBe('anon1');
    expect(a.currentUid(makeFb(null))).toBeNull();
  });
});
