// E2E-01 (B3): side panel ↔ service worker ↔ offscreen messaging, and a notification click opens its URL.
import { expect, test } from './fixtures/extension';
import { DEMO } from './fixtures/paths';

test('E2E-01 messaging between contexts; a notification click opens the right URL', async ({ ext, panel, context, downloads }) => {
  // panel → sw
  const sw = await ext.message(panel, 'sw', { t: 'PING' });
  expect(sw).toMatchObject({ ok: true, value: { from: 'sw' } });
  // panel → sw → offscreen (created on demand)
  const off = await ext.message(panel, 'sw', { t: 'PING', relay: 'offscreen' });
  expect(off).toMatchObject({ ok: true, value: { from: 'sw', via: { from: 'offscreen' } } });
  // panel → sw → panel
  const back = await ext.message(panel, 'sw', { t: 'PING', relay: 'panel' });
  expect(back).toMatchObject({ ok: true, value: { from: 'sw', via: { from: 'panel' } } });
  // The panel's own status line says both are reachable.
  await expect(panel.getByTestId('connection')).toHaveText(/Connected to the service worker and the offscreen runner/);
  // A malformed message is refused, not handled.
  expect(await ext.message(panel, 'sw', { t: 'RUN', recipeId: 'NOT A VALID ID', mode: 'foreground' })).toMatchObject({ ok: false });
  // Only http(s) URLs may be opened from a message.
  expect(await ext.message(panel, 'sw', { t: 'NOTIFY', title: 'x', body: 'y', url: 'javascript:alert(1)' })).toMatchObject({ ok: false });

  // A notification with a URL: clicking it opens that URL in a new tab.
  const url = `${DEMO.pages}/product`;
  expect(await ext.message(panel, 'sw', { t: 'NOTIFY', title: 'Price dropped', body: 'Now 19.99', url })).toMatchObject({ ok: true });
  await expect.poll(async () => (await ext.notifications()).length).toBe(1);
  const [n] = await ext.notifications();
  expect(n).toMatchObject({ title: 'Price dropped', message: 'Now 19.99' });
  expect(await ext.session(`notif:${n!.id}`)).toEqual({ url });
  const opened = context.waitForEvent('page');
  await ext.clickNotification(n!.id);
  const tab = await opened;
  await expect(tab).toHaveURL(url);
  await expect.poll(() => ext.session(`notif:${n!.id}`)).toBeUndefined();

  // A notification without a URL opens the side panel: chrome.sidePanel.open, or (Chrome refuses it without a user
  // gesture) the Once app's My automations as a tab, where "Needs your OK" is (the side panel is once.html now).
  // One of the two must happen; a click that does nothing fails here.
  expect(await ext.message(panel, 'sw', { t: 'NOTIFY', title: 'Needs you', body: 'Approve a step' })).toMatchObject({ ok: true });
  await expect.poll(async () => (await ext.notifications()).length).toBe(2);
  const second = (await ext.notifications())[1]!;
  expect(await ext.session(`notif:${second.id}`)).toEqual({});
  await ext.spySidePanel();
  await ext.clickNotification(second.id);
  // The click handler ran: it dropped the saved URL entry and cleared the notification.
  await expect.poll(() => ext.session(`notif:${second.id}`)).toBeUndefined();
  await expect.poll(() => ext.shownNotifications()).not.toContain(second.id);
  const mine = new RegExp(`^chrome-extension://${ext.id}/once\\.html#/app/mine$`);
  await expect.poll(async () => {
    const tab = context.pages().some((p) => mine.test(p.url()));
    const opened = (await ext.sidePanelOpens()).some((o) => o.ok);
    return tab || opened;
  }, { message: 'the side panel opened, or My automations opened as a tab' }).toBe(true);
  if (!(await ext.sidePanelOpens()).some((o) => o.ok)) {
    const tab = context.pages().find((p) => mine.test(p.url()))!;
    await expect(tab.locator('#root')).not.toBeEmpty();
  }

  // Messaging alone never runs anything.
  expect(await ext.ledger()).toEqual([]);
  expect(await ext.fakeCalls()).toEqual([]);
  expect(downloads).toEqual([]);
});
