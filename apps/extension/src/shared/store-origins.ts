// The web store's origins (LLD §15): the Hosting origins of a real project, plus the local web store (Vite on 5173,
// Hosting emulator on 5000) in dev and test builds. Pure, so the manifest build (externally_connectable) and the
// service worker (sw/external.ts) share one list.
/** The Once page on the Vite dev server (apps/web): dev and test builds read its demo pages and post their dev log there. */
export const LOCAL_ONCE_PAGE = { origin: 'http://localhost:5173', path: '/hybrid.html' };

export const LOCAL_STORE_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5000', 'http://127.0.0.1:5000'];

export function storeOriginsFor(projectId: string | undefined, local: boolean): string[] {
  const real = projectId && !projectId.startsWith('demo-') ? [`https://${projectId}.web.app`, `https://${projectId}.firebaseapp.com`] : [];
  return [...real, ...(local ? LOCAL_STORE_ORIGINS : [])];
}
