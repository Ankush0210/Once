// Compact candidate list for "which element is the price?" picks. The model only picks ids from this list;
// code builds and live-tests the locator (repo hard rule: the model never writes selectors).
import { buildPickPrompt, PickSchema, readPicks, type AIClient, type BuiltPrompt, type PickCandidate, type PickItem, type PickOutline } from '@once/ai';
import { clean, isVisible, nearText, regionOf, roleOf } from '@once/runtime/act/fingerprint';
import { isSemanticClass, makeLocator, queryLocator } from '@once/runtime/act/make-locator';
import type { Locator } from '@once/spec';
import { structuredOffers, type DataOffer } from './page-doc';
import {
  formatMoney, hasCurrencyMark, isPriceNote, oldCueBefore, parsePrice, parseStock, priceProblem, readPrice, stockFromAvailability, STOCK_WORDS,
} from './price';

export const MAX_CANDIDATES = 80;
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'OPTION', 'SELECT', 'TEXTAREA', 'INPUT']);
// Struck-through old prices ("<del>$30.00</del> $24.99") are not part of the current price.
const STRUCK = new Set(['DEL', 'S', 'STRIKE']);
// Screen-reader copies of a price ("$24.99" beside the "$" "24" "99" spans that show it).
const SR_ONLY = /(?:^|[\s_-])(?:sr-only|visually-?hidden|screen-?reader(?:-text)?|offscreen|hidden-visually)(?:$|[\s_-])/i;
// Class names that mark an old or list price; BEM modifiers ("price--old") split on the same separators.
const OLD_CLASS = /(?:^|[\s_-])(?:mrp|list-?price|old|old-?price|price-?old|was-?price|strike(?:through)?|crossed|line-?through|compare-?at(?:-?price)?|compare-?price|regular-?price|original-?price)(?:$|[\s_-])/i;
// Containers of other products' prices: carousels, recommendations, sponsored rows.
const OTHER_PRODUCTS = /carousel|slider|swiper|related|sponsor|similar|recommend|frequently|bought together|also (?:bought|viewed|like)|customers who|you may|recently viewed|people also|more (?:items|products) (?:from|like)/i;

const classOf = (e: Element) => e.getAttribute('class') ?? '';
const styleOf = (e: Element): CSSStyleDeclaration | undefined => {
  try { return e.ownerDocument.defaultView?.getComputedStyle(e); } catch { return undefined; }
};
const lineThrough = (e: Element) => {
  const s = styleOf(e);
  return /line-through/.test(`${s?.textDecorationLine ?? ''} ${s?.textDecoration ?? ''}`);
};

