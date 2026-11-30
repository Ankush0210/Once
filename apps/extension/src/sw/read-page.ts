// READ_PAGE, HAS_SITE and ASK_SITE for the web store (sw/external.ts checks the sender first). The page is fetched by
// this service worker in the person's own browser, only for a product page the person allowed in the site-access
// window (the Chrome grant for its site plus readSites for that exact page). It is read without the person's session
// first; only when the site answers with a robot check is it read once more with it. Cookies are never read or
// returned and page content is never logged.
import { hostOf, pageAllowed, readTarget, sitePattern, touchPage } from '../shared/site-access';
import { session } from '../shared/storage';

export const READ_TIMEOUT_MS = 15_000;
export const MAX_PAGE_BYTES = 3 * 1024 * 1024;
/** ASK_SITE opens or refocuses the window at most this often per site, so a page can't flood the person with it. */
export const ASK_INTERVAL_MS = 30_000;

// navigated and busy: render only (sw/render-page.ts).
export type ReadError = 'bad-url' | 'needs-permission' | 'redirected' | 'navigated' | 'timeout' | 'network' | 'too-large' | 'not-html' | 'blocked' | 'busy';
export type ReadReply =
  | { ok: true; status: number; finalUrl: string; html: string; rendered?: true }
  | { ok: false; error: ReadError; message: string; origin?: string };
export type SiteReply = { ok: true; granted: boolean; opened?: boolean } | { ok: false; error: 'bad-site'; message: string };

const allowed = async (origin: string): Promise<boolean> => {
  try { return await chrome.permissions.contains({ origins: [origin] }); } catch { return false; }
};

// Human-check pages are small; a full product page may still mention captcha in a sign-in script, so beyond the title
// only small pages or refusal statuses are searched, and scripts and styles are left out.
const WALL = /captcha|are you a (?:robot|human)|robot check|not a robot|verify (?:that )?you(?:'re| are) (?:a )?human|unusual traffic|automated (?:access|requests|queries)|access denied|request blocked|pardon our interruption|press (?:&|and) hold/i;
const SMALL_PAGE = 50_000;

export function botWall(status: number, html: string): boolean {
  if (status === 429) return true;
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
  if (WALL.test(title)) return true;
  if (status !== 403 && status !== 503 && html.length > SMALL_PAGE) return false;
  return WALL.test(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' '));
}

class TooLarge extends Error {}

async function readCapped(res: Response): Promise<string> {
  if (Number(res.headers.get('content-length')) > MAX_PAGE_BYTES) throw new TooLarge();
  const chunks: Uint8Array[] = [];
  let n = 0;
  const reader = res.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.byteLength;
      if (n > MAX_PAGE_BYTES) { void reader.cancel().catch(() => {}); throw new TooLarge(); }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
  const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') ?? '')?.[1];
  try { return new TextDecoder(charset ?? 'utf-8').decode(bytes); } catch { return new TextDecoder().decode(bytes); }
}

// A reply that says it is something else is not read as one. Some shops send their HTML with no content-type at all,
// so a missing type is decided by the body.
const HTML_TYPE = /^\s*(text\/html|application\/xhtml\+xml)\b/i;
const looksLikeHtml = (body: string) => /^\s*(<!--[\s\S]*?-->\s*)*<(!doctype\s+html|html)\b/i.test(body);
export const fail = (error: ReadError, message: string, origin?: string): ReadReply => ({ ok: false, error, message, ...(origin && { origin }) });

/** One fetch of the page. A redirect may stay on the same site only. */
async function fetchOnce(url: string, origin: string, local: boolean, credentials: RequestCredentials, signal: AbortSignal): Promise<ReadReply> {
  const host = hostOf(origin);
  let res: Response;
  try {
    res = await fetch(url, { credentials, redirect: 'follow', cache: 'no-store', signal });
  } catch {
    if (signal.aborted) return fail('timeout', `${host} took too long to answer.`);
    return fail('network', `The browser could not reach ${host}.`);
  }
  const finalUrl = res.url || url;
  const end = readTarget(finalUrl, local);
  if (!end.ok || end.origin !== origin) {
    void res.body?.cancel().catch(() => {});
    const where = end.ok ? hostOf(end.origin) : 'another site';
    return fail('redirected', `${host} sent the page on to ${where}, which Once may not read.`, end.ok ? end.origin : undefined);
  }
  const type = res.headers.get('content-type');
  if (type && !HTML_TYPE.test(type)) {
    void res.body?.cancel().catch(() => {});
    return fail('not-html', `${host} did not answer with a web page.`);
  }
  let html: string;
  try {
    html = await readCapped(res);
  } catch (e) {
    if (e instanceof TooLarge) return fail('too-large', `The page on ${host} is larger than 3 MB.`);
    if (signal.aborted) return fail('timeout', `${host} took too long to answer.`);
    return fail('network', `The page on ${host} could not be read.`);
  }
  if (!type && !looksLikeHtml(html)) return fail('not-html', `${host} did not answer with a web page.`);
  if (botWall(res.status, html)) {
    return fail('blocked', `${host} showed a check for robots instead of the page. Open the page in a tab, answer the check, then try again.`);
  }
  return { ok: true, status: res.status, finalUrl: end.url, html };
}

