// The Inbox badge in the nav: how many inbox items are open. Follows chrome.storage changes made by any context.
import { useEffect, useState } from 'react';
import { listInbox, type InboxItem } from '../../shared/inbox';

export const openCount = (items: readonly InboxItem[] | undefined): number => (items ?? []).filter((x) => x.status === 'open').length;

export function useInboxCount(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    void listInbox({ status: 'open' }).then((xs) => { if (live) setN(xs.length); }, () => undefined);
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes.inbox) setN(openCount(changes.inbox.newValue as InboxItem[] | undefined));
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => { live = false; chrome.storage.onChanged.removeListener(onChanged); };
  }, []);
  return n;
}
