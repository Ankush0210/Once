// "Open the Once app on My automations": a notification click and a move from the web page open the side panel, which
// may be showing sidepanel.html (More) or another Once tab. They leave session `onceRoute`; whichever panel page is
// open follows a fresh one once and removes it (sidepanel.html goes back to once.html, once.html switches tab).
import { session } from './storage';

export const ONCE_ROUTE_TTL_MS = 30_000;
const ALLOWED = /^\/app\/(?:store|mine|activity|create)$/;

export function onceRouteToFollow(v: unknown, now = Date.now()): string | undefined {
  const r = v as { path?: unknown; at?: unknown } | undefined;
  if (!r || typeof r.path !== 'string' || typeof r.at !== 'number') return undefined;
  return ALLOWED.test(r.path) && now - r.at <= ONCE_ROUTE_TTL_MS ? r.path : undefined;
}

export const routeToOnce = (path = '/app/mine', at = Date.now()) => session.set('onceRoute', { path, at });

/** Follows a request already waiting (settles after it), then any made while this page is open. */
export async function followOnceRoute(go: (path: string) => void): Promise<void> {
  const follow = (v: unknown) => {
    const path = onceRouteToFollow(v);
    if (!path) return;
    void session.remove('onceRoute').catch(() => undefined);
    go(path);
  };
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'session' && c.onceRoute) follow(c.onceRoute.newValue); });
  follow(await session.get('onceRoute').catch(() => undefined));
}
