// Turning fetched HTML into a Document that the locator helpers can use.
// In Chrome, elements of a DOMParser document have no layout box, so isVisible() (checkVisibility) is false for all
// of them. The browser loader renders the page in an off-screen iframe instead. `sandbox` without allow-scripts
// means no script or event handler from the page ever runs; allow-same-origin lets us read its DOM.

import { parsePrice } from './price';

export interface LoadedDoc {
  doc: Document;
  dispose(): void;
}
/** `baseUrl` is the page's own address, so its relative stylesheets load and CSS-hidden text stays hidden. */
export type DocLoader = (html: string, baseUrl?: string) => Promise<LoadedDoc>;

/** Tests (happy-dom) and non-layout use: a plain parsed document. */
export const parseDoc: DocLoader = async (html) => ({ doc: new DOMParser().parseFromString(html, 'text/html'), dispose: () => {} });

// Pages with many images or slow stylesheets: read what rendered by then instead of failing the run.
const LOAD_TIMEOUT_MS = 9000;
// Only stylesheets load (they decide what is hidden or struck through). Images, fonts, frames, media and requests
// stay blocked, so rendering a page sends nothing beyond its CSS requests. Scripts are off twice (sandbox and here).
const CSP = "default-src 'none'; style-src * 'unsafe-inline'; img-src data:";
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** `html` with a CSP and (for an http(s) `baseUrl`) a <base href> as the first tags of its head. */
export function withBase(html: string, baseUrl?: string): string {
  let base = '';
  if (baseUrl) {
    try {
      const u = new URL(baseUrl);
      if (u.protocol === 'http:' || u.protocol === 'https:') base = `<base href="${attr(u.href)}">`;
    } catch { /* not a URL: relative links stay unresolved */ }
  }
  const tags = `<meta http-equiv="Content-Security-Policy" content="${CSP}">${base}`;
  const open = /<head\b[^>]*>/i.exec(html) ?? /<html\b[^>]*>/i.exec(html);
  if (!open) return tags + html;
  const at = open.index + open[0].length;
  return html.slice(0, at) + tags + html.slice(at);
}

export const renderDoc: DocLoader = (html, baseUrl) => new Promise((resolve, reject) => {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = 'Page reader (hidden)';
  frame.style.cssText = 'position:fixed;left:-12000px;top:0;width:1200px;height:900px;border:0;pointer-events:none';
  const dispose = () => frame.remove();
  const timer = setTimeout(() => {
    // Still waiting on some stylesheet: the parsed page is there, so use it as rendered so far.
    const doc = frame.contentDocument;
    if (doc?.body && doc.URL === 'about:srcdoc') { resolve({ doc, dispose }); return; }
    dispose();
    reject(new Error('the page took too long to render'));
  }, LOAD_TIMEOUT_MS);
  frame.addEventListener('load', () => {
    clearTimeout(timer);
    const doc = frame.contentDocument;
    if (!doc) { dispose(); reject(new Error('could not read the rendered page')); return; }
    resolve({ doc, dispose });
  }, { once: true });
  frame.srcdoc = withBase(html, baseUrl);
  document.body.append(frame);
});

/** One price the page declares about itself (schema.org JSON-LD, microdata or product meta tags). */
export interface DataOffer {
  source: 'jsonld' | 'microdata' | 'meta';
  /** The product's sku, productID, mpn or name (the meta property for meta tags): finds it again on later runs. */
  key: string;
  /** Which offer among those with the same source and key. */
  n: number;
  value: number;
  currency?: string;
  availability?: string;
  name?: string;
  /** The offer is a range across options (lowPrice … highPrice): `value` is the cheapest option, not this item's price. */
  high?: number;
  /** The microdata element, for ranking by where it sits. */
  el?: Element;
}

const MAX_LD_CHARS = 500_000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, 80) || undefined : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const typed = (v: Record<string, unknown>, re: RegExp) => list(v['@type']).some((t) => typeof t === 'string' && re.test(t));
const PRODUCT = /(?:^|[:/])(?:Product|IndividualProduct|ProductModel)$/;

function amount(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? (/^\s*\d+(?:\.\d+)?\s*$/.test(v) ? Number(v) : parsePrice(v)) : null;
  return n !== null && n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Products at the top level, in arrays, @graph or mainEntity. Not their isRelatedTo/isSimilarTo neighbours. */
function ldProducts(v: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > 6 || out.length >= 50) return;
  if (Array.isArray(v)) { v.forEach((x) => ldProducts(x, out, depth + 1)); return; }
  if (!isObj(v)) return;
  if (typed(v, PRODUCT)) { out.push(v); return; }
  ldProducts(v['@graph'], out, depth + 1);
  ldProducts(v.mainEntity, out, depth + 1);
}

// Price specifications for a struck-through, list or suggested price, not what the item sells for.
const OLD_SPEC = /StrikethroughPrice|ListPrice|MSRP|SRP|InvoicePrice/i;