/** The page to read, once its address is fine and the person allowed it (the Chrome grant and readSites both). */
export async function readable(url: string, local: boolean): Promise<{ ok: true; url: string; origin: string } | Extract<ReadReply, { ok: false }>> {
  const t = readTarget(url, local);
  if (!t.ok) return { ok: false, error: 'bad-url', message: t.reason };
  if (!(await allowed(t.origin)) || !(await pageAllowed(t.origin, t.url))) {
    return { ok: false, error: 'needs-permission', message: `Once needs your OK to read this page on ${hostOf(t.origin)}.`, origin: t.origin };
  }
  await touchPage(t.origin, t.url);
  return t;
}

export async function readPage(url: string, local: boolean): Promise<ReadReply> {
  const t = await readable(url, local);
  if (!t.ok) return t;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), READ_TIMEOUT_MS);
  try {
    // Product pages are public: no session, so account details in the page header never come back.
    const first = await fetchOnce(t.url, t.origin, local, 'omit', ac.signal);
    if (first.ok || first.error !== 'blocked') return first;
    // A robot check the person may already have answered in a tab: once more with their session, for this page only.
    return await fetchOnce(t.url, t.origin, local, 'include', ac.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function hasSite(url: string, local: boolean): Promise<SiteReply> {
  const t = readTarget(url, local);
  const site = t.ok ? sitePattern(t.origin, local) : undefined;
  if (!t.ok || !site) return { ok: false, error: 'bad-site', message: 'Once asks for one https page at a time.' };
  return { ok: true, granted: (await allowed(site)) && (await pageAllowed(site, t.url)) };
}

async function openWindow(url: string): Promise<number | undefined> {
  try {
    return (await chrome.windows.create({ url, type: 'popup', width: 440, height: 460, focused: true })).id;
  } catch {
    await chrome.tabs.create({ url, active: true });
    return undefined;
  }
}

/** The open site-access window's tab, if the person has not closed it. */
async function reusableTab(windowId: number | undefined): Promise<number | undefined> {
  if (windowId === undefined) return undefined;
  try { return (await chrome.tabs.query({ windowId }))[0]?.id; } catch { return undefined; }
}

// Asks run one at a time, so a burst of them still sees the window and the time of the one before.
let asking: Promise<unknown> = Promise.resolve();

/**
 * Opens the extension page that asks the person (site-access.html) for one product page. chrome.permissions.request
 * needs a click in an extension page, so the service worker never requests anything itself; the web page polls
 * HAS_SITE. One window at a time: a later ask reuses it, and each site is asked for at most once per ASK_INTERVAL_MS.
 */
export function askSite(url: string, local: boolean): Promise<SiteReply> {
  const p = asking.then(() => askOnce(url, local, Date.now()));
  asking = p.catch(() => {});
  return p;
}

async function askOnce(url: string, local: boolean, now: number): Promise<SiteReply> {
  const has = await hasSite(url, local);
  if (!has.ok || has.granted) return has;
  const t = readTarget(url, local);
  if (!t.ok) return { ok: false, error: 'bad-site', message: t.reason };
  const state = (await session.get('siteAccess')) ?? { asks: {} };
  if (now - (state.asks[t.origin] ?? -Infinity) < ASK_INTERVAL_MS) return { ok: true, granted: false, opened: false };
  const page = chrome.runtime.getURL(`site-access.html?url=${encodeURIComponent(t.url)}`);
  let windowId: number | undefined;
  const tabId = await reusableTab(state.windowId);
  if (tabId !== undefined && state.windowId !== undefined) {
    try {
      await chrome.tabs.update(tabId, { url: page });
      await chrome.windows.update(state.windowId, { focused: true });
      windowId = state.windowId;
    } catch { /* closed meanwhile: open a new one */ }
  }
  windowId ??= await openWindow(page);
  const asks = Object.fromEntries(Object.entries(state.asks).filter(([, at]) => now - at < ASK_INTERVAL_MS));
  await session.set('siteAccess', { asks: { ...asks, [t.origin]: now }, ...(windowId !== undefined && { windowId }) });
  return { ok: true, granted: false, opened: true };
}
