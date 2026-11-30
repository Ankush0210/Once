// Paths and URLs shared by the E2E harness (T1).
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');
/** What `pnpm build:ext:test` writes. */
export const EXT_BUILD = resolve(ROOT, 'apps/extension/dist');
/** The copy the browser loads: EXT_BUILD with the optional permissions granted up front (see global-setup.ts). */
export const EXT_DIR = resolve(ROOT, 'test-results/e2e-extension');
export const LOG_DIR = resolve(ROOT, 'test-results/e2e-logs');
/** Written by global-setup: whether the emulators and the seeded store are up. */
export const STATE_FILE = resolve(LOG_DIR, 'state.json');

export const DEMO_ORIGIN = 'http://localhost:5174';
export const DEMO = {
  shop: `${DEMO_ORIGIN}/demo/shop`,
  mail: `${DEMO_ORIGIN}/demo/mail`,
  portal: `${DEMO_ORIGIN}/demo/portal`,
  control: `${DEMO_ORIGIN}/demo/control`,
  pages: `${DEMO_ORIGIN}/demo-pages`,
} as const;

export const EMULATORS = {
  auth: 'http://127.0.0.1:9099',
  firestore: 'http://127.0.0.1:8080',
  functions: 'http://127.0.0.1:5001',
  storage: 'http://127.0.0.1:9199',
} as const;
export const PROJECT = 'demo-once';
