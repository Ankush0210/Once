// Side panel entry: answers PING (E2E-01), starts Firebase once for this context, builds the app services, listens
// for confirm/consent requests from other contexts, and renders the hash-routed app.
import '@once/ui/styles';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { ok } from '@once/spec';
import { healBinding } from '../run/deps';
import { panelRunServices } from '../run/panel';
import { connectFirebase, startFirebase } from '../shared/firebase';
import { on } from '../shared/messages';
import { followOnceRoute } from '../shared/once-route';
import { App } from './App';
import { createDialogHost, listenForDialogRequests } from './state/dialogs';
import { createAppServices } from './state/wiring';

on('panel', { PING: () => ok({ from: 'panel' as const, at: Date.now() }) });
// "Needs your OK" and the import question live in the Once app: a notification click or a move brings the panel there.
void followOnceRoute((path) => location.replace(`once.html#${path}`));

async function start(el: HTMLElement) {
  const root = createRoot(el);
  try {
    // LLD §11.6: app, App Check and emulators now; anonymous sign-in and Remote Config in the background.
    const conn = connectFirebase();
    void startFirebase();
    const dialogs = createDialogHost();
    const { runs, tabs, configurer, env } = panelRunServices({ dialogs, ...(conn.fb ? { fb: conn.fb } : { reason: conn.reason ?? 'Firebase is not initialized' }) });
    const heal = (recipeId: string, bindingId: string) => healBinding(recipeId, bindingId, env, { background: false });
    const services = await createAppServices({ ...(conn.fb ? { fb: conn.fb } : { fbReason: conn.reason }), dialogs, runs, tabs, configurer, heal });
    listenForDialogRequests(services.dialogs);
    addEventListener('pagehide', () => services.dialogs.declineAll());
    root.render(
      <StrictMode>
        <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <App services={services} />
        </HashRouter>
      </StrictMode>,
    );
  } catch (e) {
    root.render(<main><h1>Once</h1><p role="alert">The side panel could not start: {e instanceof Error ? e.message : String(e)}</p></main>);
  }
}

const el = document.getElementById('root');
if (el) void start(el);
