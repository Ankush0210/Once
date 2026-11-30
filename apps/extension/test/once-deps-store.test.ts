// The store in the extension's Once app: the side panel gets one (publish, Get/Buy in test mode, Creator tab), signed in
// the extension's way; background runs get none, because store installs only run by hand (once-background.test.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OnceFirebase } from '@once/store-client';

const m = vi.hoisted(() => ({
  createHybridStore: vi.fn((_fb: unknown, _o?: { signIn?: (fb: unknown, email?: string, name?: string) => Promise<unknown> }) => ({ tag: 'store' })),
  signInWithGoogle: vi.fn(async () => ({ ok: true, value: { uid: 'u1' } })),
}));
vi.mock('@hybrid/store/firebase', () => ({ createHybridStore: m.createHybridStore }));
vi.mock('../src/shared/auth', () => ({ signInWithGoogle: m.signInWithGoogle }));
vi.mock('@once/ai/firebase-client', () => ({
  createFirebaseClients: () => {
    const c = { available: async () => false, reason: 'test' };
    return { device: c, cloud: c, builder: c };
  },
}));

const { extensionDeps } = await import('../src/once/deps');
const fb = { app: {}, emulators: true } as unknown as OnceFirebase;

beforeEach(() => vi.clearAllMocks());

describe('extensionDeps store', () => {
  it('the panel carries the store, made from the same Firebase connection', () => {
    const deps = extensionDeps('panel', fb, { dev: false });
    expect(deps.store).toEqual({ tag: 'store' });
    expect(m.createHybridStore).toHaveBeenCalledWith(fb, expect.objectContaining({ signIn: expect.any(Function) }));
  });

  it('signs in the extension way: the emulator account by email, else chrome.identity (signInWithGoogle)', async () => {
    extensionDeps('panel', fb, { dev: false });
    const signIn = m.createHybridStore.mock.calls[0]![1]!.signIn!;
    await signIn(fb, 'demo-buyer@example.com', 'Demo buyer');
    expect(m.signInWithGoogle).toHaveBeenCalledWith(fb, { email: 'demo-buyer@example.com', displayName: 'Demo buyer' });
  });

  it('background runs and a context without Firebase get no store', () => {
    expect(extensionDeps('offscreen', fb, { dev: false }).store).toBeUndefined();
    expect(extensionDeps('panel', undefined, { dev: false }).store).toBeUndefined();
    expect(m.createHybridStore).not.toHaveBeenCalled();
  });
});
