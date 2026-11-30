// Regression (review finding): with CI retries, a safety spec that failed once (for example a commit clicked without
// confirmation) and passed on a clean retry was reported "flaky" and the job still exited 0. TESTING §1 principle 4:
// such a failure is a failing test, never a known issue. No browser or fixtures needed here.
import { expect, test } from '@playwright/test';
import { playwrightConfig } from '../../playwright.config';

test('config: in CI a flaky result fails the run', () => {
  const ci = playwrightConfig({ CI: 'true' });
  expect(ci.failOnFlakyTests).toBe(true);
  // A retry is allowed only because failOnFlakyTests turns a pass-on-retry into a failure.
  expect(ci.retries === 0 || ci.failOnFlakyTests === true).toBe(true);
});

test('config: locally nothing is retried', () => {
  const local = playwrightConfig({});
  expect(local.retries).toBe(0);
});

test('config: the running config fails on flaky tests whenever it retries', () => {
  const { failOnFlakyTests, projects } = test.info().config;
  for (const p of projects) expect(p.retries === 0 || failOnFlakyTests).toBe(true);
});
