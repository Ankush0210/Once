// READ_PAGE with render: true. Some shops send a shell that their own scripts fill in after load (the price depends
// on the person's delivery area), so a plain fetch finds no price. This reads the page after its scripts ran, in the
// person's own Chrome: always a fresh, muted background tab that never takes focus and is closed after. Never a tab
// the person has open: its page may be hours old, Chrome may have discarded it, and they may be using it. Same checks
// as a fetch (readable), and the tab must still show that exact page when it is read: a redirect or a script
// navigation to another page of the site (an orders or address page, with the person's session) is refused. What comes
// back is the page's markup without scripts (page data kept), form fields, typed text, data attributes or token metas.
// Cookies are never read, and page content is never logged.
import { hostOf, pageAllowed, readTarget } from '../shared/site-access';
import { botWall, fail, MAX_PAGE_BYTES, readable, type ReadReply } from './read-page';

/** From the click to the read, page load included. */
export const RENDER_TIMEOUT_MS = 20_000;
export const RENDER_POLL_MS = 500;
/** The prices on the page must read the same this long before it counts as settled (a delivery-area price comes late). */
export const RENDER_SETTLE_MS = 1_500;
/** One chrome.tabs or chrome.scripting call: a renderer stuck in a script loop or a dialog may never answer. */
export const CALL_TIMEOUT_MS = 5_000;
/** One render, whatever hangs: past this the read gives up, its tab is closed and the queue moves on. */
export const RENDER_HARD_MS = RENDER_TIMEOUT_MS + 2 * CALL_TIMEOUT_MS;
/** Renders that may wait behind the running one; more are refused as busy rather than piling up. */
export const MAX_WAITING = 2;

/**
 * Runs in the page (self-contained: executeScript sends only its source). Whether a price shows yet (a currency mark
 * by digits outside the site's header and nav, or schema.org price data) and a fingerprint of just those prices, so a
 * countdown or ticker elsewhere on the page does not keep it from settling.
 */
export function probePage(): { priced: boolean; sig: string } {
  const parts: string[] = [];
  // A banner header ("Free delivery above ₹499") is not the price; a header inside the content may hold it.
  const skip = (e: Element) => e.matches('script, style, noscript, template, nav, [role=banner], [role=navigation]')
    || (e.tagName === 'HEADER' && !e.parentElement?.closest('main, article, section, [role=main]'));
  const walk = (n: Node): void => {
    if (n.nodeType === 3) parts.push(n.nodeValue ?? '');
    else if (n.nodeType === 1 && !skip(n as Element)) n.childNodes.forEach(walk);
  };
  if (document.body) walk(document.body);
  // Pieces joined and whitespace collapsed, so a symbol and its amount in separate blocks still read as one price.
  const text = parts.join(' ').replace(/\s+/g, ' ');
  const prices = text.match(/(?:[$€£¥₹]|\b(?:rs\.?|inr|usd|eur|gbp))\s?\d[\d.,]*|\d[\d.,]*\s?[€£₹]/gi) ?? [];
  const data = !!document.querySelector('[itemprop~="price"]')
    || Array.from(document.querySelectorAll('script[type="application/ld+json" i]')).some((s) => /"(?:low)?price"\s*:/i.test(s.textContent ?? ''));
  return { priced: data || prices.length > 0, sig: prices.join('|') };
}

/**
 * Runs in the page (self-contained). A copy of its markup and the address it shows: scripts out except JSON-LD page
 * data; every input, textarea, select and datalist out, and the text of editable regions emptied (nothing typed or
 * prefilled leaves the tab); meta tags out except the product and price ones Once reads (no csrf or session tokens);
 * data-* attributes out except data-testid (a page keeps the person's email or pincode there). Style rules the page
 * added through the CSS object model are written into the copy, so text the page hides stays hidden when Once reads it.
 */
