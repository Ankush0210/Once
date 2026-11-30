// Lists of posts on a page (jobs, notices, results, releases): repeated sibling elements that each hold a web link
// and text. The model only picks a list id from a short description of each list; code builds the list rule
// (where the list is, which children are its posts) and live-tests it, like the price rule (candidates.ts).
import { estTokens, type AIClient, type BuiltPrompt } from '@once/ai';
import type { OutSchema } from '@once/spec';
import { clean, isVisible, regionOf } from '@once/runtime/act/fingerprint';
import { makeLocator, queryLocator } from '@once/runtime/act/make-locator';
import { redactPersonal } from '../../candidates';

export interface Post { title: string; link: string; snippet: string }

/** Data, not code: a locator for the list element, and the signature (`tag` or `tag.class`) of its post children. */
export interface ListRule { list: { css: string; nth?: number }; item: string }

export interface FoundList { id: string; el: Element; item: string; region: string; posts: Post[] }

export const MIN_POSTS = 3;
const MAX_LISTS = 30;
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'SELECT', 'DATALIST', 'svg']);
const HEADING = 'h1,h2,h3,h4,h5,h6,[role=heading]';
// Lowercase words only: script-built sites name classes with build hashes that change on every deploy.
const WORD_CLASS = /^[a-z]+(?:[-_][a-z]+)*$/;
const REGION_SCORE: Record<string, number> = { main: 10, unknown: 0, dialog: -10, aside: -20, header: -40, nav: -40, footer: -40 };
/** Site parts: a fetched page with lists only there likely gets its posts from its own scripts. */
export const SITE_REGIONS = new Set(['header', 'nav', 'footer']);

/** `li`, or `div.post`: the tag and the first word-like class, so ads or pagers beside the posts group apart. */
export function signature(e: Element): string {
  const c = Array.from(e.classList).find((x) => WORD_CLASS.test(x) && x.replace(/[-_]/g, '').length >= 3);
  return c ? `${e.tagName.toLowerCase()}.${c}` : e.tagName.toLowerCase();
}

