// Service worker entry. Listeners are registered synchronously at the top level so Chrome can
// wake the worker for them (MV3).
import { ALLOW_LOCALHOST } from '../shared/env';
import { installStarterPack } from '../shared/starter-pack';
import { migrate } from '../shared/storage';
import { initNotifications } from './notifications';
import { recorderHandlers, initRecorder } from './recorder';
import { startRouter } from './router';
import { initTabs } from './tabs';
import { runWindowHandlers } from '../drivers/run-window';
import { storageHandlers } from '../offscreen/storage-bridge';
import { alarmHandlers, initAlarms } from './alarms';
import { initBadge } from './badge';
import { cdpHandlers, initCdp } from './cdp';
import { initExternal } from './external';
import { initPageVisits } from './page-visit';
import { initOnceAlarms, onceHandlers } from './once';

startRouter({ ...recorderHandlers, ...runWindowHandlers, ...storageHandlers, ...cdpHandlers, ...alarmHandlers, ...onceHandlers });
initNotifications();
initTabs();
initRecorder();
initAlarms();
initOnceAlarms();
initCdp();
initExternal();
initBadge();
initPageVisits();

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((e: unknown) => console.error('[once] side panel', e));

// Storage migration, then the starter pack (PLAN §9) on the first run of this profile (it runs only once).
const setup = async () => {
  try { await migrate(); } catch (e) { console.error('[once] storage migration failed', e); return; }
  try {
    const r = await installStarterPack({ allowLocalhost: ALLOW_LOCALHOST });
    for (const s of r.skipped) console.warn(`[once] starter recipe ${s.id} skipped: ${s.reason}`);
  } catch (e) { console.error('[once] starter pack', e); }
};
chrome.runtime.onInstalled.addListener(() => void setup());
chrome.runtime.onStartup.addListener(() => void setup());
