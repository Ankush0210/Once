import { afterAll, beforeAll, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { getMetadata, ref, uploadBytes, type FirebaseStorage } from 'firebase/storage';
import { createEnv } from './env';

// TESTING.md §7, case 13.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let env: RulesTestEnvironment;

const anon = (): FirebaseStorage => env.unauthenticatedContext().storage() as unknown as FirebaseStorage;
const as = (uid: string): FirebaseStorage => env.authenticatedContext(uid).storage() as unknown as FirebaseStorage;

beforeAll(async () => {
  env = await createEnv();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const storage = ctx.storage() as unknown as FirebaseStorage;
    await uploadBytes(ref(storage, 'icons/free.png'), PNG, { contentType: 'image/png' });
    await uploadBytes(ref(storage, 'private/secret.txt'), PNG);
  });
});

afterAll(async () => {
  await env.cleanup();
});

describe('storage', () => {
  it('13: icons are publicly readable', async () => {
    await assertSucceeds(getMetadata(ref(anon(), 'icons/free.png')));
    await assertSucceeds(getMetadata(ref(as('carol'), 'icons/free.png')));
  });

  it('13: clients cannot write icons, even the listing owner', async () => {
    await assertFails(uploadBytes(ref(anon(), 'icons/free.png'), PNG, { contentType: 'image/png' }));
    await assertFails(uploadBytes(ref(as('alice'), 'icons/free.png'), PNG, { contentType: 'image/png' }));
    await assertFails(uploadBytes(ref(as('alice'), 'icons/new.png'), PNG, { contentType: 'image/png' }));
  });

  it('everything outside icons/ is closed', async () => {
    await assertFails(getMetadata(ref(anon(), 'private/secret.txt')));
    await assertFails(uploadBytes(ref(as('alice'), 'private/other.txt'), PNG));
  });
});