function webLink(a: Element, base: string): string | undefined {
  const href = a.getAttribute('href');
  if (!href) return undefined;
  try {
    const u = new URL(href, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    u.hash = ''; // "#top" and the like: the same post
    return u.href;
  } catch {
    return undefined;
  }
}

const hiddenText = (e: Element) => SKIP.has(e.tagName) || e.hasAttribute('hidden') || e.getAttribute('aria-hidden') === 'true';

/** Text nodes joined with spaces, so "<a>Title</a><p>Text</p>" reads as two words. Form values are never read. */
function textOf(el: Element, max = 400): string {
  const parts: string[] = [];
  let size = 0;
  const walk = (n: Node) => {
    if (size > max) return;
    if (n.nodeType === 3) { parts.push(n.textContent ?? ''); size += parts[parts.length - 1]!.length + 1; }
    else if (n.nodeType === 1 && !hiddenText(n as Element)) n.childNodes.forEach(walk);
  };
  walk(el);
  return clean(parts.join(' '), max);
}

/**
 * One post: its title (the heading, else the link text with the most words) and that link as an absolute web
 * address. Null when it has no web link with text.
 */
export function readPost(el: Element, base: string): Post | null {
  if (!isVisible(el)) return null;
  const anchors = (el.matches('a[href]') ? [el] : Array.from(el.querySelectorAll('a[href]')))
    .filter((a) => !a.closest('[hidden],[aria-hidden="true"]') && webLink(a, base) && textOf(a, 160).length >= 2);
  if (!anchors.length) return null;
  const heading = el.querySelector(HEADING);
  const headText = heading ? textOf(heading, 160) : '';
  const a = anchors.find((x) => heading && (heading.contains(x) || x.contains(heading)))
    ?? anchors.reduce((best, x) => (textOf(x, 160).length > textOf(best, 160).length ? x : best));
  const title = headText.length >= 2 ? headText : textOf(a, 160);
  const all = textOf(el);
  const at = all.indexOf(title);
  const snippet = clean(at >= 0 ? `${all.slice(0, at)} ${all.slice(at + title.length)}` : all, 200);
  return { title, link: webLink(a, base)!, snippet };
}

/**
 * Every list of ≥3 posts: for each element, its children grouped by signature. A list inside a post of another
 * list (the tags of each article) is listed once per shape, not once per post. Ranked by where it sits and how
 * many posts it has before the cap; ids follow page order.
 */
export function findLists(doc: Document, pageUrl: string): FoundList[] {
  const found: (Omit<FoundList, 'id'> & { score: number; order: number })[] = [];
  const itemOwner = new Map<Element, number>();
  const shapes = new Set<string>();
  for (const parent of Array.from(doc.body?.querySelectorAll('*') ?? [])) {
    if (parent.childElementCount < MIN_POSTS || SKIP.has(parent.tagName) || parent.closest('[hidden],[aria-hidden="true"]')) continue;
    const groups = new Map<string, Element[]>();
    for (const k of Array.from(parent.children)) {
      const s = signature(k);
      groups.set(s, [...(groups.get(s) ?? []), k]);
    }
    for (const [item, kids] of groups) {
      if (kids.length < MIN_POSTS) continue;
      const read = kids.map((k) => [k, readPost(k, pageUrl)] as const).filter((x): x is readonly [Element, Post] => x[1] !== null);
      if (read.length < MIN_POSTS) continue;
      let owner: number | undefined;
      for (let e = parent.parentElement; e && owner === undefined; e = e.parentElement) owner = itemOwner.get(e);
      if (owner !== undefined) {
        const shape = `${owner}|${shapeOf(parent)}>${item}`;
        if (shapes.has(shape)) continue;
        shapes.add(shape);
      }
      const region = regionOf(parent);
      const titles = read.reduce((n, [, p]) => n + p.title.length, 0) / read.length;
      const score = (REGION_SCORE[region] ?? 0) + Math.min(read.length, 30) + (titles >= 15 ? 10 : 0);
      for (const [k] of read) itemOwner.set(k, found.length);
      found.push({ el: parent, item, region, posts: read.map(([, p]) => p), score, order: found.length });
    }
  }
  return [...found].sort((a, b) => b.score - a.score || a.order - b.order).slice(0, MAX_LISTS)
    .sort((a, b) => a.order - b.order)
    .map(({ score: _s, order: _o, ...f }, i) => ({ ...f, id: `l${i + 1}` }));
}

const shapeOf = (e: Element) => [e, e.parentElement, e.parentElement?.parentElement].filter(Boolean).map((x) => signature(x!)).join('<');

/** A locator that finds exactly `el` again: makeLocator's, else a tag path with nth-of-type. Never role + name. */
export function ruleFor(el: Element, item: string): ListRule | undefined {
  const loc = makeLocator(el);
  let list: ListRule['list'] = { css: loc.css, ...(loc.nth !== undefined && { nth: loc.nth }) };
  if (loc.css === '*') {
    let css = '';
    for (let e: Element | null = el, i = 0; e && e.tagName !== 'HTML' && i < 8; e = e.parentElement, i++) {
      let n = 1;
      for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === e.tagName) n++;
      css = `${e.tagName.toLowerCase()}:nth-of-type(${n})${css ? ` > ${css}` : ''}`;
    }
    list = { css };
  }
  const hits = queryLocator(el.ownerDocument, list);
  return hits.length === 1 && hits[0] === el ? { list, item } : undefined;
}

/** L0: apply the saved rule. Exactly one list element; its children with the saved signature that read as posts. */
export function readList(doc: Document, rule: ListRule, pageUrl: string): { ok: true; posts: Post[] } | { ok: false; reason: string } {
  const hits = queryLocator(doc, rule.list);
  if (hits.length !== 1) return { ok: false, reason: `list rule found ${hits.length} lists` };
  const out = Array.from(hits[0]!.children).filter((k) => signature(k) === rule.item).map((k) => readPost(k, pageUrl))
    .filter((p): p is Post => p !== null);
  return out.length ? { ok: true, posts: out } : { ok: false, reason: 'list rule found no posts' };
}