/** Shown on screen only to screen readers: clipped to nothing, or named so by its class. */
function srOnly(e: Element): boolean {
  if (SR_ONLY.test(classOf(e))) return true;
  const s = styleOf(e);
  return s?.position === 'absolute' && (/^rect\(0/.test(s.clip ?? '') || /inset\(50%\)/.test(s.clipPath ?? ''));
}

// Style, not checkVisibility: a `display: contents` wrapper has no box of its own but its text shows.
const styleHidden = (e: Element) => {
  const s = styleOf(e);
  return s?.display === 'none' || s?.visibility === 'hidden' || s?.visibility === 'collapse';
};

/** Descendants whose text is not part of what the element shows as its price. */
const leftOut = (e: Element) =>
  SKIP.has(e.tagName) || STRUCK.has(e.tagName) || e.hasAttribute('hidden') || e.getAttribute('aria-hidden') === 'true' || lineThrough(e) || styleHidden(e);

// Inline phrasing tags: one price is often split across these ("₹" "1,299" ".00"), so their text runs on.
const PHRASING = new Set(['SPAN', 'B', 'I', 'EM', 'STRONG', 'SUP', 'SUB', 'SMALL', 'U', 'MARK', 'DATA', 'ABBR', 'BDI', 'BDO', 'FONT', 'INS']);

/**
 * How strongly an element separates its text from its neighbours'. 3: a box of its own (a block, button, list item,
 * link, label, <br>...), so size pills "100 g" "₹66" "500 g" never read as "₹66500". 2: a phrasing element styled as
 * a box (inline-block, a flex or grid item), which one split price often uses. 1: inline phrasing.
 */
function edgeOf(e: Element): 1 | 2 | 3 {
  if (e.tagName === 'BR' || !PHRASING.has(e.tagName)) return 3;
  const d = styleOf(e)?.display ?? '';
  if (d && d !== 'inline' && d !== 'contents') return 2;
  const parent = e.parentElement;
  return parent && /flex|grid/.test(styleOf(parent)?.display ?? '') ? 2 : 1;
}

/**
 * `edge`: the strongest element boundary between this text and the text before it (0: none, see edgeOf).
 * `ws`: whitespace-only text sat between them.
 */
interface Piece { text: string; sr: boolean; edge: 0 | 1 | 2 | 3; ws: boolean }

function pieces(el: Element): Piece[] {
  const out: Piece[] = [];
  let size = 0;
  let edge: Piece['edge'] = 0;
  let ws = false;
  const walk = (n: Node, sr: boolean) => {
    if (size > 400) return;
    if (n.nodeType === 3) {
      const text = n.textContent ?? '';
      if (!text.trim()) { ws ||= text !== ''; return; }
      out.push({ text, sr, edge, ws });
      size += text.length;
      edge = 0;
      ws = false;
    } else if (n.nodeType === 1) {
      const e = n as Element;
      const b = edgeOf(e);
      edge = Math.max(edge, b) as Piece['edge'];
      if (leftOut(e)) return;
      const inSr = sr || srOnly(e);
      e.childNodes.forEach((c) => walk(c, inSr));
      edge = Math.max(edge, b) as Piece['edge'];
    }
  };
  el.childNodes.forEach((c) => walk(c, false));
  return out;
}

// Short fragments of one price ("₹" "1,299" ".00", "1,299." "50", "1,29," "999") join across boxes; longer text
// that only starts or ends that way ("Pay in ₹", ".5 kg pack") does not.
const SYM = '(?:[$€£¥₹₩₽₺¢]|Rs\\.?)';
const LONE_SYMBOL = new RegExp(`^${SYM}$`, 'i');
const WHOLE = new RegExp(`^${SYM}?\\s*[\\d.,']*\\d$`, 'i');
const WHOLE_DOT = new RegExp(`^${SYM}?\\s*[\\d.,']*\\d[.,]$`, 'i');
const glues = (prev: string, next: string) =>
  (LONE_SYMBOL.test(prev) && /^\d/.test(next)) || (WHOLE.test(prev) && /^[.,]\d{1,2}$/.test(next)) || (WHOLE_DOT.test(prev) && /^\d{1,3}$/.test(next));
// Text that ends in a digit or currency sign, next to text that starts with a digit or decimal point, must not run
// together or be read as digit grouping ("₹66 500" is 66500): " | " keeps them apart for readPrice.
const NUM_END = /[\d$€£¥₹₩₽₺¢]$/;
const NUM_START = /^[\d.,]/;

/**
 * Joins pieces as the page shows them: across a box or whitespace a space, or " | " where the numbers would run
 * together, unless both sides are fragments of one price (glues). A 2-digit piece in its own inline or flex-item
 * element right after the whole part is the cents ("$" "24" "99"), but never a box of its own ("₹66" "12" in two
 * list items) or a percentage ("₹66" "10" "% off").
 */
function join(ps: Piece[]): string {
  const marked = hasCurrencyMark(ps.map((p) => p.text).join(''));
  let out = '';
  ps.forEach((p, i) => {
    if (i === 0 || p.edge === 0) { out += (i && p.ws ? ' ' : '') + p.text; return; }
    const left = out.trimEnd();
    const right = p.text.trimStart();
    const apart = p.edge > 1 || p.ws || left !== out || right !== p.text;
    const cents = p.edge < 3 && marked && /^\d{2}$/.test(p.text.trim()) && /\d$/.test(left) && !/[.,]\d{1,2}$/.test(left)
      && !/^\s*%/.test(ps[i + 1]?.text ?? '');
    if (cents) out = `${left}.${right}`;
    else if (apart && glues(ps[i - 1]!.text.trim(), right.trimEnd())) out = left + right;
    else if (apart ? NUM_END.test(left) && NUM_START.test(right) : /\d$/.test(left) && /^\d/.test(right)) out = `${left} | ${right}`;
    else out = apart ? `${left} ${right}` : out + p.text;
  });
  return out;
}

/**
 * What the element shows as its price, cleaned to one line (max 80): struck-through, hidden and aria-hidden parts
 * left out, split "symbol / whole / cents" spans joined, and a screen-reader copy used once instead of doubled.
 */
export function priceText(el: Element): string {
  const ps = pieces(el);
  const sr = ps.filter((p) => p.sr);
  const shown = ps.filter((p) => !p.sr);
  if (sr.length && shown.length) {
    const copy = clean(join(sr), 80);
    const a = readPrice(copy);
    if (a?.mark && readPrice(join(shown))?.value === a.value) return copy;
  }
  const text = clean(join(ps), 80);
  const twice = /^(.+?)\s*\1$/.exec(text)?.[1]; // "$24.99$24.99": one copy (but "2020" stays)
  return twice && hasCurrencyMark(twice) ? twice : text;
}

/** A price whose only text is in 2+ child elements ("₹" "1,299" ".00"), none of which holds the whole price. */
function isSplitPrice(el: Element): boolean {
  if (el.childElementCount < 2 || el.childElementCount > 8 || (el.textContent ?? '').length > 160) return false;
  const kids = Array.from(el.children).filter((k) => !leftOut(k) && priceText(k) !== '');
  if (kids.length < 2) return false;
  const text = priceText(el);
  const r = readPrice(text);
  if (!r?.mark || r.old || text.length > 40) return false;
  return !kids.some((k) => {
    const rk = srOnly(k) ? null : readPrice(priceText(k));
    return rk?.mark && rk.value === r.value;
  });
}

/**
 * Text right before the element in its parent and up to two more ancestors (max 48 chars). Pieces are joined with a
 * space, so minified HTML ("<h1>Kettle</h1><span>M.R.P.:</span>") still reads as separate words.
 */
function textBefore(el: Element): string {
  let out = '';
  for (let e: Element | null = el, i = 0; e && i < 3 && e.tagName !== 'BODY' && out.trim().length < 48; e = e.parentElement, i++) {
    for (let s = e.previousSibling; s && out.length < 48; s = s.previousSibling) out = `${(s.textContent ?? '').slice(-48)} ${out}`;
  }
  return out.replace(/\s+/g, ' ').slice(-48);
}

/** An old or list price: struck through (by tag or CSS), classed as one, or labelled MRP / list price / was. */
export function isOldPrice(el: Element): boolean {
  for (let e: Element | null = el, i = 0; e && i < 4 && e.tagName !== 'BODY'; e = e.parentElement, i++) {
    if (STRUCK.has(e.tagName) || lineThrough(e) || (i < 2 && OLD_CLASS.test(classOf(e)))) return true;
  }
  return oldCueBefore(textBefore(el));
}

const REGION_SCORE: Record<string, number> = { main: 10, unknown: 0, dialog: -10, aside: -20, header: -40, nav: -40, footer: -40 };

/**
 * Where a line sits relative to the product title: climbing from it to the container shared with the title gives
 * `up` (that container above the title) and `d` (steps up from the line); a container on the way named like a
 * carousel or "similar items" means the line belongs to another product.
 */
function pagePlace(doc: Document): (el: Element) => { up: number; d: number } | 'other' | undefined {
  const title = Array.from(doc.querySelectorAll('h1')).find(isVisible);
  const titleUp = new Map<Element, number>();
  for (let e: Element | null = title ?? null, d = 0; e; e = e.parentElement, d++) titleUp.set(e, d);
  const other = new Map<Element, boolean>();
  const isOther = (e: Element): boolean => {
    let v = other.get(e);
    if (v === undefined) {
      const heading = Array.from(e.children).find((k) => /^H[2-4]$/.test(k.tagName) || k.getAttribute('role') === 'heading');
      v = OTHER_PRODUCTS.test(`${e.id} ${classOf(e)} ${e.getAttribute('aria-label') ?? ''} ${heading?.textContent?.slice(0, 120) ?? ''}`);
      other.set(e, v);
    }
    return v;
  };
  return (el) => {
    for (let e: Element | null = el, d = 0; e && e.tagName !== 'BODY'; e = e.parentElement, d++) {
      const up = titleUp.get(e);
      if (up !== undefined) return { up, d };
      if (isOther(e)) return 'other';
    }
    return undefined;
  };
}

/** Whether an element sits in another product's section (carousel, similar items, sponsored row). */
export function inOtherProducts(doc: Document): (el: Element) => boolean {
  const where = pagePlace(doc);
  return (el) => where(el) === 'other';
}

/** Scores where a line sits: near the product title and away from other products, nav and footers. */
function placeScorer(doc: Document) {
  const where = pagePlace(doc);
  return (el: Element): number => {
    const w = where(el);
    const s = REGION_SCORE[regionOf(el)] ?? 0;
    return w === 'other' ? s - 40 : w ? s + Math.max(0, 30 - 3 * (w.up + w.d)) : s;
  };
}

export interface Candidates {
  outline: PickOutline;
  elements: Map<string, Element>;
  /** Candidates that are the page's own structured data (role 'data'), not elements. */
  data: Map<string, DataOffer>;
  /** Built from a page read in a tab of the person's Chrome (their session was there): see buildCandidates. */
  session?: true;
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const ORDER_NO = /#\s?\d+/g;
// 10 to 12 digits with single spaces or dashes between, after an optional country code: a phone number, not a price.
const PHONE = /(?<!\d)(?:\+\d{1,3}[\s-]?)?(?:\d[\s-]?){9,11}\d(?!\d)/g;
const PINCODE = /(?<![\d.,])\b\d{6}\b(?![.,]\d)/g;

/**
 * Contact and order details in page text from the person's session, which blanking by region names can miss on a
 * script-built page: emails, phone numbers, order numbers and 6-digit pincodes (an amount like "₹129999" stays).
 */
export function redactPersonal(text: string): string {
  return text.replace(EMAIL, '[email]').replace(ORDER_NO, '#[number]').replace(PHONE, '[phone]')
    .replace(PINCODE, (m: string, at: number, all: string) =>
      (hasCurrencyMark(all.slice(Math.max(0, at - 5), at + 1)) || /^\s?(?:[€£₹]|rs\b|inr\b)/i.test(all.slice(at + m.length)) ? m : '[pincode]'));
}

interface Found { cand: Omit<PickCandidate, 'cid'>; score: number; order: number; el?: Element; offer?: DataOffer }

const DATA_LABEL: Record<DataOffer['source'], string> = { jsonld: 'product data', microdata: 'price tag', meta: 'price meta tag' };

const NOT_SHOWN = 'not shown on the page';

/**
 * A structured-data offer as a candidate line: role 'data', its value as page-style text, its product as near. A range
 * across options is role 'price-range' and says so, since its value is only the cheapest option.
 */
function dataCandidate(o: DataOffer): Omit<PickCandidate, 'cid'> {
  const stock = stockFromAvailability(o.availability);
  const range = o.high === undefined ? '' : `, lowest of ${formatMoney(o.value, o.currency)}–${formatMoney(o.high, o.currency)} across options`;
  const near = `${DATA_LABEL[o.source]}${range}${stock === null ? '' : stock ? ', in stock' : ', out of stock'}${o.name ? `: ${o.name}` : ''}`;
  return { role: o.high === undefined ? 'data' : 'price-range', name: formatMoney(o.value, o.currency), region: 'data', near: clean(near, 60) };
}

const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.005;
const SIDE_REGIONS = new Set(['header', 'nav', 'footer', 'aside']);

/**
 * Current prices the page shows for its own product: currency-marked lines that are not old prices, notes, or in
 * another product's section, nav or footer. Structured data that matches none of them is stale or for another item.
 */
function shownPrices(doc: Document, c: Pick<Candidates, 'outline' | 'elements'>): number[] {
  const other = inOtherProducts(doc);
  const out: number[] = [];
  for (const cand of c.outline.candidates) {
    const el = c.elements.get(cand.cid);
    if (!el || cand.role === 'old-price' || SIDE_REGIONS.has(cand.region) || other(el)) continue;
    const r = readPrice(cand.name);
    if (r?.mark && !r.old && priceProblem(cand.name) === null) out.push(r.value);
  }
  return out;
}

/** Why a structured-data offer can't be the price rule's reading, or null. */
function dataProblem(o: DataOffer, shown: number[]): string | null {
  const text = formatMoney(o.value, o.currency);
  if (o.high !== undefined) return `"${text}" is the lowest price across options (up to ${formatMoney(o.high, o.currency)}), not this item's price`;
  if (shown.length && !shown.some((v) => sameAmount(v, o.value))) return `"${text}" from the page data is not the price the page shows`;
  return null;
}

/**
 * Lines with a number, a currency sign or stock words, plus the page's structured-data prices. Ranked before the
 * cap of 80 (busy pages have hundreds of numbers): currency-marked text near the product title first, nav,
 * footers, carousels and other products' sections last; then listed data first and lines in page order.
 * `session`: the page was read in a tab of the person's Chrome. Only currency-marked and stock lines are kept there
 * (a line that only has digits is as likely their order count, points or pincode), and contact details are redacted
 * from every line, its nearby text and the page title.
 */
export function buildCandidates(doc: Document, url: string, opts: { session?: boolean } = {}): Candidates {
  const session = !!opts.session;
  const tidy = (t: string) => (session ? redactPersonal(t) : t);
  const found: Found[] = [];
  const place = placeScorer(doc);
  for (const o of structuredOffers(doc)) {
    // A visible microdata price whose text says the same value is already a line of its own.
    if (o.el && isVisible(o.el) && parsePrice(priceText(o.el)) === o.value) continue;
    // Microdata also marks up other products' cards, so it ranks by where it sits like any line.
    const cand = dataCandidate(o);
    found.push({ cand: { ...cand, near: tidy(cand.near) }, score: o.el ? 40 + place(o.el) : 100, order: found.length, offer: o });
  }
  let unit: Element | undefined;
  for (const el of Array.from(doc.body?.querySelectorAll('*') ?? [])) {
    if (unit?.contains(el) || SKIP.has(el.tagName)) continue;
    const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
    const split = !own && isSplitPrice(el);
    if (!own && !split) continue;
    if (el.closest('[aria-hidden="true"],[hidden]') || !isVisible(el)) continue;
    const text = priceText(el);
    const stock = STOCK_WORDS.test(text);
    if (!(session ? hasCurrencyMark(text) && /\d/.test(text) : /\d/.test(text) || hasCurrencyMark(text)) && !stock) continue;
    if (split) unit = el; // its symbol / whole / cents spans are not lines of their own
    const r = readPrice(text);
    const old = r !== null && isOldPrice(el);
    const score = (r?.mark ? 40 : r ? 10 : 0) + (stock ? 25 : 0) + (old ? -20 : 0) + (isPriceNote(text) ? -15 : 0) + place(el);
    found.push({ cand: { role: old ? 'old-price' : roleOf(el), name: tidy(text), region: regionOf(el), near: tidy(nearText(el)) }, score, order: found.length, el });
  }
  const kept = [...found].sort((a, b) => b.score - a.score || a.order - b.order).slice(0, MAX_CANDIDATES).sort((a, b) => a.order - b.order);
  const elements = new Map<string, Element>();
  const data = new Map<string, DataOffer>();
  const candidates = kept.map((f, i): PickCandidate => {
    const cid = `c${i + 1}`;
    if (f.el) elements.set(cid, f.el);
    if (f.offer) data.set(cid, f.offer);
    return { cid, ...f.cand };
  });
  // Page data that disagrees with every price the page shows is labelled so, for the model and the person.
  const shown = shownPrices(doc, { outline: { url, title: '', candidates }, elements });
  for (const cand of candidates) {
    const o = data.get(cand.cid);
    if (o && o.high === undefined && shown.length && !shown.some((v) => sameAmount(v, o.value))) cand.near = clean(`${NOT_SHOWN}; ${cand.near}`, 60);
  }
  return { outline: { url, title: tidy(clean(doc.title, 120)), candidates }, elements, data, ...(session && { session: true as const }) };
}

export const PRICE_ITEMS: PickItem[] = [
  {
    key: 'price',
    description: 'the current selling price of this product as the page shows it (a role data line is the price the page declares in its data: pick it only if it matches the shown price); not old, list or MRP prices, price ranges, monthly amounts, delivery limits or other items',
    parse: 'price',
  },
  { key: 'stock', description: 'the text saying whether the product is in stock or can be bought now', parse: 'match' },
];

/**
 * The pick prompt. Its `userText` is every part built from the page: the page line, the old price and its nearby
 * text, the candidate lines and earlier failures (which can quote page text). Only fixed instructions are left out,
 * so the consent preview and the ledger show exactly what of the page leaves the device.
 */
export function pricePickPrompt(c: Candidates, previous?: { text: string; near: string }, failures?: string[]): BuiltPrompt {
  // On a page read with the person's session, the saved sample and failures (which quote page text) are redacted too.
  if (c.session) {
    if (previous) previous = { text: redactPersonal(previous.text), near: redactPersonal(previous.near) };
    if (failures) failures = failures.map(redactPersonal);
  }
  const items = previous
    ? PRICE_ITEMS.map((i) => (i.key === 'price' ? { ...i, previous: { name: previous.text, role: 'generic', near: previous.near } } : i))
    : PRICE_ITEMS;
  const built = buildPickPrompt({ outline: c.outline, items, ...(failures?.length && { failures }) });
  const lines = built.text.split('\n');
  const prevAt = lines.findIndex((l) => l.startsWith('Previously it looked like:'));
  const candAt = lines.findIndex((l) => l.startsWith('Candidates ('));
  const prev = prevAt >= 0 && candAt > prevAt ? lines.slice(prevAt, candAt) : [];
  const failed = lines.filter((l) => l.startsWith('Earlier picks failed:'));
  const [pageLine = '', ...candidateLines] = built.userText.split('\n');
  return { ...built, userText: [pageLine, ...prev, ...candidateLines, ...failed].join('\n') };
}

/** Which structured-data offer a rule reads: found again by source, product key and position. Data, not code. */
export interface DataRule { source: DataOffer['source']; key: string; n: number }

/**
 * Saved after setup and after a heal. Exactly one of `priceLocator` (an element; keys on page structure only, see
 * `structural`) or `priceData` (the page's structured data) says where the price is.
 */
export interface PriceBinding {
  url: string;
  priceLocator?: Locator;
  priceData?: DataRule;
  stockLocator?: Locator;
  sampleText: string;
  sampleNear: string;
  createdBy: 'L1' | 'L2';
  at: number;
  healedAt?: number;
  /** 'render': the price shows only after the page's own scripts ran, so every run reads it in a tab (site-bridge). */
  read?: 'render';
  /** The page's title at setup, so cards can name the product (watch-info.ts). */
  pageTitle?: string;
}

/**
 * Script-built shops name classes with build hashes that change on every deploy ("CxhGGd", "VU-ZEz", "_x9"): on
 * those pages only lowercase words (with - or _ between) count as names.
 */
const isWordClass = (c: string) => /^[a-z]+(?:[-_][a-z]+)*$/.test(c) && c.replace(/[-_]/g, '').length >= 3;

function segment(e: Element, named: (c: string) => boolean): string {
  const classes = Array.from(e.classList).filter(named).slice(0, 2).map((c) => `.${c}`).join('');
  let n = 1;
  for (let s = e.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === e.tagName) n++;
  return `${e.tagName.toLowerCase()}${classes}:nth-of-type(${n})`;
}

const shown = (doc: Document, css: string): Element[] => {
  try { return Array.from(doc.querySelectorAll(css)).filter(isVisible); } catch { return []; }
};

/** A path of up to 6 tag/class/nth-of-type segments, with `nth` when even that is not unique. */
function structuralPath(el: Element, named: (c: string) => boolean = isSemanticClass): Locator | undefined {
  const doc = el.ownerDocument;
  let css = segment(el, named);
  let up = el.parentElement;
  for (let i = 0; i < 5 && up && up.tagName !== 'HTML' && shown(doc, css).length !== 1; i++, up = up.parentElement) {
    css = `${segment(up, named)} > ${css}`;
  }
  const hits = shown(doc, css);
  const at = hits.indexOf(el);
  if (at < 0) return undefined;
  return hits.length === 1 ? { css } : { css, nth: at };
}

/**
 * makeLocator also stores the accessible name, and queryLocator falls back to role + name. A price's text is
 * its value, so that fallback would match by the old price; the saved rule keeps only css (and nth).
 * For a cell, list item or heading, makeLocator answers with role + name only (css `*`); those get a structural
 * path instead. The frame index is dropped because the rendered page is itself the document we query.
 */
function structural(el: Element, session = false): Locator | undefined {
  // makeLocator keeps any letters-only class (build hashes too): a page read in a tab gets the stricter path.
  if (session) return structuralPath(el, isWordClass);
  const loc = makeLocator(el);
  if (loc.css === '*') return structuralPath(el);
  return { css: loc.css, ...(loc.nth !== undefined && { nth: loc.nth }) };
}

export interface ReadValues { price: number; priceText: string; inStock?: boolean }

const findOffer = (offers: DataOffer[], r: DataRule) => offers.filter((o) => o.source === r.source && o.key === r.key)[r.n];

/** Stock from structured data: only when every offer read says the same. */
function dataStock(offers: DataOffer[]): boolean | null {
  const said = new Set(offers.map((o) => stockFromAvailability(o.availability)).filter((v) => v !== null));
  return said.size === 1 ? [...said][0]! : null;
}

/** Offers for the page's own product: not in another product's section, and only when one product is declared. */
function mainOffers(doc: Document, offers: DataOffer[]): DataOffer[] {
  const other = inOtherProducts(doc);
  const main = offers.filter((o) => !o.el || !other(o.el));
  return new Set(main.filter((o) => o.source !== 'meta').map((o) => o.key)).size > 1 ? [] : main;
}

const words = (s: string) => new Set(s.toLowerCase().match(/\p{L}{3,}/gu) ?? []);

/** The text around the price still shares a word with what it was at setup (when that had a couple of words). */
function nearStill(saved: string | undefined, now: string): boolean {
  const was = words(saved ?? '');
  if (was.size < 2) return true;
  const is = words(now);
  return [...was].some((w) => is.has(w));
}

/**
 * L0: apply the saved rule. Exactly one element (or the saved structured-data offer), its text must parse as a
 * price that is not an old or list price, and (with `sampleText`) it must still look like the price that was set
 * up, so a rule that drifted onto another number fails into a heal. Stock comes from the stock rule, else from
 * the page's structured data.
 */
export function readWithBinding(
  doc: Document,
  b: Pick<PriceBinding, 'priceLocator' | 'priceData' | 'stockLocator'> & { sampleText?: string; sampleNear?: string },
): { ok: true; value: ReadValues } | { ok: false; reason: string } {
  const offers = structuredOffers(doc);
  let text: string;
  let offer: DataOffer | undefined;
  if (b.priceData) {
    offer = findOffer(offers, b.priceData);
    if (!offer) return { ok: false, reason: 'price rule found no matching price in the page data' };
    text = formatMoney(offer.value, offer.currency);
    const problem = dataProblem(offer, shownPrices(doc, buildCandidates(doc, '')));
    if (problem) return { ok: false, reason: `price rule text: ${problem}` };
  } else if (b.priceLocator) {
    const hits = queryLocator(doc, b.priceLocator);
    if (hits.length !== 1) return { ok: false, reason: `price rule found ${hits.length} elements` };
    const hit = hits[0]!;
    text = priceText(hit);
    if (isOldPrice(hit)) return { ok: false, reason: `price rule text: "${text}" is an old or list price` };
    // A layout change can move a structural rule onto another item's price: heal instead of reading it.
    if (inOtherProducts(doc)(hit)) return { ok: false, reason: `price rule text: "${text}" is in another product's section` };
    if (!nearStill(b.sampleNear, nearText(hit))) return { ok: false, reason: `price rule text: "${text}" is no longer near "${clean(b.sampleNear, 60)}"` };
  } else {
    return { ok: false, reason: 'no price rule' };
  }
  const problem = priceProblem(text, b.sampleText);
  const price = parsePrice(text);
  if (problem || price === null) return { ok: false, reason: `price rule text: ${problem ?? `"${text}" is not a price`}` };
  const stockHits = b.stockLocator ? queryLocator(doc, b.stockLocator) : [];
  const inStock = stockHits.length === 1 ? parseStock(clean(stockHits[0]!.textContent, 80)) : dataStock(offer ? [offer] : mainOffers(doc, offers));
  return { ok: true, value: { price, priceText: text, ...(inStock !== null && { inStock }) } };
}

/** The pick named no line as the price: on a page its scripts fill in, the price may not be in what was read. */
export const NO_PRICE_PICKED = 'the model found no price on the page';

/** `stage` says whether the model call itself failed ('model') or its pick failed the live test ('test'). */
export type PickResult =
  | { ok: true; binding: PriceBinding; values: ReadValues; picks: Record<string, string> }
  | { ok: false; stage: 'model' | 'test'; reason: string; picks?: Record<string, string> };

export interface PickOpts {
  /** The saved price text when healing: the new pick must keep its currency. */
  previousSample?: string;
}

/** One pick at `client`'s level, then code builds the rule (element locator or data rule) and live-tests it on the same page. */
export async function pickAndTest(client: AIClient, doc: Document, c: Candidates, prompt: BuiltPrompt, now: number, opts: PickOpts = {}): Promise<PickResult> {
  const r = await client.generate(prompt, PickSchema);
  if (!r.ok) return { ok: false, stage: 'model', reason: r.error.message };
  const picked = readPicks(r.value.json, c.outline, ['price', 'stock']);
  if (!picked.ok) return { ok: false, stage: 'model', reason: picked.error.message };
  const picks = picked.value;
  const fail = (reason: string): PickResult => ({ ok: false, stage: 'test', reason, picks });
  const cand = c.outline.candidates.find((x) => x.cid === picks.price);
  const el = c.elements.get(picks.price ?? 'none');
  const offer = c.data.get(picks.price ?? 'none');
  let rule: Pick<PriceBinding, 'priceLocator' | 'priceData'>;
  let sampleText: string;
  let sampleNear: string;
  if (offer) {
    const problem = dataProblem(offer, shownPrices(doc, c));
    if (problem) return fail(`the picked text ${problem}`);
    rule = { priceData: { source: offer.source, key: offer.key, n: offer.n } };
    sampleText = formatMoney(offer.value, offer.currency);
    sampleNear = cand?.near ?? '';
  } else if (el) {
    const priceLocator = structural(el, c.session);
    if (!priceLocator) return fail('no stable rule for the picked price');
    const hits = queryLocator(doc, priceLocator);
    if (hits.length !== 1 || hits[0] !== el) return fail(`the rule for ${picks.price} found ${hits.length} elements`);
    rule = { priceLocator };
    sampleText = priceText(el);
    sampleNear = nearText(el);
    if (isOldPrice(el)) return fail(`the picked text "${sampleText}" is an old or list price`);
  } else {
    return fail(NO_PRICE_PICKED);
  }
  if (cand?.name !== sampleText) return fail('the found text does not match the picked text');
  const problem = priceProblem(sampleText, opts.previousSample);
  if (problem) return fail(`the picked text ${problem}`);

  // Stock is optional: a pick that fails its live test is dropped, not fatal.
  const stockEl = c.elements.get(picks.stock ?? 'none');
  const stockLoc = stockEl && stockEl !== el ? structural(stockEl, c.session) : undefined;
  const stockOk = stockLoc && queryLocator(doc, stockLoc).length === 1 && parseStock(clean(stockEl!.textContent, 80)) !== null;
  const binding: PriceBinding = {
    url: c.outline.url, ...rule, ...(stockOk && { stockLocator: stockLoc }), sampleText, sampleNear, createdBy: client.level, at: now,
    ...(c.outline.title && { pageTitle: c.outline.title }),
  };
  const read = readWithBinding(doc, binding);
  if (!read.ok) return fail(read.reason);
  return { ok: true, binding, values: read.value, picks };
}
