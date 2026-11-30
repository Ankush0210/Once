// A page read in a tab of the person's Chrome carries their session: their name in a "Hello, …" header, the delivery
// address and pincode beside the price, their cart and account menu. Before candidate lines are built from such a
// page, the text of those regions is blanked in place, so none of it can reach a pick prompt. Elements stay where
// they are, so saved rules (tag and nth-of-type paths) still find the price. Names miss on script-built shops (hashed
// class names, div headers), so candidates.ts also keeps only priced lines there and redacts contact details.
import { hasCurrencyMark, readPrice } from './price';

// Names of regions about the person, matched as words in id, class, aria-label and test ids (camelCase split). Bare
// "user" and "pin" are left out: utility classes such as user-select-none use them. "add to cart" is the buy button.
const PRIVATE_NAME = /\b(?:my ?)?(?:account|address|location|pin ?code|zip ?code|zip|post ?code|postal|log ?in|sign ?in|log ?out|profile|user ?(?:name|menu|info|account|profile|nav|details)|greeting|deliver ?to|(?<!add to )cart|mini ?cart|basket|wishlist)s?\b/;
// Text that greets the person or names where they get deliveries.
const PRIVATE_TEXT = /^\s*(?:hello|hi|hey|welcome)\b[\s,!]+\S|\bdeliver(?:ing|y)? to\b|\bsigned in as\b|\byour (?:location|address|pincode|account)\b/i;
const SHORT = 120;
/** A block this long with a price in it, on a page with no title to anchor on, is content, not a site part. */
const LARGE = 200;
// A banner header is one not inside the page's content (a header inside an article heads that article).
const SITE_PARTS = 'nav, address, [role=navigation], [role=banner], [role=search]';
const CONTENT = 'main, article, section, aside, [role=main]';
const TEXT_ATTRS = ['alt', 'title', 'aria-label', 'placeholder', 'value'];

const words = (e: Element) =>
  [e.id, e.getAttribute('class'), e.getAttribute('aria-label'), e.getAttribute('data-testid')]
    .join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ');

const priced = (text: string) => hasCurrencyMark(text) && /\d/.test(text);

/** The element's own text (not its children's) reads as a price, such as `<span class="price …">₹1,299</span>`. */
function ownPrice(e: Element): boolean {
  const own = Array.from(e.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').trim();
  return own.length > 0 && own.length < 40 && !!readPrice(own)?.mark;
}

function blank(el: Element): void {
  const walk = (n: Node): void => { if (n.nodeType === 3) n.nodeValue = ''; else n.childNodes.forEach(walk); };
  walk(el);
  for (const e of [el, ...Array.from(el.querySelectorAll('*'))]) for (const a of TEXT_ATTRS) e.removeAttribute(a);
}

/** Blanks the text of the person's own regions in `doc`: site header, nav, forms, account, address, location, cart. */
export function blankPrivateRegions(doc: Document): void {
  const siteHeader = (e: Element) => e.tagName === 'HEADER' && !e.parentElement?.closest(CONTENT);
  // A form around the product title or main content (some frameworks wrap the whole page in one) is content.
  const siteForm = (e: Element) => e.tagName === 'FORM' && !e.querySelector('h1, main, [role=main]');
  const isSitePart = (e: Element) => e.matches(SITE_PARTS) || siteHeader(e) || siteForm(e);
  const inSitePart = (e: Element) => { for (let a: Element | null = e; a; a = a.parentElement) if (isSitePart(a)) return true; return false; };
  // The product title: the first h1 outside the site parts (some put the shop's name in an h1 in the header).
  const title = Array.from(doc.querySelectorAll('h1')).find((h) => !inSitePart(h));
  // A page wrapper named like "account-page" holds the product title: never blank the product itself.
  const holdsTitle = (e: Element) => !!title && e.contains(title);
  const bodyLen = (doc.body?.textContent ?? '').length;
  // A matched region that is really the page: most of it, or (with no title) a large block with the price, or the
  // price element itself. It is left as it is, and the regions inside it are still looked at one by one.
  const isPage = (e: Element, named: boolean) => {
    const text = e.textContent ?? '';
    if (!priced(text)) return false;
    return text.length >= bodyLen / 2 || (!title && text.length > LARGE) || (named && ownPrice(e));
  };
  const out = new Set<Element>();
  for (const e of Array.from(doc.body?.querySelectorAll('*') ?? [])) {
    if (holdsTitle(e)) continue;
    const part = isSitePart(e);
    const named = !part && PRIVATE_NAME.test(words(e));
    if (part || named) {
      if (!isPage(e, named)) out.add(e);
      continue;
    }
    const own = Array.from(e.childNodes).some((n) => n.nodeType === 3 && PRIVATE_TEXT.test(n.textContent ?? ''));
    if (!own) continue;
    // The greeting and the name or pincode beside it: the largest short block around the cue that holds no price.
    let top = e;
    for (let up = e.parentElement; up && up !== doc.body && !holdsTitle(up); up = up.parentElement) {
      const text = up.textContent ?? '';
      if (text.length > SHORT || hasCurrencyMark(text)) break;
      top = up;
    }
    out.add(top);
  }
  out.forEach(blank);
}

/**
 * For a page copy kept on disk (dev snapshots): meta tags out except the product, price and og ones Once reads (no
 * csrf or session tokens), and data-* attributes out except data-testid (a page keeps an email or pincode there).
 */
export function dropPageSecrets(root: Element): void {
  root.querySelectorAll('meta').forEach((m) => {
    const prop = (m.getAttribute('property') ?? '').toLowerCase();
    if (!m.hasAttribute('itemprop') && !m.hasAttribute('charset') && !/^(?:og|product):/.test(prop)) m.remove();
  });
  for (const e of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const a of Array.from(e.attributes)) if (a.name.startsWith('data-') && a.name !== 'data-testid') e.removeAttribute(a.name);
  }
}
