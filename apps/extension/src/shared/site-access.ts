// Which pages the web store may ask Once to read (READ_PAGE) and which sites it may ask the person to allow
// (ASK_SITE, HAS_SITE), so the service worker and the site-access page check the same way. A Chrome grant covers a
// whole host, so the person's OK is also kept per product page (readSites): READ_PAGE reads only those pages.
import { originPattern } from '../sidepanel/pages/install/permissions';
import { local as store } from './storage';

export const MAX_URL_LENGTH = 2048;
export const MAX_PAGES_PER_SITE = 50;
// Dev and test builds: only the demo apps on this machine, not every local service.
const LOCAL_HOSTS = new Set(['localhost:5174', '127.0.0.1:5174']);

/** One exact host: no wildcards, no credentials, https (http only for the local demo apps in dev and test builds). */
function hostOk(u: URL, local: boolean): boolean {
  if (u.username || u.password || u.hostname.includes('*')) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && local && LOCAL_HOSTS.has(u.host);
}

/** The Chrome origin pattern for a page Once may read, or why not. */
export function readTarget(url: string, local: boolean): { ok: true; url: string; origin: string } | { ok: false; reason: string } {
  if (url.length > MAX_URL_LENGTH) return { ok: false, reason: 'The address is too long.' };
  let u: URL;
  try { u = new URL(url); } catch { return { ok: false, reason: 'That is not a web address.' }; }
  if (!hostOk(u, local)) return { ok: false, reason: 'Once reads only https pages, with no user name or password in the address.' };
  u.hash = ''; // never sent, and one page is one page
  const origin = originPattern(u.href);
  return origin ? { ok: true, url: u.href, origin } : { ok: false, reason: 'That is not a web address.' };
}

/** `https://shop.example/*` exactly as originPattern writes it, for one host; anything else is undefined. */
export function sitePattern(origin: string, local: boolean): string | undefined {
  if (origin.length > MAX_URL_LENGTH || !origin.endsWith('/*')) return undefined;
  let u: URL;
  try { u = new URL(origin.slice(0, -1)); } catch { return undefined; }
  if (!hostOk(u, local)) return undefined;
  return originPattern(u.href) === origin ? origin : undefined;
}

/** `https://shop.example/*` → `shop.example`, for the words the person reads. */
export const hostOf = (pattern: string): string => pattern.replace(/^[a-z]+:\/\//, '').replace(/\/\*$/, '');

/** Whether the person allowed Once to read this exact page (`url` as readTarget writes it). */
export async function pageAllowed(origin: string, url: string): Promise<boolean> {
  try { return (await store.get('readSites'))?.[origin]?.urls.includes(url) ?? false; } catch { return false; }
}

/**
 * Remembers the person's OK for one page. `hadSite`: Chrome had already granted the site before this OK (a recipe
 * install did), so the grant is not only for reading.
 */
export function rememberPage(origin: string, url: string, hadSite: boolean): Promise<unknown> {
  return store.update('readSites', (prev) => {
    const cur = prev?.[origin];
    const urls = [...(cur?.urls ?? []).filter((u) => u !== url), url].slice(-MAX_PAGES_PER_SITE);
    return { ...prev, [origin]: { urls, onlyHere: cur ? cur.onlyHere : !hadSite } };
  });
}

/**
 * Moves an allowed page to the newest end of its site's list, so the cap drops pages no run reads any more (posts
 * summarised once), never a page a watch reads on every check. A page that is not allowed is left out.
 */
export async function touchPage(origin: string, url: string): Promise<void> {
  try {
    const urls = (await store.get('readSites'))?.[origin]?.urls;
    if (!urls?.includes(url) || urls.at(-1) === url) return;
    await store.update('readSites', (prev) => {
      const cur = prev?.[origin];
      if (!prev || !cur?.urls.includes(url)) return prev ?? {};
      return { ...prev, [origin]: { ...cur, urls: [...cur.urls.filter((u) => u !== url), url] } };
    });
  } catch { /* the read goes ahead; the order only decides what the cap drops */ }
}

/** True when the site's Chrome grant came only from the site-access window (for reading prices, nothing else). */
export async function grantedOnlyForReading(origin: string): Promise<boolean> {
  try { return (await store.get('readSites'))?.[origin]?.onlyHere === true; } catch { return false; }
}

/** A recipe install approved these sites too, so they are no longer read-only grants. */
export async function approvedByInstall(origins: string[]): Promise<void> {
  const prev = await store.get('readSites');
  if (!prev || !origins.some((o) => prev[o]?.onlyHere)) return;
  await store.update('readSites', (p) => Object.fromEntries(Object.entries(p ?? {}).map(([o, v]) => [o, origins.includes(o) ? { ...v, onlyHere: false } : v])));
}
