// Local Google sign-in against the real auth emulator. Run with: pnpm --filter @once/store-client test:emu
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureSignedIn, isGoogleLinked, signInLocalGoogle, signOut } from '../../src/auth';
import { initOnce } from '../../src/firebase';
import { requireEmulators } from './env';

describe('auth on the emulator', () => {
  beforeAll(requireEmulators);

  it('anonymous first, then a linked google.com account that keeps the uid', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const fb = initOnce({ useEmulators: true });
    const anon = await ensureSignedIn(fb);
    expect(anon.ok && anon.value.isAnonymous).toBe(true);
    const uid = anon.ok ? anon.value.uid : '';

    const linked = await signInLocalGoogle(fb, `creator-${Date.now()}@example.com`, 'Demo creator');
    expect(linked.ok && { uid: linked.value.uid, google: isGoogleLinked(linked.value) }).toEqual({ uid, google: true });

    // Same email from a fresh anonymous session signs in to the existing account.
    const email = linked.ok ? linked.value.email ?? '' : '';
    await signOut(fb);
    const anon2 = await ensureSignedIn(fb);
    expect(anon2.ok && anon2.value.uid).not.toBe(uid);
    const again = await signInLocalGoogle(fb, email);
    expect(again.ok && again.value.uid).toBe(uid);
  });
});
