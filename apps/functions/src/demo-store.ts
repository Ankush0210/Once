// demoStore (local emulators only, LLD §14.3): the two creator-demo steps that normally need real use.
// grantSeller lets the caller sell; that is normally earned in rankListings after other people's verified
// runs, so the grant is marked `demoSeller` and the app can say it was granted for the local demo.
// rankNow runs one ranking pass, because the hourly scheduler doesn't run on these emulators.
// Anywhere but the emulator both actions are refused before any read or write.
import type { z } from 'zod';
import { CALLABLES } from '@once/store-client/types';
import { db, FieldValue, isEmulator } from './lib/admin';
import { serverConfig } from './lib/config';
import { fail } from './lib/errors';
import { callable, type GuardedRequest } from './lib/guards';
import { googleLinked, rankAll } from './rank';

type DemoStoreReq = Pick<GuardedRequest<z.infer<typeof CALLABLES.demoStore.request>>, 'data' | 'caller'>;

export async function runDemoStore({ data, caller }: DemoStoreReq, emulator = isEmulator()): Promise<{ ok: true }> {
  if (!emulator) fail('PERMISSION_DENIED', 'demoStore works only on the local emulators.');
  if (data.action === 'rankNow') {
    await rankAll(db(), Date.now(), { minVerifiedRuns: serverConfig().sellerMinVerifiedRuns, isGoogle: googleLinked, keepDemoSellers: true });
    return { ok: true };
  }
  if (!caller.google) fail('GOOGLE_REQUIRED', 'Sign in with Google to sell.');
  const store = db();
  const ref = store.collection('users').doc(caller.uid);
  await store.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) {
      tx.update(ref, { sellerEligible: true, demoSeller: true });
      return;
    }
    // The same profile publishRecipe would create, so a later publish only bumps stats.listings.
    tx.set(ref, {
      displayName: (caller.token.name as string | undefined) ?? 'Creator',
      ...(caller.token.picture ? { photoURL: caller.token.picture } : {}),
      createdAt: FieldValue.serverTimestamp(),
      roles: [],
      trusted: false,
      sellerEligible: true,
      demoSeller: true,
      stats: { listings: 0, installs: 0, ratingAvg: 0 },
    });
  });
  return { ok: true };
}

export const demoStore = callable({ name: 'demoStore', schema: CALLABLES.demoStore.request }, (req) => runDemoStore(req));
