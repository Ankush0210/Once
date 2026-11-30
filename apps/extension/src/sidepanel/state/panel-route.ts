// One-time navigation requests for the side panel (session `panelRoute`, set by sw/external.ts OPEN_INSTALL). The
// panel follows a fresh request once, on start or while open, and removes it; the panel's default path never changes.
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { session } from '../../shared/storage';

/** A request older than this is stale (the panel was not open to follow it). */
export const ROUTE_TTL_MS = 30_000;
/** Only these pages may be opened this way. */
const ALLOWED = /^\/install\/[a-z0-9][a-z0-9-]{0,63}$/;

export function routeToFollow(v: unknown, now = Date.now()): string | undefined {
  const r = v as { path?: unknown; at?: unknown } | undefined;
  if (!r || typeof r.path !== 'string' || typeof r.at !== 'number') return undefined;
  return ALLOWED.test(r.path) && now - r.at <= ROUTE_TTL_MS ? r.path : undefined;
}

export function usePanelRoute(): void {
  const navigate = useNavigate();
  useEffect(() => {
    let live = true;
    const follow = (v: unknown) => {
      if (v === undefined) return;
      void session.remove('panelRoute').catch(() => undefined);
      const path = routeToFollow(v);
      if (live && path) navigate(path);
    };
    void session.get('panelRoute').then(follow, () => undefined);
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes.panelRoute) follow(changes.panelRoute.newValue);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => { live = false; chrome.storage.onChanged.removeListener(onChanged); };
  }, [navigate]);
}
