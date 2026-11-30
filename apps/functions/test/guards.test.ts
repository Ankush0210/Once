// Callable guards (card C3) with a mocked Admin SDK. The same cases run on the emulator in test/emu.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { CALLABLES } from '@once/store-client/types';
import { fakeDb } from './fake-db';

const state = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../src/lib/admin', async (orig) => ({ ...(await orig<typeof import('../src/lib/admin')>()), db: () => state.db }));

const { assertNotBanned, callable, guard, isGoogleLinked } = await import('../src/lib/guards');
const { storeCodeOf } = await import('../src/lib/errors');

const anonToken = { uid: 'anon1', firebase: { sign_in_provider: 'anonymous', identities: {} } };
const googleToken = { uid: 'g1', name: 'Demo creator', firebase: { sign_in_provider: 'google.com', identities: { 'google.com': ['123'] } } };

function req(data: unknown, opts: { auth?: object | null; app?: boolean } = {}): CallableRequest<unknown> {
  const token = opts.auth === undefined ? googleToken : opts.auth;
  return {
    data,
    rawRequest: {} as CallableRequest['rawRequest'],
    acceptsStreaming: false,
    ...(token ? { auth: { uid: (token as { uid: string }).uid, token, rawToken: 'x' } } : {}),
    ...(opts.app === false ? {} : { app: { appId: 'app', token: {} } }),
  } as unknown as CallableRequest<unknown>;
}

const spec = { name: 'probe', schema: z.object({ n: z.number() }).strict(), rateLimit: null };

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return storeCodeOf(e) ?? `untyped: ${String(e)}`;
  }
}

beforeEach(() => {
  state.db = fakeDb().db;
  delete process.env.FUNCTIONS_EMULATOR;
});
afterEach(() => {
  delete process.env.FUNCTIONS_EMULATOR;
});

describe('guard', () => {
  it('rejects a request without App Check', async () => {
    expect(await codeOf(guard(spec, req({ n: 1 }, { app: false })))).toBe('APP_CHECK');
  });

  it('lets local emulator requests without App Check through, unless the spec says always', async () => {
    process.env.FUNCTIONS_EMULATOR = 'true';
    expect(await codeOf(guard(spec, req({ n: 1 }, { app: false })))).toBe('ok');
    expect(await codeOf(guard({ ...spec, appCheck: 'always' }, req({ n: 1 }, { app: false })))).toBe('APP_CHECK');
  });

  it('rejects a request without auth', async () => {
    expect(await codeOf(guard(spec, req({ n: 1 }, { auth: null })))).toBe('UNAUTHENTICATED');
  });

  it('rejects anonymous accounts where Google is required', async () => {
    expect(await codeOf(guard({ ...spec, auth: 'google' }, req({ n: 1 }, { auth: anonToken })))).toBe('GOOGLE_REQUIRED');
    expect(await codeOf(guard({ ...spec, auth: 'google' }, req({ n: 1 })))).toBe('ok');
    expect(await codeOf(guard(spec, req({ n: 1 }, { auth: anonToken })))).toBe('ok');
  });

  it('parses input with the spec schema and reports issues', async () => {
    const e = await guard(spec, req({ n: 'x' })).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'invalid-argument', details: { code: 'INVALID_ARGUMENT', detail: [expect.objectContaining({ path: ['n'] })] } });
    await expect(guard(spec, req({ n: 2 }))).resolves.toMatchObject({ data: { n: 2 }, caller: { uid: 'g1', google: true } });
  });

  it('rejects run receipts that carry content fields (card C6)', async () => {
    const receipt = { recipeId: 'page-watcher', version: '1.0.0', ok: true, levels: { L0: 2, L1: 1, L2: 0 }, ms: 1200 };
    const s = { name: 'reportRun', schema: CALLABLES.reportRun.request, rateLimit: null };
    expect(await codeOf(guard(s, req(receipt)))).toBe('ok');
    expect(await codeOf(guard(s, req({ ...receipt, text: 'page content' })))).toBe('INVALID_ARGUMENT');
    expect(await codeOf(guard(s, req({ ...receipt, levels: { ...receipt.levels, output: 'x' } })))).toBe('INVALID_ARGUMENT');
  });

  it('applies the rate limit after the other checks', async () => {
    const limited = { ...spec, rateLimit: { max: 2, windowMs: 3_600_000 } };
    expect(await codeOf(guard(limited, req({ n: 1 })))).toBe('ok');
    expect(await codeOf(guard(limited, req({ n: 'bad' })))).toBe('INVALID_ARGUMENT'); // not counted
    expect(await codeOf(guard(limited, req({ n: 1 })))).toBe('ok');
    expect(await codeOf(guard(limited, req({ n: 1 })))).toBe('RATE_LIMITED');
  });

  it('uses RATE_LIMITS by name when the spec gives none', async () => {
    const s = { name: 'publishRecipe', schema: z.object({}) };
    for (let i = 0; i < 10; i++) expect(await codeOf(guard(s, req({})))).toBe('ok');
    expect(await codeOf(guard(s, req({})))).toBe('RATE_LIMITED');
  });
});

describe('isGoogleLinked', () => {
  it('accepts google.com sign-in or a linked google.com identity', () => {
    expect(isGoogleLinked(googleToken as never)).toBe(true);
    expect(isGoogleLinked({ firebase: { sign_in_provider: 'anonymous', identities: { 'google.com': ['1'] } } } as never)).toBe(true);
    expect(isGoogleLinked(anonToken as never)).toBe(false);
    expect(isGoogleLinked({} as never)).toBe(false);
  });
});

describe('callable', () => {
  it('runs the guards before the handler and passes typed errors through', async () => {
    const handler = vi.fn(async ({ data }: { data: { n: number } }) => ({ doubled: data.n * 2 }));
    const fn = callable(spec, handler);
    await expect(fn.run(req({ n: 4 }))).resolves.toEqual({ doubled: 8 });
    expect(await codeOf(fn.run(req({ n: 4 }, { auth: null })))).toBe('UNAUTHENTICATED');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('hides unexpected errors behind INTERNAL', async () => {
    const fn = callable(spec, async () => {
      throw new Error('secret stack detail');
    });
    const e = await fn.run(req({ n: 1 })).catch((x: unknown) => x);
    expect(storeCodeOf(e)).toBe('INTERNAL');
    expect(String((e as Error).message)).not.toContain('secret');
  });
});

describe('assertNotBanned', () => {
  it('rejects banned users only', async () => {
    const { db } = fakeDb({ 'users/bad': { banned: true }, 'users/good': { banned: false } });
    expect(await codeOf(assertNotBanned(db, 'bad'))).toBe('BANNED');
    expect(await codeOf(assertNotBanned(db, 'good'))).toBe('ok');
    expect(await codeOf(assertNotBanned(db, 'new'))).toBe('ok');
  });
});
