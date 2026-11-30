// The toolbar badge shows the number of open inbox items, also while the side panel is closed: the service worker
// follows the `inbox` key from every context (the panel's Inbox page sets it too, with the same text).
import { badgeText } from '../sidepanel/pages/activity/inbox-ui';
import type { InboxItem } from '../shared/inbox';
import { local } from '../shared/storage';

const openCount = (items: readonly InboxItem[] | undefined): number => (items ?? []).filter((x) => x.status === 'open').length;

export async function setBadge(items: readonly InboxItem[] | undefined): Promise<void> {
  try {
    await chrome.action.setBadgeText({ text: badgeText(openCount(items)) });
  } catch (e) {
    console.warn('[once] badge', e);
  }
}

/** Registers the storage listener (synchronously, so Chrome can wake the worker for it) and sets the badge now. */
export function initBadge(): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.inbox) void setBadge(changes.inbox.newValue as InboxItem[] | undefined);
  });
  void local.get('inbox').then(setBadge, () => undefined);
}
