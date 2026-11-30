// demoStore is a local-emulator convenience: anywhere else it must refuse before touching any data.
import { describe, expect, it, vi } from 'vitest';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { fakeDb } from './fake-db';

const state = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../src/lib/admin', async (orig) => ({ ...(await orig<typeof import('../src/lib/admin')>()), db: () => state.db }));

const { runDemoStore } = await import('../src/demo-store');
const { storeCodeOf } = await import('../src/lib/errors');

const caller = (google: boolean) => ({ uid: 'u1', google, token: { uid: 'u1', name: 'Demo creator' } as unknown as DecodedIdToken });
const untouchable = new Proxy({}, { get: () => { throw new Error('the database was touched'); } });

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return storeCodeOf(e) ?? `untyped: ${String(e)}`;
  }
}

describe('demoStore', () => {
  it('is refused outside the emulator, for every action, before any read or write', async () => {
    state.db = untouchable;
    for (const action of ['grantSeller', 'rankNow'] as const) {
      expect(await codeOf(runDemoStore({ data: { action }, caller: caller(true) }, false))).toBe('PERMISSION_DENIED');
    }
  });

  it('grants selling only to a Google-linked caller, even on the emulator', async () => {
    const { db, docs } = fakeDb();
    state.db = db;
    expect(await codeOf(runDemoStore({ data: { action: 'grantSeller' }, caller: caller(false) }, true))).toBe('GOOGLE_REQUIRED');
    expect(docs.size).toBe(0);
  });
});