export function serializePage(): { href: string; html: string } {
  const root = document.documentElement.cloneNode(true) as HTMLElement;
  const live = document.querySelectorAll('style');
  const copy = root.querySelectorAll('style');
  live.forEach((s, i) => {
    try {
      const css = Array.from(s.sheet?.cssRules ?? []).map((r) => r.cssText).join('\n');
      if (css && !(s.textContent ?? '').trim() && copy[i]) copy[i].textContent = css;
    } catch { /* a sheet the page may not read */ }
  });
  try {
    const adopted = document.adoptedStyleSheets.flatMap((sh) => Array.from(sh.cssRules).map((r) => r.cssText)).join('\n');
    if (adopted) root.querySelector('head')?.append(Object.assign(document.createElement('style'), { textContent: adopted }));
  } catch { /* none */ }
  root.querySelectorAll('script').forEach((s) => { if ((s.getAttribute('type') ?? '').trim().toLowerCase() !== 'application/ld+json') s.remove(); });
  root.querySelectorAll('input, textarea, select, datalist').forEach((e) => e.remove());
  root.querySelectorAll('[contenteditable]:not([contenteditable="false" i])').forEach((e) => e.replaceChildren());
  root.querySelectorAll('meta').forEach((m) => {
    const prop = (m.getAttribute('property') ?? '').toLowerCase();
    if (!m.hasAttribute('itemprop') && !m.hasAttribute('charset') && !/^(?:og|product):/.test(prop)) m.remove();
  });
  for (const e of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const a of Array.from(e.attributes)) if (a.name.startsWith('data-') && a.name !== 'data-testid') e.removeAttribute(a.name);
  }
  return { href: location.href, html: `${document.doctype ? '<!doctype html>' : ''}${root.outerHTML}` };
}

class Hung extends Error {}
class Gone extends Error {}

/** `p`, or Hung after `ms`. */
function within<T>(p: Promise<T>, ms = CALL_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Hung()), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

