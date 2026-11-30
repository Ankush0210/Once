// T1 done-when: the harness opens the side panel and lists the starter pack.
import { expect, test } from './fixtures/extension';

const STARTERS = ['Page watcher', 'Price and stock alert', 'Morning digest', 'Polite reply'];

test('smoke: the side panel lists the starter pack', async ({ ext, panel }) => {
  for (const t of STARTERS) await expect(panel.getByRole('link', { name: t, exact: true })).toBeVisible();
  const installed = await ext.installed();
  expect(Object.keys(installed).sort()).toEqual(['article-30s', 'bill-to-calendar', 'morning-digest', 'page-watcher', 'polite-reply', 'price-stock-alert']);
  expect(Object.values(installed).every((i) => i.enabled === false)).toBe(true);
  // The panel's status line reaches the service worker and the offscreen runner.
  await expect(panel.getByTestId('connection')).toHaveText(/Connected/);
});
