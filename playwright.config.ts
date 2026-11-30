// E2E (T1, TESTING §10): the real extension test build in a persistent Chromium context, fake AI scripted through
// chrome.storage.local.__fakeAiScript, the demo apps on http://localhost:5174 and the Firebase emulators (started and
// seeded by tests/e2e/global-setup.ts). One worker: every spec gets its own browser profile, but the emulators and
// the demo pages' state are shared.
//
//   pnpm e2e                        build + run everything
//   pnpm exec playwright test --grep E2E-02
//   E2E_HEADED=1 ...                watch it (headless=new is the default)
//   E2E_SKIP_BUILD=1 ...            reuse apps/extension/dist as it is
//   E2E_NO_EMULATORS=1 ...          specs that need the store are skipped
import { defineConfig, type PlaywrightTestConfig } from '@playwright/test';

/** The config for a given environment; tests/e2e/playwright-config.spec.ts checks the CI and local variants. */
export function playwrightConfig(env: Record<string, string | undefined>): PlaywrightTestConfig {
  const ci = !!env.CI;
  return {
    testDir: './tests/e2e',
    testMatch: /.*\.spec\.ts$/,
    outputDir: './test-results/e2e',
    globalSetup: './tests/e2e/global-setup.ts',
    fullyParallel: false,
    workers: 1,
    timeout: 90_000,
    expect: { timeout: 15_000 },
    // CI retries once only to record a second trace. A spec that fails and then passes is "flaky", and
    // failOnFlakyTests makes that fail the run: a safety spec (E2E-10/11, 25-28) that committed without confirmation
    // on its first attempt must never turn green on a clean retry (TESTING §1, principle 4).
    retries: ci ? 1 : 0,
    failOnFlakyTests: ci,
    reporter: ci ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
    use: {
      trace: 'retain-on-failure',
      screenshot: 'only-on-failure',
      actionTimeout: 15_000,
    },
    webServer: {
      command: 'pnpm --filter @once/demo-apps dev',
      url: 'http://localhost:5174/demo/',
      reuseExistingServer: true,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  };
}

export default defineConfig(playwrightConfig(process.env));
