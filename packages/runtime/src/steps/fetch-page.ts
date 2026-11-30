import { fetchOriginDeclared } from '@once/spec';
import { htmlText, htmlTitle, MAX_HTML_CHARS } from '../html-text';
import type { StepHandler } from '../context';
import { done, fail, optText, text } from './util';

const LOOPBACK = /^(?:localhost|[a-z0-9-]+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** https only; http only to loopback hosts in eval/test builds (same rule as validator rule 9). */
export function fetchAllowed(url: string, allowLocalhost: boolean): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.username || u.password) return false;
  if (u.protocol === 'https:') return allowLocalhost || !LOOPBACK.test(u.hostname);
  return u.protocol === 'http:' && allowLocalhost && LOOPBACK.test(u.hostname);
}

/** Narrows fetched html to the first element matching `selector`. Needs a DOM (offscreen doc, tests). */
function select(html: string, selector: string): string | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.querySelector(selector)?.outerHTML ?? null;
}

/**
 * code.fetch_page: fetches a page (status ≥ 400 fails), optionally narrowed to `selector`; html ≤ 500 KB.
 * Only to hosts the recipe declares (literal fetch URLs and url inputs, fetchOrigins); a redirect that
 * ends elsewhere is dropped, so a page can't hand run data on to another host.
 */
export const fetchPage: StepHandler = async (p, { ctx }) => {
  const url = text(p, 'url');
  if (!fetchAllowed(url, ctx.allowLocalhost === true)) return fail(`fetch not allowed: ${url.slice(0, 200)}`, 'FETCH_FAILED');
  if (!fetchOriginDeclared(url, ctx.recipe, ctx.inputs)) return fail(`fetch host not declared by the recipe: ${url.slice(0, 200)}`, 'FETCH_FAILED');
  const page = await ctx.host.fetchPage(url);
  if (page.url && page.url !== url && !(fetchAllowed(page.url, ctx.allowLocalhost === true) && fetchOriginDeclared(page.url, ctx.recipe, ctx.inputs))) {
    return fail(`fetch redirected to an undeclared host: ${page.url.slice(0, 200)}`, 'FETCH_FAILED');
  }
  if (page.status >= 400) return fail(`fetch failed with HTTP ${page.status}`, 'FETCH_FAILED', { status: page.status });
  const selector = optText(p, 'selector');
  if (!selector) return done({ text: page.text, html: page.html.slice(0, MAX_HTML_CHARS), title: page.title, status: page.status });
  let part: string | null;
  try { part = select(page.html, selector); } catch { return fail(`bad selector: ${selector}`); }
  if (part === null) return fail(`nothing on the page matches ${selector}`);
  const html = part.slice(0, MAX_HTML_CHARS);
  return done({ text: htmlText(html), html, title: page.title || htmlTitle(page.html), status: page.status });
};
