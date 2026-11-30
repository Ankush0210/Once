// B10: Firebase init (local and hybrid), AI clients per build, Remote Config policy, auth info, receipts
// and the web store's external messages.
import { deleteApp } from 'firebase/app';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLICY } from '@once/ai';
import { REMOTE_DEFAULTS } from '@once/store-client';
import { aiClients, connectFirebase, downClient, resetFirebase } from '../src/shared/firebase';
import { authInfo } from '../src/shared/auth';
import { loadRc, policy, policyFromValues, resetRc, rcStatus } from '../src/shared/rc';
import { receiptSender } from '../src/shared/receipts';
import { local, session } from '../src/shared/storage';
import { handleExternal, storeOrigins } from '../src/sw/external';
import { chromeMock, EXT_ID } from './chrome-mock';

afterEach(() => { resetFirebase(); resetRc(); });

describe('Firebase init (LLD §11.6)', () => {
  it('local: demo project on the emulators, cloud AI unavailable with a reason', async () => {
    const h = connectFirebase({});
    expect(h.fb).toMatchObject({ local: true, emulators: true });
    expect(connectFirebase({})).toBe(h);              // once per context
    const c = await aiClients({ fb: h.fb!, fakeAi: false });
    expect(c.ok && c.value.fake).toBe(false);
    const cloud = c.ok ? c.value.cloud : undefined;
    expect(await cloud!.available()).toBe(false);
    expect((cloud as unknown as { reason?: string }).reason).toMatch(/demo-|config/i);
    await deleteApp(h.fb!.app);
  });

  it('hybrid: a real web config keeps AI on the real project while data stays on the emulators', async () => {
    const h = connectFirebase({
      VITE_FIREBASE_API_KEY: 'AIza-placeholder-for-test', VITE_FIREBASE_PROJECT_ID: 'once-hybrid-test', VITE_FIREBASE_APP_ID: '1:1:web:1',
      VITE_USE_EMULATORS: '1',
    });
    expect(h.fb).toMatchObject({ local: false, emulators: true, hybrid: true, dataProjectId: 'demo-once' });
    expect(h.fb!.app.options.projectId).toBe('once-hybrid-test');
    // Firestore, Auth, Functions and Storage use a second app on demo-once, the project the emulators, functions
    // and seed run under, so the panel reads what the functions write.
    for (const svc of [h.fb!.db, h.fb!.auth, h.fb!.functions, h.fb!.storage]) expect(svc.app.options.projectId).toBe('demo-once');
    // Firebase AI Logic is built on the real app: cloud (L2) reports available, with no reason.
    const c = await aiClients({ fb: h.fb!, fakeAi: false });
    const cloud = c.ok ? c.value.cloud : undefined;
    expect(c.ok && c.value.fake).toBe(false);
    expect(await cloud!.available()).toBe(true);
    expect((cloud as unknown as { reason?: string }).reason).toBeUndefined();
    await deleteApp(h.fb!.db.app);
    await deleteApp(h.fb!.app);
  });
});

describe('AI clients', () => {
  it('test builds use FakeAIClient for both levels, scripted from storage, re-read per call', async () => {
    await local.set('__fakeAiScript', { L1: { available: false, rules: [] }, L2: { rules: [{ json: { ok: 1 } }] } });
    const a = await aiClients({ fakeAi: true });
    expect(a.ok && a.value.fake).toBe(true);
    expect(a.ok && a.value.device.level).toBe('L1');
    expect(a.ok && await a.value.device.available()).toBe(false);
    // Every prompt is recorded for E2E (__fakeAiCalls): the consent preview is compared with what was sent.
    const g = a.ok ? await a.value.cloud.generate({ text: 'full prompt', userText: 'user part', estTokens: 1 }, { type: 'string' }) : undefined;
    expect(g).toMatchObject({ ok: true, value: { json: { ok: 1 } } });
    expect(await local.get('__fakeAiCalls')).toMatchObject([{ level: 'L2', text: 'full prompt', userText: 'user part' }]);
    await local.set('__fakeAiScript', { L1: { available: true, rules: [] } });
    const b = await aiClients({ fakeAi: true });
    expect(b.ok && await b.value.device.available()).toBe(true);
    await local.set('__fakeAiScript', { L1: { rules: [{ match: '(' }] } });
    expect((await aiClients({ fakeAi: true })).ok).toBe(false);
  });

  it('without Firebase every client is unavailable and says why', async () => {
    const c = await aiClients({ fakeAi: false, reason: 'no config' });
    const r = c.ok ? await c.value.cloud.generate({ text: 'x', userText: 'x', estTokens: 1 }, { type: 'string' }) : undefined;
    expect(r).toMatchObject({ ok: false, error: { code: 'CLOUD_UNAVAILABLE', message: 'no config' } });
    expect(downClient('L1', 'r').reason).toBe('r');
  });
});

