// Where the demo pages live and what the validator allows in demo mode. Its own module (catalog.ts re-exports it)
// so item modules and the engine can use it without importing catalog.ts, which imports the item registry.
// The extension sets VITE_ONCE_PAGE_ORIGIN (its pages are chrome-extension:, so a release build never counts as local).
const pageOrigin = typeof import.meta.env.VITE_ONCE_PAGE_ORIGIN === 'string' ? import.meta.env.VITE_ONCE_PAGE_ORIGIN : '';
const origin = () => pageOrigin || (typeof location !== 'undefined' && location.origin.startsWith('http') ? location.origin : 'http://localhost:5173');
/** Localhost URLs validate only while the page itself runs locally (its demo pages are same-origin); hosted, never. */
export const servedLocally = (o: string = origin()): boolean => /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(o);
export const DEMO_VALIDATE = { allowLocalhost: servedLocally(), minScheduleMinutes: 1 } as const;
export const demoUrl = (page: string) => `${origin()}/demo-pages/${page}`;
