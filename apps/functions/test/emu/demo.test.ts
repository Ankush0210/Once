// Card C12 done-when on the emulator: demoControl needs the demo key (or admin), and demoPage serves the
// pages from demo/state with no caching.
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_DEMO_PAGE_STATE, render } from '../../../demo-apps/server/pages';
import { LOCAL_DEMO_KEY } from '../../src/demo';
import { anonymousUser, call, clearFirestore, emulatorsUp, googleUser, type TestUser } from './env';
import { getDoc, seedUser } from './seed';

const FUNCTIONS = `http://${process.env.ONCE_FUNCTIONS_EMULATOR_HOST ?? '127.0.0.1:5001'}/demo-once/us-central1`;
const page = (name: string) => fetch(`${FUNCTIONS}/demoPage/${name}`);

describe.skipIf(!emulatorsUp)('demoPage and demoControl on the emulator', () => {
  let user: TestUser;
  beforeEach(async () => {
    await clearFirestore();
    user = await anonymousUser();
  });

  it('renders the defaults when demo/state is missing', async () => {
    const res = await page('product');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toBe(render('product', DEFAULT_DEMO_PAGE_STATE));
    expect((await page('nope')).status).toBe(404);
  });

  it('refuses control without the key or an admin account', async () => {
    expect(await call('demoControl', { layout: 'v2' }, { user })).toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });
    expect(await call('demoControl', { layout: 'v2', key: 'wrong-key' }, { user })).toMatchObject({ ok: false, code: 'PERMISSION_DENIED' });
    expect(await call('demoControl', { layout: 'v2', key: LOCAL_DEMO_KEY })).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(await getDoc('demo/state')).toBeUndefined();
  });

  it('changes the pages with the key, and resets', async () => {
    const r = await call('demoControl', { layout: 'v2', price: 17.5, inStock: false, key: LOCAL_DEMO_KEY }, { user });
    const state = { ...DEFAULT_DEMO_PAGE_STATE, layout: 'v2', price: 17.5, inStock: false } as const;
    expect(r).toEqual({ ok: true, result: { state } });
    expect(await getDoc('demo/state')).toMatchObject(state);
    expect(await (await page('product')).text()).toBe(render('product', state));

    expect(await call('demoControl', { resultsPosted: true, key: LOCAL_DEMO_KEY }, { user })).toMatchObject({ result: { state: { ...state, resultsPosted: true } } });
    expect(await call('demoControl', { reset: true, key: LOCAL_DEMO_KEY }, { user })).toEqual({ ok: true, result: { state: DEFAULT_DEMO_PAGE_STATE } });
    expect(await (await page('results')).text()).toBe(render('results', DEFAULT_DEMO_PAGE_STATE));
    expect(await call('demoControl', { layout: 'v3', key: LOCAL_DEMO_KEY }, { user })).toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' });
  });

  it('lets an admin change the pages without the key', async () => {
    const admin = await googleUser('Admin');
    await seedUser(admin.uid, { roles: ['admin'] });
    expect(await call('demoControl', { layout: 'v2' }, { user: admin })).toMatchObject({ ok: true, result: { state: { layout: 'v2' } } });
  });
});
