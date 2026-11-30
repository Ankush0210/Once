// Entry for /hybrid.html (the marketing site, and the app at #/app): the web platform (platform/web.ts) wires the real
// Firebase AI Logic clients (L1 Gemini Nano, L2 Gemini in the cloud), App Check, the same-origin demo pages, other
// sites through the Once extension (site-bridge.ts) and browser notifications into the Once page.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@once/ui/styles';
import './hybrid.css';
import { fixtureRequested } from './fixture-gate';
import { createWebDeps, createWebHost } from './platform/web';
import { Root } from './Root';

const { deps, extensionId } = createWebDeps();

async function start() {
  let appDeps = deps;
  // DEV ONLY: ?fixture=1 swaps in scripted AI and seeded data for screenshots. import.meta.env.DEV is false in
  // production builds, so this branch and the fixture module are dropped there.
  if (import.meta.env.DEV && fixtureRequested(import.meta.env.DEV, location.search)) {
    const { prepareFixture } = await import('./fixture');
    appDeps = await prepareFixture(deps);
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root deps={appDeps} host={createWebHost(extensionId)} />
    </StrictMode>,
  );
}
void start();
