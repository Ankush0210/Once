/// <reference types="vite/client" />
// Build-time flags and config. VITE_FAKE_AI and VITE_ALLOW_LOCALHOST are set per mode by the build
// (manifest.config.ts buildFlags): on in test builds, forced off in release builds. The functions endpoint is not
// configured here: @once/store-client connects the Functions emulator (127.0.0.1:5001) when VITE_USE_EMULATORS=1.
// Each value is read as a literal `import.meta.env.NAME` so Vite inlines only that one, never the whole env.
const e = {
  MODE: import.meta.env.MODE,
  VITE_USE_EMULATORS: import.meta.env.VITE_USE_EMULATORS,
  VITE_DEMO_BASE_URL: import.meta.env.VITE_DEMO_BASE_URL,
  VITE_RECAPTCHA_ENTERPRISE_KEY: import.meta.env.VITE_RECAPTCHA_ENTERPRISE_KEY,
  // Dev only: anyone holding the debug token gets valid App Check tokens (LLD §11.6).
  VITE_APPCHECK_DEBUG: import.meta.env.DEV ? import.meta.env.VITE_APPCHECK_DEBUG : undefined,
  VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
  VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
  VITE_FIREBASE_STORAGE_BUCKET: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  VITE_FIREBASE_MESSAGING_SENDER_ID: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
};

export const MODE = e.MODE;
// Read straight from import.meta.env (not through `e`) so a release bundle keeps neither the flag nor its name.
export const FAKE_AI = import.meta.env.VITE_FAKE_AI === '1';
export const ALLOW_LOCALHOST = import.meta.env.VITE_ALLOW_LOCALHOST === '1';
export const USE_EMULATORS = e.VITE_USE_EMULATORS === '1';
export const DEMO_BASE_URL: string = e.VITE_DEMO_BASE_URL || 'http://localhost:5174';
export const RECAPTCHA_KEY: string = e.VITE_RECAPTCHA_ENTERPRISE_KEY ?? '';
export const APPCHECK_DEBUG_TOKEN: string = e.VITE_APPCHECK_DEBUG ?? '';

export const firebaseConfig = {
  apiKey: (e.VITE_FIREBASE_API_KEY as string | undefined) ?? '',
  authDomain: (e.VITE_FIREBASE_AUTH_DOMAIN as string | undefined) ?? '',
  projectId: (e.VITE_FIREBASE_PROJECT_ID as string | undefined) || 'demo-once',
  appId: (e.VITE_FIREBASE_APP_ID as string | undefined) ?? '',
  storageBucket: (e.VITE_FIREBASE_STORAGE_BUCKET as string | undefined) ?? '',
  messagingSenderId: (e.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined) ?? '',
};

/** Cloud AI (L2) needs a real Firebase project; the local demo-* project has none. */
export function cloudConfigStatus(cfg: { apiKey: string; projectId: string } = firebaseConfig): { ok: true } | { ok: false; reason: string } {
  if (!cfg.apiKey) return { ok: false, reason: 'cloud AI is unavailable: no Firebase API key is configured (.env.local)' };
  if (cfg.projectId.startsWith('demo-')) return { ok: false, reason: `cloud AI is unavailable: "${cfg.projectId}" is a local demo- project` };
  return { ok: true };
}

if (MODE === 'production' && (FAKE_AI || ALLOW_LOCALHOST)) {
  throw new Error('release build has test flags on (VITE_FAKE_AI / VITE_ALLOW_LOCALHOST)');
}
