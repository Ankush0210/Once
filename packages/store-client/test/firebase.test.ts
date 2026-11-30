import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  initializeApp: vi.fn((config: { projectId?: string }, name?: string) => ({ config, name, options: config })),
  initializeAppCheck: vi.fn(),
  ReCaptchaEnterpriseProvider: vi.fn(function (this: { key: string }, key: string) { this.key = key; }),
  CustomProvider: vi.fn(function (this: { opts: unknown }, opts: unknown) { this.opts = opts; }),
  getAuth: vi.fn((app?: unknown) => ({ kind: 'auth', app })),
  connectAuthEmulator: vi.fn(),
  getFirestore: vi.fn((app?: unknown) => ({ kind: 'db', app })),
  connectFirestoreEmulator: vi.fn(),
  getFunctions: vi.fn((app?: unknown) => ({ kind: 'functions', app })),
  connectFunctionsEmulator: vi.fn(),
  getStorage: vi.fn((app?: unknown) => ({ kind: 'storage', app })),
  connectStorageEmulator: vi.fn(),
}));
vi.mock('firebase/app', () => ({ initializeApp: m.initializeApp }));
vi.mock('firebase/app-check', () => ({
  initializeAppCheck: m.initializeAppCheck,
  ReCaptchaEnterpriseProvider: m.ReCaptchaEnterpriseProvider,
  CustomProvider: m.CustomProvider,
}));
vi.mock('firebase/auth', () => ({ getAuth: m.getAuth, connectAuthEmulator: m.connectAuthEmulator }));
vi.mock('firebase/firestore', () => ({ getFirestore: m.getFirestore, connectFirestoreEmulator: m.connectFirestoreEmulator }));
vi.mock('firebase/functions', () => ({ getFunctions: m.getFunctions, connectFunctionsEmulator: m.connectFunctionsEmulator }));
vi.mock('firebase/storage', () => ({ getStorage: m.getStorage, connectStorageEmulator: m.connectStorageEmulator }));

const { DATA_APP_NAME, initOnce, isLocalConfig, LOCAL_CONFIG, optionsFromEnv, viteEnv } = await import('../src/firebase');

const REAL = { apiKey: 'AIza-real', projectId: 'once-prod', appId: '1:2:web:3', authDomain: 'once-prod.firebaseapp.com' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  delete (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN;
});