/** Short and stable: the same link and title is the same post across runs and layouts. */
export function postKey(p: Pick<Post, 'title' | 'link'>): string {
  // cyrb53: 53 bits, so a few hundred keys practically never collide.
  const s = `${p.link}\n${p.title}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// Page text is untrusted: one line per cell, no column separators.
const cell = (s: string, max: number) => s.replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return cell(url, 80); } };

export const LIST_PICK_SCHEMA: OutSchema = {
  type: 'object', properties: { list: { type: 'string', maxLength: 16 } }, required: ['list'],
};

/**
 * The pick prompt. `userText` is every part built from the page (its title and host, each list's count, region and
 * first three item texts, the previous sample when healing, earlier failures), so the consent preview and the ledger
 * show exactly what leaves the device. `session`: read in a tab of the person's Chrome, so contact details are redacted.
 */
export function listPickPrompt(
  lists: FoundList[],
  page: { url: string; title: string },
  opts: { session?: boolean; previous?: string[]; failures?: string[] } = {},
): BuiltPrompt {
  const tidy = (t: string) => (opts.session ? redactPersonal(t) : t);
  const quote = (t: string) => `"${cell(tidy(t), 70)}"`;
  const user = [
    `Page: ${cell(tidy(page.title), 120)} (${hostOf(page.url)})`,
    ...(opts.previous?.length ? [`Before, the posts list began with: ${opts.previous.slice(0, 3).map(quote).join(' / ')}`] : []),
    'Lists (id|items|region|first items):',
    ...lists.map((l) => `${l.id}|${l.posts.length}|${l.region}|${l.posts.slice(0, 3).map((p) => quote(p.title)).join(' / ')}`),
    ...(opts.failures?.length ? [`Earlier picks failed: ${opts.failures.map((f) => cell(tidy(f), 200)).join('; ')}. Choose again.`] : []),
  ].join('\n');
  const text = [
    'You choose which list on a web page holds its posts: job openings, notices, exam results, releases or articles, the list that gets a new item when something is posted. Not menus, navigation, footers, tags or page numbers. Reply with JSON only.',
    user,
    'Rules: choose only an id from the list; use "none" if no list holds posts.',
    'Output: {"list":"<id or none>"}',
  ].join('\n');
  return { text, userText: user, estTokens: estTokens(text) };
}

export const NO_LIST_PICKED = 'the model found no posts list on the page';

export type ListPick =
  | { ok: true; rule: ListRule; posts: Post[]; pick: string }
  | { ok: false; stage: 'model' | 'test'; reason: string };

/** One pick at `client`'s level; code builds the rule and live-tests it on the same page (≥3 posts, the same list). */
export async function pickList(client: AIClient, doc: Document, lists: FoundList[], prompt: BuiltPrompt, pageUrl: string): Promise<ListPick> {
  const r = await client.generate(prompt, LIST_PICK_SCHEMA);
  if (!r.ok) return { ok: false, stage: 'model', reason: r.error.message };
  const json = r.value.json as { list?: unknown } | undefined;
  if (!json || typeof json !== 'object' || typeof json.list !== 'string') return { ok: false, stage: 'model', reason: 'the reply was not {"list": "<id>"}' };
  // Trust boundary: only a listed id counts; anything else is "none".
  const found = lists.find((l) => l.id === json.list);
  const fail = (reason: string): ListPick => ({ ok: false, stage: 'test', reason });
  if (!found) return fail(NO_LIST_PICKED);
  const rule = ruleFor(found.el, found.item);
  if (!rule) return fail(`no stable rule for list ${found.id}`);
  const read = readList(doc, rule, pageUrl);
  if (!read.ok) return fail(read.reason);
  if (read.posts.length < MIN_POSTS) return fail(`the rule found only ${read.posts.length} posts`);
  if (read.posts.length !== found.posts.length || read.posts[0]!.link !== found.posts[0]!.link) return fail('the rule found a different list than the one picked');
  return { ok: true, rule, posts: read.posts, pick: found.id };
}
