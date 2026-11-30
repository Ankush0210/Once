// Recorder control in the service worker (LLD §11.8): REC_START / REC_STOP switch the tab's content
// recorder on and off. While a tab records, navigations are sent to the side panel as `navigate`
// events and the recorder is re-armed on the new page (a full navigation reloads the content script).
import { ok } from '@once/spec';
import { emit, type Handlers } from '../shared/messages';
import { session } from '../shared/storage';
import { callContent } from './tabs';

const forget = (tabId: number) => session.update('recTabs', (t = []) => t.filter((x) => x !== tabId));

export const recorderHandlers: Handlers = {
  async REC_START(m) {
    await session.update('recTabs', (t = []) => (t.includes(m.tabId) ? t : [...t, m.tabId]));
    const r = await callContent(m.tabId, { fn: 'record', on: true });
    if (!r.ok) await forget(m.tabId);
    return r.ok ? ok(undefined) : r;
  },
  async REC_STOP(m) {
    await forget(m.tabId);
    await callContent(m.tabId, { fn: 'record', on: false });   // a closed tab has nothing left to stop
    return ok(undefined);
  },
};

export function initRecorder(): void {
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (!info.url && info.status !== 'complete') return;
    void session.get('recTabs').then(async (tabs = []) => {
      if (!tabs.includes(tabId)) return;
      if (info.url && /^https?:/.test(info.url)) emit('panel', { t: 'REC_EVENT', event: { t: Date.now(), kind: 'navigate', url: info.url } });
      if (info.status === 'complete') await callContent(tabId, { fn: 'record', on: true });
    });
  });
  chrome.tabs.onRemoved.addListener((tabId) => void forget(tabId));
}