async function inTab<T>(tabId: number, func: () => T): Promise<T | undefined> {
  try {
    const [r] = await within(chrome.scripting.executeScript({ target: { tabId }, func }));
    return r?.result as T | undefined;
  } catch {
    return undefined; // still loading, an error page, or a renderer that did not answer in time
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Target = { url: string; origin: string };

/**
 * `href` as readTarget writes it when it is still the page the person allowed: the same address; or the same path
 * with every query parameter of the allowed address kept (a page's scripts often add some with
 * history.replaceState); or another page on that site they allowed too. Otherwise undefined.
 */
async function samePage(t: Target, href: string, local: boolean): Promise<string | undefined> {
  const end = readTarget(href, local);
  if (!end.ok || end.origin !== t.origin) return undefined;
  if (end.url === t.url) return end.url;
  const a = new URL(t.url);
  const b = new URL(end.url);
  const kept = [...new Set(a.searchParams.keys())].every((k) => a.searchParams.getAll(k).join('\n') === b.searchParams.getAll(k).join('\n'));
  return (a.pathname === b.pathname && kept) || (await pageAllowed(t.origin, end.url)) ? end.url : undefined;
}

const NAVIGATED = (host: string) => fail('navigated', `${host} showed another page than the one you allowed, so Once did not read it.`);

async function readInTab(t: Target, local: boolean, tab: { id?: number }, signal: AbortSignal): Promise<ReadReply> {
  const host = hostOf(t.origin);
  const late = () => fail('timeout', `${host} took too long to load in the background tab.`);
  const made = chrome.tabs.create({ url: t.url, active: false });
  // A tab Chrome opens only after this read gave up is closed straight away.
  void made.then((tb) => { if (signal.aborted && tb.id !== undefined) void chrome.tabs.remove(tb.id).catch(() => {}); }, () => {});
  let id: number | undefined;
  try { id = (await within(made)).id; } catch { /* below */ }
  if (signal.aborted) return late();
  if (id === undefined) return fail('network', `Chrome could not open ${host} in a background tab.`);
  tab.id = id;
  void chrome.tabs.update(id, { muted: true }).catch(() => {});
  const tabId = id;

  // 'here' once the tab shows the allowed page, loading or not: a tracker that holds back the load event does not
  // keep a priced page from being read. Elsewhere it is judged once loading stops (a redirect chain may pass
  // through other pages on its way).
  const where = async (): Promise<'wait' | 'here' | ReadReply> => {
    let tb: chrome.tabs.Tab;
    try { tb = await within(chrome.tabs.get(tabId)); } catch (e) { if (e instanceof Hung) return 'wait'; throw new Gone(); }
    const moving = !!tb.pendingUrl && tb.pendingUrl !== tb.url;
    if (tb.url && !moving && await samePage(t, tb.url, local)) return 'here';
    if (tb.status !== 'complete') return 'wait';
    const end = tb.url ? readTarget(tb.url, local) : undefined;
    const to = end?.ok ? end.origin : undefined;
    if (to === t.origin) return NAVIGATED(host);
    return fail('redirected', `${host} sent the page on to ${to ? hostOf(to) : 'another site'}, which Once may not read.`, to);
  };

  try {
    const start = Date.now();
    let last: string | undefined;
    let since = 0;
    let seen = false;
    for (;;) {
      if (signal.aborted) return late();
      const w = await where();
      if (typeof w === 'object') return w;
      if (w === 'here') {
        const p = await inTab(tabId, probePage);
        if (p) {
          seen = true;
          if (p.sig !== last) { last = p.sig; since = Date.now(); } else if (p.priced && Date.now() - since >= RENDER_SETTLE_MS) break;
        }
      }
      if (Date.now() - start >= RENDER_TIMEOUT_MS) break; // read what shows by now; the page judges it
      await sleep(RENDER_POLL_MS);
    }
    if (!seen) return fail('timeout', `${host} did not finish loading in the background tab.`);
    const got = await inTab(tabId, serializePage);
    if (signal.aborted) return late();
    if (!got || typeof got.html !== 'string' || typeof got.href !== 'string') return fail('network', `The page on ${host} could not be read.`);
    // Checked again on what was read: the page may have moved on between the last look and the read.
    const finalUrl = await samePage(t, got.href, local);
    if (!finalUrl) return NAVIGATED(host);
    if (got.html.length > MAX_PAGE_BYTES) return fail('too-large', `The page on ${host} is larger than 3 MB.`);
    if (botWall(200, got.html)) return fail('blocked', `${host} showed a robot check. Open the page in a tab, answer it there, then try again.`);
    return { ok: true, status: 200, finalUrl, html: got.html, rendered: true };
  } catch (e) {
    if (e instanceof Gone) return fail('network', `The tab with ${host} was closed before the page could be read.`);
    throw e;
  }
}

async function renderOnce(url: string, local: boolean): Promise<ReadReply> {
  const t = await readable(url, local);
  if (!t.ok) return t;
  const tab: { id?: number } = {};
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<ReadReply>((resolve) => {
    timer = setTimeout(() => resolve(fail('timeout', `${hostOf(t.origin)} took too long to load in the background tab.`)), RENDER_HARD_MS);
  });
  try {
    return await Promise.race([readInTab(t, local, tab, ac.signal), deadline]);
  } finally {
    clearTimeout(timer);
    ac.abort(); // an abandoned read stops at its next step
    if (tab.id !== undefined) void chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// One render at a time, so a burst of setups or runs never opens a row of tabs.
let queue: Promise<unknown> = Promise.resolve();
/** Renders running or waiting. */
let pending = 0;

export function renderPage(url: string, local: boolean): Promise<ReadReply> {
  if (pending > MAX_WAITING) return Promise.resolve(fail('busy', 'Once is already reading other pages in background tabs. It will try again on the next check.'));
  pending++;
  const p = queue.then(() => renderOnce(url, local)).finally(() => { pending--; });
  queue = p.catch(() => {});
  return p;
}