describe('initOnce', () => {
  it('local by default: connects every emulator on the fixed ports, skips App Check with a note', () => {
    const fb = initOnce();
    expect(m.initializeApp).toHaveBeenCalledWith(LOCAL_CONFIG);
    expect(fb).toMatchObject({ emulators: true, local: true, appCheck: false });
    expect(m.connectAuthEmulator).toHaveBeenCalledWith(fb.auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    expect(m.connectFirestoreEmulator).toHaveBeenCalledWith(fb.db, '127.0.0.1', 8080);
    expect(m.connectFunctionsEmulator).toHaveBeenCalledWith(fb.functions, '127.0.0.1', 5001);
    expect(m.connectStorageEmulator).toHaveBeenCalledWith(fb.storage, '127.0.0.1', 9199);
    expect(m.initializeAppCheck).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/App Check skipped/));
  });

  it('real config without the flag: no emulators', () => {
    const fb = initOnce({ config: REAL });
    expect(fb).toMatchObject({ emulators: false, local: false });
    expect(m.connectFirestoreEmulator).not.toHaveBeenCalled();
  });

  it('useEmulators wins over the config', () => {
    expect(initOnce({ config: REAL, useEmulators: true }).emulators).toBe(true);
    expect(m.connectAuthEmulator).toHaveBeenCalled();
  });

  it('hybrid (real config + emulators): AI Logic, App Check and Remote Config on the real app; data on demo-once emulators', () => {
    const fb = initOnce({ config: REAL, useEmulators: true, appCheckDebugToken: 'dbg' });
    expect(fb).toMatchObject({ emulators: true, local: false, hybrid: true, appCheck: true, dataProjectId: 'demo-once' });
    // The real app carries the real config (AI Logic and Remote Config read it) and App Check.
    expect((fb.app as unknown as { options: { projectId: string } }).options.projectId).toBe('once-prod');
    expect(m.initializeAppCheck).toHaveBeenCalledWith(fb.app, expect.anything());
    // Data services use a second app on the local demo project, so they share the emulators' namespace with the
    // functions, the seed script and the rules tests.
    expect(m.initializeApp).toHaveBeenCalledWith(LOCAL_CONFIG, DATA_APP_NAME);
    const dataApp = m.initializeApp.mock.results[1]!.value as { options: { projectId: string } };
    expect(dataApp.options.projectId).toBe('demo-once');
    for (const svc of [fb.auth, fb.db, fb.functions, fb.storage]) expect((svc as unknown as { app: unknown }).app).toBe(dataApp);
    expect(m.connectFirestoreEmulator).toHaveBeenCalledWith(fb.db, '127.0.0.1', 8080);
    expect(m.connectFunctionsEmulator).toHaveBeenCalledWith(fb.functions, '127.0.0.1', 5001);
  });

  it('not hybrid: a single app for everything', () => {
    for (const fb of [initOnce(), initOnce({ config: REAL })]) {
      expect(fb.hybrid).toBe(false);
      expect((fb.db as unknown as { app: unknown }).app).toBe(fb.app);
    }
    expect(m.initializeApp).toHaveBeenCalledTimes(2);
    expect(initOnce().dataProjectId).toBe('demo-once');
    expect(initOnce({ config: REAL }).dataProjectId).toBe('once-prod');
  });

  it('App Check with reCAPTCHA Enterprise when a key exists; debug token set before init', () => {
    m.initializeAppCheck.mockImplementationOnce(() => {
      expect((globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN).toBe('dbg');
    });
    const fb = initOnce({ config: REAL, recaptchaSiteKey: 'site-key', appCheckDebugToken: 'dbg' });
    expect(fb.appCheck).toBe(true);
    expect(m.ReCaptchaEnterpriseProvider).toHaveBeenCalledWith('site-key');
    expect(m.initializeAppCheck).toHaveBeenCalledWith(fb.app, expect.objectContaining({ isTokenAutoRefreshEnabled: true }));
  });

  it('debug token alone turns App Check on with a no-op provider (no reCAPTCHA script loaded)', async () => {
    m.initializeAppCheck.mockImplementationOnce(() => {
      expect((globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN).toBe('dbg');
    });
    const fb = initOnce({ config: REAL, appCheckDebugToken: 'dbg' });
    expect(fb.appCheck).toBe(true);
    expect(m.ReCaptchaEnterpriseProvider).not.toHaveBeenCalled();
    expect(m.CustomProvider).toHaveBeenCalledTimes(1);
    const provider = m.initializeAppCheck.mock.calls[0]![1].provider as { opts: { getToken: () => Promise<unknown> } };
    await expect(provider.opts.getToken()).rejects.toThrow(/debug mode/);
  });

  it('no debug token and no key: App Check skipped with a note', () => {
    const fb = initOnce({ config: REAL });
    expect(fb.appCheck).toBe(false);
    expect(m.initializeAppCheck).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith(expect.stringMatching(/App Check skipped/));
  });

  it('region is passed to getFunctions', () => {
    initOnce({ region: 'europe-west1' });
    expect(m.getFunctions).toHaveBeenCalledWith(expect.anything(), 'europe-west1');
  });
});

describe('config detection', () => {
  it('isLocalConfig', () => {
    expect(isLocalConfig(LOCAL_CONFIG)).toBe(true);
    expect(isLocalConfig({ projectId: 'once-prod' })).toBe(true); // no apiKey
    expect(isLocalConfig({ apiKey: 'k', projectId: 'demo-x' })).toBe(true);
    expect(isLocalConfig(REAL)).toBe(false);
  });

  it('optionsFromEnv: empty .env → local config; flag parsing', () => {
    const o = optionsFromEnv({ VITE_FIREBASE_API_KEY: '', VITE_FIREBASE_PROJECT_ID: 'demo-once', VITE_USE_EMULATORS: '1', VITE_RECAPTCHA_ENTERPRISE_KEY: '' });
    expect(o).toEqual({ config: LOCAL_CONFIG, useEmulators: true, recaptchaSiteKey: undefined, appCheckDebugToken: undefined });
    expect(optionsFromEnv({}).useEmulators).toBeUndefined();
    expect(optionsFromEnv({ VITE_USE_EMULATORS: '0' }).useEmulators).toBe(false);
  });

  it('optionsFromEnv: real values pass through', () => {
    const o = optionsFromEnv({
      VITE_FIREBASE_API_KEY: 'AIza-real', VITE_FIREBASE_PROJECT_ID: 'once-prod', VITE_FIREBASE_APP_ID: '1:2:web:3',
      VITE_RECAPTCHA_ENTERPRISE_KEY: 'site', VITE_APPCHECK_DEBUG: 'dbg', DEV: true,
    });
    expect(o.config).toMatchObject({ apiKey: 'AIza-real', projectId: 'once-prod', appId: '1:2:web:3' });
    expect(o).toMatchObject({ recaptchaSiteKey: 'site', appCheckDebugToken: 'dbg' });
  });
});

// Regression: the App Check debug token from .env.local was used (and shipped) in production builds.
describe('App Check debug token is dev only', () => {
  it('optionsFromEnv(env) ignores the token unless env.DEV is true', () => {
    expect(optionsFromEnv({ VITE_APPCHECK_DEBUG: 'dbg', DEV: false, PROD: true }).appCheckDebugToken).toBeUndefined();
    expect(optionsFromEnv({ VITE_APPCHECK_DEBUG: 'dbg' }).appCheckDebugToken).toBeUndefined();
    expect(optionsFromEnv({ VITE_APPCHECK_DEBUG: 'dbg', DEV: 'true' }).appCheckDebugToken).toBeUndefined();
    expect(optionsFromEnv({ VITE_APPCHECK_DEBUG: 'dbg', DEV: true }).appCheckDebugToken).toBe('dbg');
  });

  it('a production env never turns App Check debug mode on', () => {
    initOnce(optionsFromEnv({ VITE_FIREBASE_API_KEY: 'AIza-real', VITE_FIREBASE_PROJECT_ID: 'once-prod', VITE_APPCHECK_DEBUG: 'dbg', DEV: false }));
    expect((globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN).toBeUndefined();
    expect(m.initializeAppCheck).not.toHaveBeenCalled();
  });

  it('optionsFromEnv() with no argument reads import.meta.env itself (bundle.test.ts checks the build output)', () => {
    expect(viteEnv()).toMatchObject({ DEV: true });
    expect(optionsFromEnv()).toMatchObject({ config: LOCAL_CONFIG, appCheckDebugToken: undefined });
  });
});