function jsonLdOffers(doc: Document): Omit<DataOffer, 'n'>[] {
  const products: Record<string, unknown>[] = [];
  for (const s of Array.from(doc.querySelectorAll('script[type="application/ld+json" i]'))) {
    const text = s.textContent ?? '';
    if (text.length > MAX_LD_CHARS) continue;
    try { ldProducts(JSON.parse(text), products); } catch { /* malformed block: skip it */ }
  }
  const out: Omit<DataOffer, 'n'>[] = [];
  for (const p of products) {
    const name = str(p.name);
    const key = str(p.sku) ?? str(p.productID) ?? str(p.mpn) ?? name ?? '';
    for (const o of list(p.offers).filter(isObj).slice(0, 20)) {
      const spec = list(o.priceSpecification).filter(isObj).find((x) => !OLD_SPEC.test(String(x.priceType ?? '')));
      const price = amount(o.price);
      const low = amount(o.lowPrice);
      const value = price ?? low ?? amount(spec?.price);
      if (value === undefined) continue;
      const high = price === undefined && low !== undefined ? amount(o.highPrice) : undefined;
      const currency = str(o.priceCurrency) ?? str(spec?.priceCurrency);
      const availability = str(o.availability);
      out.push({
        source: 'jsonld', key, value, ...(currency && { currency }), ...(availability && { availability }), ...(name && { name }),
        ...(high !== undefined && high !== value && { high }),
      });
    }
  }
  return out;
}

const propOf = (scope: Element | null | undefined, prop: string): string | undefined => {
  const e = scope?.querySelector(`[itemprop~="${prop}"]`);
  return e ? str(e.getAttribute('content') ?? e.getAttribute('href') ?? e.textContent) : undefined;
};

/** itemprop="price" with a content attribute (often a hidden meta tag, or text formatted unlike the value). */
function microdataOffers(doc: Document): Omit<DataOffer, 'n'>[] {
  const out: Omit<DataOffer, 'n'>[] = [];
  for (const el of Array.from(doc.querySelectorAll('[itemprop~="price"][content]')).slice(0, 50)) {
    const value = amount(el.getAttribute('content'));
    if (value === undefined) continue;
    const scope = el.parentElement?.closest('[itemscope]');
    const product = scope?.matches('[itemtype*="Product"]') ? scope : scope?.parentElement?.closest('[itemtype*="Product"]') ?? scope;
    const name = propOf(product, 'name');
    const key = propOf(product, 'sku') ?? propOf(product, 'productID') ?? name ?? '';
    const currency = propOf(scope, 'priceCurrency');
    const availability = propOf(scope, 'availability');
    out.push({ source: 'microdata', key, value, el, ...(currency && { currency }), ...(availability && { availability }), ...(name && { name }) });
  }
  return out;
}

const metaContent = (doc: Document, props: string[]) => {
  for (const p of props) {
    const v = str(doc.querySelector(`meta[property="${p}"]`)?.getAttribute('content'));
    if (v) return v;
  }
  return undefined;
};

function metaOffers(doc: Document): Omit<DataOffer, 'n'>[] {
  const out: Omit<DataOffer, 'n'>[] = [];
  for (const prefix of ['product', 'og']) {
    const value = amount(metaContent(doc, [`${prefix}:price:amount`]));
    if (value === undefined) continue;
    const currency = metaContent(doc, [`${prefix}:price:currency`]);
    const availability = metaContent(doc, [`${prefix}:availability`]);
    const name = metaContent(doc, ['og:title']);
    out.push({ source: 'meta', key: `${prefix}:price:amount`, value, ...(currency && { currency }), ...(availability && { availability }), ...(name && { name }) });
  }
  return out;
}

/** Every price the page declares in structured data, in a stable order with `n` counted per source and key. */
export function structuredOffers(doc: Document): DataOffer[] {
  const seen = new Map<string, number>();
  return [...jsonLdOffers(doc), ...microdataOffers(doc), ...metaOffers(doc)].map((o) => {
    const id = `${o.source}|${o.key}`;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return { ...o, n };
  });
}

const BLOCK = new Set(['P', 'DIV', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'DT', 'DD', 'SECTION', 'HEADER', 'FOOTER',
  'MAIN', 'UL', 'OL', 'TABLE', 'BR', 'ARTICLE', 'ASIDE', 'NAV', 'TITLE']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD']);

/** The page's readable text, one block per line (what the results watcher compares). */
export function pageText(doc: Document): string {
  const out: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) { out.push(n.textContent ?? ''); return; }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    if (SKIP.has(el.tagName) || el.hasAttribute('hidden')) return;
    const block = BLOCK.has(el.tagName);
    if (block) out.push('\n');
    else out.push(' ');
    el.childNodes.forEach(walk);
    if (block) out.push('\n');
  };
  if (doc.body) walk(doc.body);
  return out.join('').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

/** Lines in `next` but not `prev`, and the other way round. */
export function lineDiff(prev: string, next: string): { added: string[]; removed: string[] } {
  const a = new Set(prev.split('\n'));
  const b = new Set(next.split('\n'));
  return { added: [...b].filter((l) => !a.has(l)), removed: [...a].filter((l) => !b.has(l)) };
}
