// once.html, the side panel's home: the Once app of the web page (apps/web/src/hybrid, the same components and items),
// on the extension's platform: chrome.storage shared with background runs, chrome.alarms schedules, pages read by the
// service worker, Chrome's own site prompt, and a consent dialog that shows exactly what goes to the cloud first.
// The rest of the extension (Studio, Library, Inbox, Settings, and the classic store view) stays in sidepanel.html,
// linked from the header as "Advanced"; the store, publishing and creator numbers live in this app.
import '@once/ui/styles';
import '@hybrid/hybrid.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ok } from '@once/spec';
import { App } from '@hybrid/App';
import { createHybridStore } from '@hybrid/store/firebase';
import { setHybridKV } from '@hybrid/platform/kv';
import type { AppHost, MineSlotProps } from '@hybrid/platform/types';
import { signInWithGoogle } from '../shared/auth';
import { connectFirebase, startFirebase } from '../shared/firebase';
import { on } from '../shared/messages';
import { followOnceRoute } from '../shared/once-route';
import { session } from '../shared/storage';
import { routeToFollow } from '../sidepanel/state/panel-route';
import { runUnattended, type UnattendedEnv } from './background';
import { createConsentLayer } from './ConsentLayer';
import { extensionDeps, notifySw } from './deps';
import { ImportConfirm } from './ImportConfirm';
import { chromeKV } from './kv';
import { NeedsYou, usePendingFlags, type PanelCtx } from './NeedsYou';
import { extensionSchedules, locks } from './schedules';

/** The web store's OPEN_INSTALL asks for an install screen: those live in sidepanel.html, which then follows it. */
function followPanelRoute(): void {
  const go = (v: unknown) => { const path = routeToFollow(v); if (path) location.replace(`sidepanel.html#${path}`); };
  void session.get('panelRoute').then(go, () => {});
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'session' && c.panelRoute) go(c.panelRoute.newValue); });
}

async function start(el: HTMLElement) {
  const root = createRoot(el);
  try {
    const conn = connectFirebase();
    void startFirebase();
    const kv = await chromeKV().load();
    setHybridKV(kv);
    const layer = createConsentLayer();
    addEventListener('pagehide', () => layer.declineAll());
    const runDeps = extensionDeps('panel', conn.fb, { confirmCloud: layer.ask });
    const env: UnattendedEnv = { ctx: 'panel', deps: { ...runDeps, notify: notifySw }, kv, ...locks('panel') };
    // The store is for the panel's own pages only (browse, publish, test-mode orders); background runs never touch it.
    // Sign-in is chrome.identity, or the auth emulator's local Google with the email typed in the dialog.
    const deps = conn.fb
      ? { ...runDeps, store: createHybridStore(conn.fb, { signIn: (fb, email, name) => signInWithGoogle(fb, { ...(email && { email }), ...(name && { displayName: name }) }) }) }
      : runDeps;
    const panel: PanelCtx = { deps, notify: notifySw, ask: layer.ask, env };
    const MineTop = (p: MineSlotProps) => <NeedsYou {...p} panel={panel} />;
    const host: AppHost = {
      schedules: (task) => extensionSchedules(task),
      headerLink: (
        <a className="o-backlink" href="sidepanel.html#/library">
          Advanced<span className="o-backlink__long">: Studio, Library, Inbox, Settings</span>
        </a>
      ),
      MineTop,
      useCardFlags: usePendingFlags,
      scheduleNote: 'runs in the background, also with this panel closed. No model or Gemini Nano only; the cloud waits for your OK.',
    };
    // A scheduled run the service worker hands to this panel (it has Gemini Nano when the offscreen document does not).
    on('panel', {
      PING: () => ok({ from: 'panel' as const, at: Date.now() }),
      HY_RUN: (m) => { void runUnattended(m.id, env); return ok({ accepted: true }); },
    });
    followPanelRoute();
    // Before the first render, so App opens on that tab; later ones switch it (App listens for hashchange).
    await followOnceRoute((path) => {
      if (location.hash === `#${path}`) dispatchEvent(new HashChangeEvent('hashchange'));
      else location.hash = path;
    });
    root.render(
      <StrictMode>
        <App deps={deps} host={host} />
        <ImportConfirm flushed={kv.flushed} />
        <layer.Layer />
      </StrictMode>,
    );
  } catch (e) {
    root.render(<main><h1>Once</h1><p role="alert">Once could not start: {e instanceof Error ? e.message : String(e)}</p></main>);
  }
}

const el = document.getElementById('root');
if (el) void start(el);
