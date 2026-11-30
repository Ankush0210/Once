// MV3 manifest (LLD §11.1) and the build flags per mode. Written to dist/manifest.json by vite.config.ts.

import { storeOriginsFor } from './src/shared/store-origins';
import { DEV_EXTENSION_KEY } from './dev-key';

export type BuildEnv = Record<string, string | undefined>;

/** Local demo apps, emulators and demo pages. Development and test builds only. */
export const DEV_HOSTS = ['http://localhost:5174/*', 'http://127.0.0.1:5174/*', 'http://localhost/*', 'http://127.0.0.1/*'];

/** Test builds turn the fake AI and localhost on; release builds force both off. */
export function buildFlags(mode: string, env: BuildEnv): { VITE_FAKE_AI: '' | '1'; VITE_ALLOW_LOCALHOST: '' | '1' } {
  if (mode === 'test') return { VITE_FAKE_AI: '1', VITE_ALLOW_LOCALHOST: '1' };
  if (mode === 'development') return { VITE_FAKE_AI: env.VITE_FAKE_AI === '1' ? '1' : '', VITE_ALLOW_LOCALHOST: '1' };
  return { VITE_FAKE_AI: '', VITE_ALLOW_LOCALHOST: '' };
}

export function manifest(mode: string, env: BuildEnv): chrome.runtime.ManifestV3 {
  const local = buildFlags(mode, env).VITE_ALLOW_LOCALHOST === '1';
  const store = storeOriginsFor(env.VITE_FIREBASE_PROJECT_ID, local).map((o) => `${o}/*`);
  return {
    manifest_version: 3,
    // Fixed id for the dev build the person loads unpacked (dev-key.ts); release and test builds keep Chrome's own.
    ...(mode === 'development' ? { key: DEV_EXTENSION_KEY } : {}),
    name: 'Once',
    version: '0.1.0',
    minimum_chrome_version: '139',
    action: { default_title: 'Once' },
    // The Once app (src/once); the Store, Library, Studio and Settings pages are sidepanel.html, linked from it.
    side_panel: { default_path: 'once.html' },
    background: { service_worker: 'sw.js', type: 'module' },
    // Chrome refuses 'debugger' as an optional permission, so it is required; the cdp driver stays opt-in per
    // automation (Library → driver) and is never attached otherwise.
    permissions: ['storage', 'unlimitedStorage', 'sidePanel', 'alarms', 'offscreen', 'notifications', 'activeTab', 'scripting', 'identity', 'debugger'],
    optional_permissions: ['tabs', 'downloads', 'clipboardWrite'],
    optional_host_permissions: ['https://*/*'],
    ...(local ? { host_permissions: DEV_HOSTS } : {}),
    // The web store's PING and OPEN_INSTALL (sw/external.ts checks the sender's origin again).
    ...(store.length ? { externally_connectable: { matches: store } } : {}),
    // [VERIFY in S5] Firebase, reCAPTCHA and auth endpoints may need CSP additions.
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" },
    // [VERIFY in S5] chrome.identity needs the extension's OAuth client.
    ...(env.VITE_OAUTH_CLIENT_ID ? { oauth2: { client_id: env.VITE_OAUTH_CLIENT_ID, scopes: ['openid', 'email', 'profile'] } } : {}),
  } as chrome.runtime.ManifestV3;
}
