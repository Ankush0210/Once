// Firebase init shared by the extension and the web store (LLD §11.6). Call once per context and pass the
// result around. Remote Config is loaded separately (remote-config.ts); getAI belongs to packages/ai.
import { initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { CustomProvider, initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';
import { connectStorageEmulator, getStorage, type FirebaseStorage } from 'firebase/storage';

export const PROJECT_ID = 'demo-once';
/** Name of the second app used in hybrid mode for the emulated data services (Auth, Firestore, Functions, Storage). */
export const DATA_APP_NAME = 'once-local-data';
export const EMULATOR_PORTS = { auth: 9099, firestore: 8080, functions: 5001, storage: 9199 } as const;

/** Config used when .env.local has no real Firebase project: everything goes to the emulators. */
export const LOCAL_CONFIG: FirebaseOptions = {
  apiKey: 'demo-api-key',
  authDomain: `${PROJECT_ID}.firebaseapp.com`,
  projectId: PROJECT_ID,
  storageBucket: `${PROJECT_ID}.appspot.com`,
  appId: 'demo-app',
};

/** No real project: missing apiKey or a `demo-` project id (emulator-only by Firebase convention). */
export const isLocalConfig = (c: FirebaseOptions): boolean =>
  !c.apiKey || c.apiKey === LOCAL_CONFIG.apiKey || !c.projectId || c.projectId.startsWith('demo-');

export interface InitOptions {
  config?: FirebaseOptions;
  /** Default: true when the config is local. */
  useEmulators?: boolean;
  emulatorHost?: string;
  /** Optional. Needed only for real visitors of the hosted web store; extension pages can't run reCAPTCHA. */
  recaptchaSiteKey?: string;
  /**
   * Debug token from the Firebase console (accepted by the contest rules). Enough on its own for App Check.
   * Dev builds only: anyone holding it gets valid App Check tokens, so it must never ship (optionsFromEnv drops it).
   */
  appCheckDebugToken?: string;
  region?: string;
}

export interface OnceFirebase {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
  storage: FirebaseStorage;
  emulators: boolean;
  /** No real project config (see isLocalConfig): Remote Config and cloud AI are unavailable. */
  local: boolean;
  /**
   * Hybrid testing mode: a real web config plus emulators. `app` is the real project (Firebase AI Logic, App Check,
   * Remote Config); auth, db, functions and storage belong to a second app on the local demo project, so they share
   * the emulators' namespace with the functions, the seed script and the rules tests.
   */
  hybrid: boolean;
  /** Project id the data services (and so the functions emulator URLs) use. */
  dataProjectId: string;
  appCheck: boolean;
}

type Env = Record<string, string | boolean | undefined>;
const str = (v: string | boolean | undefined): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const flag = (v: string | boolean | undefined): boolean | undefined =>
  v === undefined || v === '' ? undefined : v === true || v === '1' || v === 'true';

type ViteMeta = { env: Env };

/**
 * The Vite variables initOnce needs, each read as a literal `import.meta.env.NAME` so Vite inlines only that value.
 * Passing `import.meta.env` itself makes Vite inline every VITE_ variable, the App Check debug token included.
 * The debug token is dev only (LLD §11.6): a production build turns `import.meta.env.DEV` into `false`, and the
 * bundler drops the token with the dead branch. Outside Vite (plain Node) there is no `import.meta.env`: returns {}.
 */
export function viteEnv(): Env {
  try {
    return {
      DEV: (import.meta as unknown as ViteMeta).env.DEV,
      VITE_FIREBASE_API_KEY: (import.meta as unknown as ViteMeta).env.VITE_FIREBASE_API_KEY,
      VITE_FIREBASE_PROJECT_ID: (import.meta as unknown as ViteMeta).env.VITE_FIREBASE_PROJECT_ID,
      VITE_FIREBASE_AUTH_DOMAIN: (import.meta as unknown as ViteMeta).env.VITE_FIREBASE_AUTH_DOMAIN,
      VITE_FIREBASE_STORAGE_BUCKET: (import.meta as unknown as ViteMeta).env.VITE_FIREBASE_STORAGE_BUCKET,
      VITE_FIREBASE_APP_ID: (import.meta as unknown as ViteMeta).env.VITE_FIREBASE_APP_ID,
      VITE_FIREBASE_MESSAGING_SENDER_ID: (import.meta as unknown as ViteMeta).env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      VITE_USE_EMULATORS: (import.meta as unknown as ViteMeta).env.VITE_USE_EMULATORS,
      VITE_RECAPTCHA_ENTERPRISE_KEY: (import.meta as unknown as ViteMeta).env.VITE_RECAPTCHA_ENTERPRISE_KEY,
      VITE_APPCHECK_DEBUG: (import.meta as unknown as ViteMeta).env.DEV
        ? (import.meta as unknown as ViteMeta).env.VITE_APPCHECK_DEBUG
        : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Maps Vite env to InitOptions. Empty values fall back to LOCAL_CONFIG. Call it with no argument (see viteEnv);
 * passing `import.meta.env` still works but puts every VITE_ value in the bundle. Either way the App Check debug
 * token is used only when `env.DEV` is true, so a production build never turns debug mode on.
 */
export function optionsFromEnv(env: Env = viteEnv()): InitOptions {
  const apiKey = str(env.VITE_FIREBASE_API_KEY);
  const projectId = str(env.VITE_FIREBASE_PROJECT_ID);
  const config: FirebaseOptions = apiKey && projectId && !projectId.startsWith('demo-')
    ? {
        apiKey,
        projectId,
        authDomain: str(env.VITE_FIREBASE_AUTH_DOMAIN),
        storageBucket: str(env.VITE_FIREBASE_STORAGE_BUCKET),
        appId: str(env.VITE_FIREBASE_APP_ID),
        messagingSenderId: str(env.VITE_FIREBASE_MESSAGING_SENDER_ID),
      }
    : { ...LOCAL_CONFIG, projectId: projectId ?? PROJECT_ID };
  return {
    config,
    useEmulators: flag(env.VITE_USE_EMULATORS),
    recaptchaSiteKey: str(env.VITE_RECAPTCHA_ENTERPRISE_KEY),
    appCheckDebugToken: env.DEV === true ? str(env.VITE_APPCHECK_DEBUG) : undefined,
  };
}

export function initOnce(opts: InitOptions = {}): OnceFirebase {
  const config = opts.config ?? LOCAL_CONFIG;
  const local = isLocalConfig(config);
  const emulators = opts.useEmulators ?? local;
  const app = initializeApp(config);
  const hybrid = !local && emulators;
  const dataApp = hybrid ? initializeApp(LOCAL_CONFIG, DATA_APP_NAME) : app;

  // App Check: a debug token alone is enough. In debug mode the SDK exchanges the token itself and only calls the
  // provider's initialize(); a reCAPTCHA provider would load Google's script there, which extension pages block,
  // so without a site key we pass a no-op provider that is never asked for a token.
  let appCheck = false;
  if (opts.appCheckDebugToken || opts.recaptchaSiteKey) {
    if (opts.appCheckDebugToken) {
      (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN = opts.appCheckDebugToken;
    }
    const provider = opts.recaptchaSiteKey
      ? new ReCaptchaEnterpriseProvider(opts.recaptchaSiteKey)
      : new CustomProvider({ getToken: () => Promise.reject(new Error('App Check debug mode: provider not used')) });
    initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: true });
    appCheck = true;
  } else {
    console.info('[once] App Check skipped: no debug token or reCAPTCHA key (local run).');
  }

  const auth = getAuth(dataApp);
  const db = getFirestore(dataApp);
  const functions = getFunctions(dataApp, opts.region);
  const storage = getStorage(dataApp);
  if (emulators) {
    const host = opts.emulatorHost ?? '127.0.0.1';
    connectAuthEmulator(auth, `http://${host}:${EMULATOR_PORTS.auth}`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, EMULATOR_PORTS.firestore);
    connectFunctionsEmulator(functions, host, EMULATOR_PORTS.functions);
    connectStorageEmulator(storage, host, EMULATOR_PORTS.storage);
  }
  const dataProjectId = (hybrid ? LOCAL_CONFIG.projectId : config.projectId) ?? PROJECT_ID;
  return { app, auth, db, functions, storage, emulators, local, hybrid, dataProjectId, appCheck };
}
