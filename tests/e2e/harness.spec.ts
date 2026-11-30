// Regressions in the E2E harness itself (no browser, no fixtures).
// Review finding: global-setup built the functions only when apps/functions/dist/index.js was missing, so `pnpm e2e`
// served a stale bundle after a change to apps/functions/src or a bundled @once/* package.
import { expect, test } from '@playwright/test';
import { buildFunctionsFirst, FUNCTIONS_BUNDLE, withoutGeminiKey } from './global-setup';
import { ROOT } from './fixtures/paths';

test('harness: the functions bundle is rebuilt before the emulators start, even when one exists', () => {
  expect(buildFunctionsFirst({}, true)).toBe(true);
  expect(buildFunctionsFirst({}, false)).toBe(true);
  expect(buildFunctionsFirst({ E2E_SKIP_BUILD: '0' }, true)).toBe(true);
});

test('harness: E2E_SKIP_BUILD=1 reuses an existing bundle, but never starts without one', () => {
  expect(buildFunctionsFirst({ E2E_SKIP_BUILD: '1' }, true)).toBe(false);
  expect(buildFunctionsFirst({ E2E_SKIP_BUILD: '1' }, false)).toBe(true);
});

test('harness: the bundle checked is the one the functions emulator loads', () => {
  expect(FUNCTIONS_BUNDLE).toBe(`${ROOT}/apps/functions/dist/index.js`);
});

// Review finding: the functions emulator inherits its env, so a shell GEMINI_API_KEY made E2E publishes call Gemini.
test('harness: emulators started by the harness never get GEMINI_API_KEY', () => {
  expect(withoutGeminiKey({ GEMINI_API_KEY: 'k', PATH: '/bin' })).toEqual({ PATH: '/bin' });
});
