// Finds the readable text of any page with code: an article body (articleBody, the longest <article>), <main> or
// role=main, or else the region holding the most running text, without menus, the site header and footer, cookie
// banners, adverts, share bars, comments, reference lists and forms. Section headings stay, as "## " lines, so a long
// page splits into parts at section ends (parts.ts). Only element text is read, never form field values, so a
// password or card number on the page can't reach a prompt.
import { detectLang } from '@once/ai';

export interface Article {
  title: string;
  byline: string | null;
  date: string | null;
  /** Running text: blocks separated by blank lines, headings as "## " lines. */
  text: string;
  /** Primary language subtag ('en', 'ja' …), or 'unknown'. */
  lang: string;
}

/** Less running text than this is a loading shell or an error page, nothing to summarize. */
const MIN_CHARS = 200;
const DROP = [
  'script', 'style', 'noscript', 'template', 'iframe', 'object', 'svg', 'canvas', 'nav', 'aside', 'footer', 'form', 'button',
  'select', 'textarea', 'input', 'dialog', 'figure', '[hidden]', '[aria-hidden="true"]', '[role="navigation"]',
  '[role="complementary"]', '[role="contentinfo"]', '[role="search"]', '[role="dialog"]', '[role="banner"]', '[aria-modal="true"]',
].join(', ');
// Matched as whole words of id and class (camelCase and BEM split), so "head" or "shadow" never match "ad".
const JUNK_NAME = /\b(?:comments?|share|sharing|social|related|recommended|promo|advert|advertisement|ads?|sponsored|newsletter|subscribe|signup|cookies?|consent|popup|modal|breadcrumbs?|tags|most ?read|read ?next|paywall|references|reflist|footnotes|navbox|toc)\b/;
const JUNK_LINE = /^(?:advertisement|sponsored(?: content)?|subscribe\b|sign up\b|read (?:next|more|also)\b|related\b|share (?:this|on)\b|follow us\b|most read\b)/i;
const BLOCKS = 'p, h2, h3, h4, h5, h6, li, blockquote, pre, dd';
const HEADING = /^H[2-6]$/;
// What counts as running text when no element says where the content is.
const RUNNING = 'p, li, pre, blockquote, dd';
const META_NAME = /\b(?:byline|author|authors|dateline|meta)\b/;

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const nameWords = (e: Element) =>
  `${e.id} ${e.getAttribute('class') ?? ''}`.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ');

const linkShare = (e: Element, len: number) =>
  Array.from(e.querySelectorAll('a')).reduce((n, a) => n + clean(a.textContent).length, 0) / len;

const SKIP = 'data-once-skip';

/** Paragraph-ish text of `root` without the page furniture or `skip` (title, byline); the page itself is untouched. */
function bodyText(root: Element, skip: Element[]): string {
  for (const e of skip) e.setAttribute(SKIP, '');
  const copy = root.cloneNode(true) as Element;
  for (const e of skip) e.removeAttribute(SKIP);
  for (const e of Array.from(copy.querySelectorAll(`${DROP}, [${SKIP}], h1, header`))) e.remove();
  for (const e of Array.from(copy.querySelectorAll('[id], [class]'))) if (JUNK_NAME.test(nameWords(e))) e.remove();
  const lines: string[] = [];
  for (const b of Array.from(copy.querySelectorAll(BLOCKS))) {
    // A block holding blocks (a list item with a nested list) gives only its own text; its inner blocks follow on their own.
    const own = b.querySelector(BLOCKS) ? b.cloneNode(true) as Element : b;
    if (own !== b) for (const inner of Array.from(own.querySelectorAll(BLOCKS))) inner.remove();
    const t = clean(own.textContent);
    if (!t || (t.length < 120 && JUNK_LINE.test(t))) continue;
    // A short block that is mostly links is a menu or a "more stories" list.
    if (t.length < 200 && linkShare(own, t.length) > 0.6) continue;
    lines.push(b.tagName === 'LI' ? `• ${t}` : HEADING.test(b.tagName) ? `## ${t}` : t);
  }
  const text = lines.join('\n\n');
  return text.length >= MIN_CHARS ? text : clean(copy.textContent);
}

/** Readability-style: each block of running text scores its parent in full and its grandparent by half; the top scorer wins. */
function densest(doc: Document): Element | undefined {
  const score = new Map<Element, number>();
  for (const p of Array.from(doc.querySelectorAll(RUNNING))) {
    if (p.closest(DROP) || p.querySelector(RUNNING)) continue;
    const n = clean(p.textContent).length;
    if (n < 25 || linkShare(p, n) > 0.6) continue;
    const parent = p.parentElement;
    if (parent) score.set(parent, (score.get(parent) ?? 0) + n);
    const grand = parent?.parentElement;
    if (grand) score.set(grand, (score.get(grand) ?? 0) + n / 2);
  }
  let best: Element | undefined;
  for (const [e, s] of score) if (!best || s > score.get(best)!) best = e;
  return best;
}

function pickRoot(doc: Document): Element | undefined {
  const body = doc.querySelector('[itemprop="articleBody"]');
  if (body) return body;
  const articles = Array.from(doc.querySelectorAll('article'));
  const longest = articles.sort((a, b) => clean(b.textContent).length - clean(a.textContent).length)[0];
  if (longest && clean(longest.textContent).length >= MIN_CHARS) return longest;
  return doc.querySelector('main, [role="main"]') ?? densest(doc);
}

/** Not part of the site's menus, banner or footer (a header inside the article heads the article). */
const outside = (doc: Document, sel: string) => Array.from(doc.querySelectorAll(sel)).filter((e) => {
  const header = e.closest('header');
  return !e.closest('nav, footer') && (!header || !!header.closest('article, main'));
});

const firstText = (els: (Element | null | undefined)[], max: number): { el?: Element; text: string } | undefined => {
  for (const el of els) {
    const text = clean(el?.textContent);
    if (el && text && text.length <= max) return { el, text };
  }
  return undefined;
};

/** The readable text of `doc`, or null when the page has too little running text to summarize. */
export function extractArticle(doc: Document): Article | null {
  const root = pickRoot(doc);
  if (!root) return null;
  const meta = (sel: string) => clean(doc.querySelector(sel)?.getAttribute('content')) || null;
  const h1 = root.querySelector('h1') ?? outside(doc, 'h1')[0];
  const title = clean(h1?.textContent) || meta('meta[property="og:title"]') || clean(doc.title);
  // The byline sits in the article, or beside it when the body is a bare text block (title and byline above it).
  const metaEls = [...Array.from(root.querySelectorAll('[class], [id]')), ...outside(doc, '[class], [id]')].filter((e) => META_NAME.test(nameWords(e)));
  const by = firstText([...Array.from(root.querySelectorAll('[rel="author"], [itemprop="author"]')), ...metaEls], 160);
  const time = root.querySelector('time') ?? doc.querySelector('article time');
  const date = clean(time?.textContent) || clean(time?.getAttribute('datetime')) || meta('meta[property="article:published_time"]');
  const text = bodyText(root, [h1, by?.el, time].filter((e): e is Element => !!e));
  if (text.length < MIN_CHARS) return null;
  const fromText = detectLang(text.slice(0, 4000));
  const declared = clean(doc.documentElement.getAttribute('lang')).toLowerCase().split(/[-_]/)[0];
  return {
    title: title.slice(0, 200), byline: by?.text ?? meta('meta[name="author"]'), date: date || null, text,
    lang: fromText !== 'unknown' ? fromText : declared || 'unknown',
  };
}
