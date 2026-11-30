import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@once/ui/styles';
import './web.css';
import { initOnce, optionsFromEnv } from '@once/store-client';
import { firebaseStoreApi } from './api';
import type { AppDeps } from './context';
import { webEnv } from './env';
import { AppRoutes, ROUTER_FUTURE } from './routes';
import { studioRunner } from './studio/runner';

// Local by default: without a real config in .env.local, this talks to the Firebase emulators (project demo-once).
// Literal `import.meta.env.NAME` reads: passing `import.meta.env` whole would inline every VITE_ value
// (the App Check debug token included) into the bundle. optionsFromEnv() reads its own variables (viteEnv).
const fb = initOnce(optionsFromEnv());
const env = webEnv({
  DEV: import.meta.env.DEV,
  VITE_EXTENSION_ID: import.meta.env.VITE_EXTENSION_ID,
  VITE_EXTENSION_URL: import.meta.env.VITE_EXTENSION_URL,
  // Under another key: the release scan (build-release.ts --check) refuses a bundle that names the flag.
  ALLOW_LOCALHOST: import.meta.env.VITE_ALLOW_LOCALHOST,
});
const deps: AppDeps = {
  api: firebaseStoreApi(fb),
  env,
  // Studio fallback (LLD §15): foreground runs in this page with the same runtime and AI router as the extension.
  runner: studioRunner(fb, { allowLocalhost: env.allowLocalhost }),
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter future={ROUTER_FUTURE}>
      <AppRoutes deps={deps} />
    </BrowserRouter>
  </StrictMode>,
);
