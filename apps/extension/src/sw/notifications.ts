// Notifications: a click opens the notification's URL, or the side panel when it has none, on the Once app's My
// automations (where "Needs your OK" is), whichever panel page was showing. The URL is kept in session storage because
// the service worker may restart before the click.
import { notifKey } from '../shared/keys';
import { WebUrlSchema } from '../shared/messages';
import { routeToOnce } from '../shared/once-route';
import { session } from '../shared/storage';

// 48×48 solid indigo PNG; data URLs are allowed for iconUrl.
const ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAO0lEQVR42u3OMQ0AAAgDsKnjxb8AfOCCcDSpgKZrXomQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQ0J0FWzVKxN3NJGgAAAAASUVORK5CYII=';
const PREFIX = 'once:';

export async function notify(n: { title: string; body: string; url?: string }): Promise<string> {
  const id = `${PREFIX}${crypto.randomUUID()}`;
  // Only http(s) links are ever opened; anything else falls back to the side panel.
  const url = n.url && WebUrlSchema.safeParse(n.url).success ? n.url : undefined;
  await session.set(notifKey(id), url ? { url } : {});
  await chrome.notifications.create(id, { type: 'basic', iconUrl: ICON, title: n.title, message: n.body });
  return id;
}

async function openPanel(): Promise<void> {
  // Not awaited first: the open must stay as close to the click as it can.
  const routed = routeToOnce('/app/mine').catch(() => undefined);
  try {
    // [VERIFY] sidePanel.open needs a user gesture; check a notification click counts after awaits.
    const w = await chrome.windows.getLastFocused();
    if (w.id === undefined) throw new Error('no window');
    await chrome.sidePanel.open({ windowId: w.id });
  } catch {
    await chrome.tabs.create({ url: chrome.runtime.getURL('once.html#/app/mine'), active: true });
  }
  await routed;
}

async function clicked(id: string): Promise<void> {
  const url = (await session.get(notifKey(id)))?.url;
  await session.remove(notifKey(id));
  await chrome.notifications.clear(id);
  if (url) await chrome.tabs.create({ url, active: true });
  else await openPanel();
}

export function initNotifications(): void {
  chrome.notifications.onClicked.addListener((id) => {
    if (id.startsWith(PREFIX)) void clicked(id);
  });
  chrome.notifications.onClosed.addListener((id) => {
    if (id.startsWith(PREFIX)) void session.remove(notifKey(id));
  });
}