describe('Remote Config policy', () => {
  it('defaults equal the client policy defaults, and fetched values flow into policy()', async () => {
    expect(policyFromValues(REMOTE_DEFAULTS)).toEqual(DEFAULT_POLICY);
    expect(policy()).toEqual(DEFAULT_POLICY);
    resetRc({ ...REMOTE_DEFAULTS, cloud_enabled: false, kill_switch_recipes: ['bad-one'], approval_ttl_hours: 2 });
    expect(policy()).toMatchObject({ cloudEnabled: false, killSwitch: ['bad-one'], approvalTtlHours: 2 });
  });

  it('keeps the defaults with a reason when there is no real project', async () => {
    expect(await loadRc()).toMatchObject({ source: 'defaults' });
    expect(await loadRc({ app: {} as never, local: true })).toMatchObject({ source: 'defaults', reason: expect.stringMatching(/local config/) });
    expect(rcStatus().source).toBe('defaults');
  });
});

describe('auth and receipts', () => {
  it('reports whether the user is anonymous or Google-linked', () => {
    const fb = { emulators: true, auth: { currentUser: { uid: 'u1', isAnonymous: true, providerData: [] } } } as never;
    expect(authInfo(fb)).toEqual({ uid: 'u1', anonymous: true, googleLinked: false, emulator: true });
    const linked = { emulators: false, auth: { currentUser: { uid: 'u1', isAnonymous: false, providerData: [{ providerId: 'google.com' }] } } } as never;
    expect(authInfo(linked).googleLinked).toBe(true);
  });

  it('sends nothing without Firebase or offline', async () => {
    const send = receiptSender(undefined);
    await expect(send({ recipeId: 'page-watcher', version: '1.0.0', ok: true, levels: { L0: 1, L1: 0, L2: 0 }, ms: 5 })).resolves.toBeUndefined();
    const offline = receiptSender({} as never, () => false);
    await expect(offline({ recipeId: 'page-watcher', version: '1.0.0', ok: true, levels: { L0: 1, L1: 0, L2: 0 }, ms: 5 })).resolves.toBeUndefined();
  });
});

describe('web store messages (externally_connectable)', () => {
  const store = 'http://localhost:5173';
  const origins = storeOrigins('demo-once', true);

  it('answers PING with the version and opens the install screen', async () => {
    const m = chromeMock() as unknown as { runtime: Record<string, unknown>; sidePanel: Record<string, unknown> };
    m.runtime.getManifest = () => ({ version: '0.1.0' });
    m.sidePanel.setOptions = vi.fn(async () => undefined);
    const sender = { origin: store, tab: { windowId: 1 } as chrome.tabs.Tab };
    expect(await handleExternal({ t: 'PING' }, sender, origins)).toEqual({ ok: true, version: '0.1.0' });
    const pending = handleExternal({ t: 'OPEN_INSTALL', recipeId: 'shop-reorder' }, sender, origins);
    expect(m.sidePanel.open).toHaveBeenCalledWith({ windowId: 1 });     // before any await: keeps the user gesture
    expect(await pending).toEqual({ ok: true });
    // The panel's default path is never changed; the panel follows a one-time route instead.
    expect(m.sidePanel.setOptions).not.toHaveBeenCalled();
    expect(await session.get('panelRoute')).toMatchObject({ path: '/install/shop-reorder' });
  });

  it('opens the install screen in a tab when the panel cannot open, leaving no route behind', async () => {
    const m = chromeMock();
    (m.sidePanel as unknown as Record<string, unknown>).setOptions = vi.fn(async () => undefined);
    m.sidePanel.open.mockRejectedValueOnce(new Error('needs a user gesture'));
    expect(await handleExternal({ t: 'OPEN_INSTALL', recipeId: 'shop-reorder' }, { origin: store, tab: { windowId: 1 } as chrome.tabs.Tab }, origins)).toEqual({ ok: true });
    expect(m.tabs.create).toHaveBeenCalledWith({ url: `chrome-extension://${EXT_ID}/sidepanel.html#/install/shop-reorder`, active: true });
    expect(await session.get('panelRoute')).toBeUndefined();
    expect((m.sidePanel as unknown as { setOptions: ReturnType<typeof vi.fn> }).setOptions).not.toHaveBeenCalled();
  });

  it('refuses other origins, unknown requests and bad recipe ids', async () => {
    expect(await handleExternal({ t: 'PING' }, { origin: 'https://evil.test' }, origins)).toMatchObject({ ok: false });
    expect(await handleExternal({ t: 'RUN', recipeId: 'x' }, { origin: store }, origins)).toMatchObject({ ok: false });
    expect(await handleExternal({ t: 'OPEN_INSTALL', recipeId: '../../x' }, { origin: store }, origins)).toMatchObject({ ok: false });
    expect(storeOrigins('once-prod', false)).toEqual(['https://once-prod.web.app', 'https://once-prod.firebaseapp.com']);
    expect(storeOrigins('demo-once', false)).toEqual([]);
  });
});
