// Card C3 done-when: a sample callable on the emulator with no App Check, no auth, anonymous where Google
// is required, and the rate limit exceeded (TESTING §8 "guards").
import { beforeAll, describe, expect, it } from 'vitest';
import { anonymousUser, call, clearFirestore, emulatorsUp, googleUser } from './env';

describe.skipIf(!emulatorsUp)('guards on the emulator', () => {
  beforeAll(clearFirestore);

  it('rejects a call without App Check', async () => {
    const user = await googleUser();
    expect(await call('guardProbe', {}, { user, appCheck: false })).toMatchObject({ ok: false, status: 'UNAUTHENTICATED', code: 'APP_CHECK' });
  });

  it('rejects a call without auth', async () => {
    expect(await call('guardProbe', {})).toMatchObject({ ok: false, status: 'UNAUTHENTICATED', code: 'UNAUTHENTICATED' });
  });

  it('rejects an anonymous account where Google is required', async () => {
    const user = await anonymousUser();
    expect(await call('guardProbe', {}, { user })).toMatchObject({ ok: false, status: 'FAILED_PRECONDITION', code: 'GOOGLE_REQUIRED' });
    expect(await call('publishRecipe', {}, { user })).toMatchObject({ ok: false, code: 'GOOGLE_REQUIRED' });
  });

  it('rejects input that does not match the schema', async () => {
    const user = await googleUser();
    expect(await call('guardProbe', { extra: 1 }, { user })).toMatchObject({ ok: false, status: 'INVALID_ARGUMENT', code: 'INVALID_ARGUMENT' });
  });

  it('allows 3 calls per hour, then RATE_LIMITED', async () => {
    const user = await googleUser();
    for (let i = 0; i < 3; i++) expect(await call('guardProbe', {}, { user })).toEqual({ ok: true, result: { uid: user.uid } });
    expect(await call('guardProbe', {}, { user })).toMatchObject({ ok: false, status: 'RESOURCE_EXHAUSTED', code: 'RATE_LIMITED' });
  });

  it('lets local clients (no reCAPTCHA, so no App Check token) reach store callables in the emulator', async () => {
    const user = await anonymousUser();
    const receipt = { recipeId: 'no-such-recipe', version: '1.0.0', ok: true, levels: { L0: 1, L1: 0, L2: 0 }, ms: 10 };
    expect(await call('reportRun', receipt, { user, appCheck: false })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
});
