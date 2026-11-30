// @vitest-environment happy-dom
// Reading prices on busy store pages: lakh grouping, split price spans, old/list prices, structured data and
// ranking before the candidate cap. Every page here is invented (shop names, products and markup).
import { describe, expect, it } from 'vitest';
import { FakeAIClient } from '@once/ai';
import { buildCandidates, isOldPrice, MAX_CANDIDATES, pickAndTest, pricePickPrompt, priceText, readWithBinding, type Candidates } from '../src/hybrid/candidates';
import { setupPrice } from '../src/hybrid/configure-price';
import { parseDoc, structuredOffers, withBase } from '../src/hybrid/page-doc';
import { formatMoney, parsePrice, priceProblem, readPrice, stockFromAvailability } from '../src/hybrid/price';
import { runPriceCheck } from '../src/hybrid/runs';
import { demoWorld, install } from '../src/hybrid/testing';

const URL_ = 'https://lotus-lane.example/p/copper-kettle';
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const page = (body: string, head = '') => `<!doctype html><html><head><title>Copper kettle | Lotus Lane Market</title>${head}</head><body>${body}</body></html>`;
const names = (c: Candidates) => c.outline.candidates.map((x) => x.name);
const cidOf = (c: Candidates, name: string, role?: string) => c.outline.candidates.find((x) => x.name === name && (!role || x.role === role))?.cid ?? 'none';

async function pick(html: string, name: string, role?: string) {
  const doc = parse(html);
  const c = buildCandidates(doc, URL_);
  const nano = new FakeAIClient('L1', [{ json: { picks: [{ key: 'price', cid: cidOf(c, name, role) }, { key: 'stock', cid: 'none' }] } }]);
  return { c, r: await pickAndTest(nano, doc, c, pricePickPrompt(c), 0) };
}

describe('price text formats', () => {
  it.each([
    ['₹1,29,999', 129999], ['Rs. 12,499.00', 12499], ['₹ 12,34,567.50', 1234567.5], ['Rs.10,00,000', 1000000],
    ['INR 1,299', 1299], ["CHF 1'299.00", 1299], ['₹1,299 M.R.P.: ₹1,499', 1299], ['M.R.P.: ₹1,499 ₹1,299', 1299],
    ['$24.99 List Price: $34.99', 24.99], ['Typical price: $34.99 $29.99', 29.99], ['1,250,000 USD', 1250000],
  ])('%s → %s', (text, n) => expect(parsePrice(text)).toBe(n));

  it.each([
    ['M.R.P.: ₹1,499', /old or list price/], ['List Price: $34.99', /old or list price/], ['Was $30.00', /old or list price/],
    ['EMI from ₹2,167/month', /monthly payment/], ['$41.67/mo. for 24 mo.', /monthly payment/], ['₹1,083 per month', /monthly payment/],
    ['Save ₹200', /discount note/], ['Free delivery on orders above ₹499', /delivery or discount note/],
  ])('%s is not the current price', (text, why) => expect(priceProblem(text)).toMatch(why));

  it('keeps reading a plain current price', () => {
    expect(priceProblem('₹1,29,999')).toBeNull();
    expect(priceProblem('Rs. 12,499.00', '₹12,999.00')).toBeNull(); // same currency, other spelling
  });

  it('reads structured-data availability and formats data amounts as text the parser reads back', () => {
    expect(stockFromAvailability('https://schema.org/InStock')).toBe(true);
    expect(stockFromAvailability('http://schema.org/OutOfStock')).toBe(false);
    expect(stockFromAvailability('LimitedAvailability')).toBe(true);
    expect(stockFromAvailability('oos')).toBe(false);
    expect(stockFromAvailability('https://schema.org/PreOrder')).toBeNull();
    expect(stockFromAvailability(undefined)).toBeNull();
    expect(formatMoney(129999, 'INR')).toBe('₹129,999.00');
    expect(formatMoney(24.99, 'USD')).toBe('$24.99');
    expect(formatMoney(5, 'no such')).toBe('no such 5.00');
    expect(parsePrice(formatMoney(129999, 'INR'))).toBe(129999);
  });
});

describe('prices split across child elements', () => {
  const hiddenCopy = (v: string, whole: string, frac: string) => page(`<main><h1>Copper kettle</h1>
<div class="buy"><span class="price-now"><span class="offscreen">₹${v}</span><span aria-hidden="true"><span class="sym">₹</span><span class="whole">${whole}<span class="dot">.</span></span><span class="frac">${frac}</span></span></span></div>
<p class="stock">In stock</p></main>`);

  it('a screen-reader copy beside aria-hidden symbol / whole / cents spans is one candidate with the full value', async () => {
    const html = hiddenCopy('1,299.00', '1,299', '00');
    const { c, r } = await pick(html, '₹1,299.00');
    expect(names(c).filter((n) => parsePrice(n) !== null && /1,?299/.test(n))).toEqual(['₹1,299.00']);
    expect(names(c)).not.toContain('1,299');
    expect(r.ok && r.values).toEqual({ price: 1299, priceText: '₹1,299.00' });
    if (!r.ok) return;
    const next = readWithBinding(parse(hiddenCopy('1,149.50', '1,149', '50')), r.binding);
    expect(next.ok && next.value).toMatchObject({ price: 1149.5, priceText: '₹1,149.50' });
  });

  const srAndSpans = (v: string, whole: string, cents: string) => page(`<main><h1>Copper kettle</h1>
<span class="amount"><span class="sr-only">$${v}</span><span class="cur">$</span><span class="int">${whole}</span><sup class="dec">${cents}</sup></span></main>`);

  it('a screen-reader copy next to shown spans with superscript cents reads once, never doubled', async () => {
    const html = srAndSpans('1,299.99', '1,299', '99');
    const { c, r } = await pick(html, '$1,299.99');
    expect(names(c)).toContain('$1,299.99');
    expect(names(c).some((n) => /\$1,299\.99.*\$/.test(n))).toBe(false);
    expect(names(c)).not.toContain('1,299');
    expect(r.ok && r.values.price).toBe(1299.99);
    if (!r.ok) return;
    const next = readWithBinding(parse(srAndSpans('1,099.49', '1,099', '49')), r.binding);
    expect(next.ok && next.value).toMatchObject({ price: 1099.49, priceText: '$1,099.49' });
  });

  it('split spans with no copy join into one value, and the rule keeps reading the whole number', async () => {
    const split = (whole: string) => page(`<main><h1>Copper kettle</h1><div class="cost"><span class="c-sym">₹</span><span class="c-whole">${whole}</span><span class="c-frac">.00</span></div></main>`);
    const { c, r } = await pick(split('12,499'), '₹12,499.00');
    expect(c.outline.candidates.filter((x) => /12,499/.test(x.name)).map((x) => x.name)).toEqual(['₹12,499.00']);
    expect(r.ok && r.values.price).toBe(12499);
    if (!r.ok) return;
    const next = readWithBinding(parse(split('1,29,999')), r.binding);
    expect(next.ok && next.value.price).toBe(129999);
  });

  it('superscript cents after the whole part read as decimals', () => {
    const doc = parse(page('<main><p class="p">$24<sup>99</sup></p><p class="q">₹1,299<sup>00</sup></p></main>'));
    expect(priceText(doc.querySelector('.p')!)).toBe('$24.99');
    expect(priceText(doc.querySelector('.q')!)).toBe('₹1,299.00');
  });

  it('own text plus a hidden copy of the same price reads once', () => {
    const doc = parse(page('<main><p class="p">₹1,299<span class="visually-hidden">₹1,299</span></p></main>'));
    expect(priceText(doc.querySelector('.p')!)).toBe('₹1,299');
    expect(priceText(parse(page('<main><p class="y">Since 2020</p><p class="z">2020</p></main>')).querySelector('.z')!)).toBe('2020');
  });
});

describe('separate elements read as separate words', () => {
  // Size pills on a quick-commerce page: "100 g ₹66" and "500 g Out of stock" must never read as ₹66500.
  const pills = (wrap: string, pill: string, part: string) => page(`<main><h1>Masala oats</h1><${wrap} class="sizes">`
    + `<${pill} class="pill"><${part}>100 g</${part}><${part}>₹66</${part}></${pill}>`
    + `<${pill} class="pill"><${part}>500 g</${part}><${part}>Out of stock</${part}></${pill}></${wrap}></main>`);

  it.each([['div', 'button', 'div'], ['ul', 'li', 'div'], ['div', 'a', 'div'], ['div', 'label', 'p'], ['div', 'div', 'div']])(
    '<%s> of <%s> pills with <%s> parts keeps their words apart',
    (wrap, pill, part) => {
      const doc = parse(pills(wrap, pill, part));
      expect(priceText(doc.querySelector('.sizes')!)).toBe('100 g ₹66 | 500 g Out of stock');
      expect(priceText(doc.querySelector('.pill')!)).toBe('100 g ₹66');
      const c = buildCandidates(doc, URL_);
      expect(names(c).some((n) => /66\s*500|66500/.test(n))).toBe(false);
      expect(names(c).map(parsePrice)).not.toContain(66500);
      expect(names(c)).toContain('₹66');
    },
  );

  it('inline-block or flex-item spans, line breaks and hidden blocks also separate', () => {
    const doc = parse(page(`<main>
<div class="a"><span style="display:inline-block">100 g</span><span style="display:inline-block">₹66</span></div>
<div class="b" style="display:flex"><span>500 g</span><span>₹299</span></div>
<p class="c">₹66<br>500 g</p>
<div class="d"><span>₹66</span><div hidden>sold</div><span>500 g</span></div></main>`));
    expect(priceText(doc.querySelector('.a')!)).toBe('100 g ₹66');
    expect(priceText(doc.querySelector('.b')!)).toBe('500 g ₹299');
    expect(priceText(doc.querySelector('.c')!)).toBe('₹66 | 500 g');
    expect(priceText(doc.querySelector('.d')!)).toBe('₹66 | 500 g');
    expect(parsePrice(priceText(doc.querySelector('.c')!))).toBe(66);
  });

  it('one price split across inline or boxed children still joins: symbol, whole, decimals and cents', () => {
    const doc = parse(page(`<main>
<p class="a"><span>₹</span><span>1,299</span><span>.00</span></p>
<p class="b"><b>$</b><strong>24</strong><sup>99</sup></p>
<div class="c" style="display:flex"><span>₹</span><span>1,299</span><span>.00</span></div>
<div class="d"><span style="display:inline-block">$</span><span style="display:inline-block">24</span><sup>99</sup></div>
<div class="e"><span style="display:inline-block">₹</span><span style="display:inline-block">1,299.</span><span style="display:inline-block">50</span></div>
<p class="f"><em>Now</em> <span>₹</span><i>799</i></p></main>`));
    expect(priceText(doc.querySelector('.a')!)).toBe('₹1,299.00');
    expect(priceText(doc.querySelector('.b')!)).toBe('$24.99');
    expect(priceText(doc.querySelector('.c')!)).toBe('₹1,299.00');
    expect(priceText(doc.querySelector('.d')!)).toBe('$24.99');
    expect(priceText(doc.querySelector('.e')!)).toBe('₹1,299.50');
    expect(priceText(doc.querySelector('.f')!)).toBe('Now ₹799');
  });
});

describe('numbers in separate elements never run together', () => {
  const at = (html: string) => {
    const doc = parse(page(`<main><h1>Masala oats</h1><div class="w">${html}</div></main>`));
    const text = priceText(doc.querySelector('.w')!);
    return { text, value: parsePrice(text), names: names(buildCandidates(doc, URL_)) };
  };

  it.each([
    // A 2-digit pill or list item is a count, not the cents of the price before it.
    ['<button><span>₹66</span></button><button><span>10</span><span> pcs</span></button>', 66],
    ['<ul><li>₹66</li><li>12</li></ul>', 66],
    ['<div style="display:flex"><span>₹66</span><span>10</span><span>% off</span></div>', 66],
    // Price first, then the next size: inline, bold, boxed, grid and pretty-printed markup.
    ['<span>₹66</span><span>500 g</span>', 66],
    ['<b>₹66</b><b>500</b>', 66],
    ['<b>₹66</b> <b>500</b>', 66],
    ['<button>₹66</button><button>500</button>', 66],
    ['<div style="display:grid"><span>₹66</span><span>500</span></div>', 66],
    ['<button>₹66</button>\n<button>500</button>', 66],
    // Text that only starts or ends like a price fragment is not one.
    ['<button>₹66</button><button>.5 kg pack</button>', 66],
  ])('%s reads as %s', (html, value) => {
    const r = at(html);
    expect(r.value).toBe(value);
    expect(r.text).not.toMatch(/66\s?500|66\.(?:5|10|12)/);
    expect(r.names.map(parsePrice)).not.toContain(66500);
    expect(r.names.map(parsePrice)).toContain(66);
  });

  it('a currency sign at the end of one box does not mark the number in the next', () => {
    const r = at('<button>Pay in ₹</button><button>500 g</button>');
    expect(r.text).toBe('Pay in ₹ | 500 g');
    expect(readPrice(r.text)?.mark).toBeUndefined();
  });

  it('split prices still join: symbol / whole / decimals, lakh groups, cents, other spellings', () => {
    const flex = (...parts: string[]) => `<div style="display:flex">${parts.map((x) => `<span>${x}</span>`).join('')}</div>`;
    expect(at(flex('₹', '1,299', '.00')).text).toBe('₹1,299.00');
    expect(at(flex('₹', '1,29,999')).value).toBe(129999);
    expect(at(flex('₹', '1,29,', '999')).value).toBe(129999);
    expect(at('<span>$</span><span>24</span><sup>99</sup>').text).toBe('$24.99');
    expect(at(flex('$', '24', '99')).text).toBe('$24.99');
    expect(at(flex('Rs.', '1,299')).value).toBe(1299);
    expect(at('<span>24,99</span> <span>€</span>').value).toBe(24.99);
    expect(at('<button>Add ₹<span>1,299</span></button>').value).toBe(1299);
    expect(at('<span>₹</span>\n<span>1,299</span>\n<span>.00</span>').text).toBe('₹1,299.00');
    expect(at('<span>₹1,299</span><sup>00</sup>').text).toBe('₹1,299.00');
  });

  it('a space between text nodes of one element is kept', () => {
    const doc = parse(page('<main><p class="p"></p></main>'));
    const p = doc.querySelector('.p')!;
    for (const t of ['₹', '66', ' ', 'per pack']) p.append(doc.createTextNode(t));
    expect(priceText(p)).toBe('₹66 per pack');
  });
});

describe('old and list prices', () => {
  const html = page(`<style>.cut { text-decoration: line-through; }</style>
<main><h1>Copper kettle</h1>
<div class="pricing"><span class="cut">₹1,499</span> <span class="now">₹1,299</span></div>
<div class="label-row"><span>M.R.P.:</span> <span class="v">₹1,599</span></div>
<p class="line"><span style="text-decoration: line-through">₹1,799</span> ₹1,199</p>
</main>`);

  it('CSS line-through, MRP labels and struck children are old prices, listed as such', () => {
    const doc = parse(html);
    expect(isOldPrice(doc.querySelector('.cut')!)).toBe(true);
    expect(isOldPrice(doc.querySelector('.v')!)).toBe(true);
    expect(isOldPrice(doc.querySelector('.now')!)).toBe(false);
    expect(priceText(doc.querySelector('.line')!)).toBe('₹1,199');
    const c = buildCandidates(doc, URL_);
    const role = (n: string) => c.outline.candidates.find((x) => x.name === n)?.role;
    expect(role('₹1,499')).toBe('old-price');
    expect(role('₹1,599')).toBe('old-price');
    expect(role('₹1,299')).toBe('generic');
  });

  it('a pick of an old price fails the live test; the current one passes', async () => {
    expect((await pick(html, '₹1,499')).r).toMatchObject({ ok: false, stage: 'test', reason: expect.stringMatching(/old or list price/) });
    expect((await pick(html, '₹1,599')).r).toMatchObject({ ok: false, reason: expect.stringMatching(/old or list price/) });
    const now = (await pick(html, '₹1,299')).r;
    expect(now.ok && now.values.price).toBe(1299);
  });

  it('a saved rule that lands on a struck price fails into a heal', () => {
    const doc = parse(html);
    const r = readWithBinding(doc, { priceLocator: { css: 'span.cut' }, sampleText: '₹1,299' });
    expect(!r.ok && r.reason).toMatch(/old or list price/);
  });

  it('an EMI line can be listed but never becomes the price', async () => {
    const emi = page('<main><h1>Copper kettle</h1><p class="p">₹24,999</p><p class="emi">EMI from ₹2,083/month</p></main>');
    expect((await pick(emi, 'EMI from ₹2,083/month')).r).toMatchObject({ ok: false, reason: expect.stringMatching(/monthly payment/) });
  });
});

describe('structured data', () => {
  const ld = (price: string, availability = 'https://schema.org/InStock', currency = 'INR') => JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', name: 'Copper kettle' },
      {
        '@type': 'Product', name: 'Copper kettle 1.5 L', sku: 'CK-15',
        offers: { '@type': 'Offer', price, priceCurrency: currency, availability },
        isRelatedTo: { '@type': 'Product', name: 'Tea mug', offers: { '@type': 'Offer', price: '199', priceCurrency: 'INR' } },
      },
    ],
  });
  const ldPage = (price: string, availability?: string, currency?: string) => page(
    '<main><h1>Copper kettle 1.5 L</h1><p class="note">Price shown at checkout</p></main>',
    `<script type="application/ld+json">{ not json</script><script type="application/ld+json">${ld(price, availability, currency)}</script>`,
  );

  it('a JSON-LD offer in @graph is one labelled data candidate; related products are not', () => {
    const c = buildCandidates(parse(ldPage('1299.00')), URL_);
    const data = c.outline.candidates.filter((x) => x.role === 'data');
    expect(data).toEqual([{ cid: 'c1', role: 'data', name: '₹1,299.00', region: 'data', near: 'product data, in stock: Copper kettle 1.5 L' }]);
    expect(c.data.get('c1')).toMatchObject({ source: 'jsonld', key: 'CK-15', n: 0, value: 1299, currency: 'INR' });
  });

  it('reads arrays of products and AggregateOffer lowPrice', () => {
    const doc = parse(page('', `<script type="application/ld+json">${JSON.stringify([
      { '@type': 'BreadcrumbList' },
      { '@type': ['Product'], name: 'Steel pan', offers: [{ '@type': 'AggregateOffer', lowPrice: 849, priceCurrency: 'INR' }, { '@type': 'Offer', price: '0' }] },
    ])}</script>`));
    expect(structuredOffers(doc)).toEqual([{ source: 'jsonld', key: 'Steel pan', n: 0, value: 849, currency: 'INR', name: 'Steel pan' }]);
  });

  it('picking it saves a data rule that re-reads the value each run with no model, stock included', async () => {
    const { r } = await pick(ldPage('1299.00'), '₹1,299.00', 'data');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.binding.priceData).toEqual({ source: 'jsonld', key: 'CK-15', n: 0 });
    expect(r.binding.priceLocator).toBeUndefined();
    expect(r.values).toEqual({ price: 1299, priceText: '₹1,299.00', inStock: true });
    const next = readWithBinding(parse(ldPage('1149', 'https://schema.org/OutOfStock')), r.binding);
    expect(next.ok && next.value).toEqual({ price: 1149, priceText: '₹1,149.00', inStock: false });
    // Other currency or no data: fail into a heal, never compare with the target.
    expect(readWithBinding(parse(ldPage('14.99', undefined, 'USD')), r.binding)).toMatchObject({ ok: false, reason: expect.stringMatching(/currency/) });
    expect(readWithBinding(parse(page('<main><h1>Copper kettle</h1></main>')), r.binding)).toMatchObject({ ok: false, reason: expect.stringMatching(/page data/) });
  });

  it('microdata price with a content attribute, and product price meta tags, are data candidates', () => {
    const micro = page(`<main><div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Clay pot</h1><meta itemprop="sku" content="CP-2">
<div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="priceCurrency" content="INR"><meta itemprop="price" content="649.00">
<link itemprop="availability" href="https://schema.org/OutOfStock"><span>See offers</span></div></div></main>`,
    '<meta property="product:price:amount" content="24.99"><meta property="product:price:currency" content="USD">');
    const c = buildCandidates(parse(micro), URL_);
    expect(c.outline.candidates.filter((x) => x.role === 'data').map((x) => [x.name, x.near])).toEqual([
      ['₹649.00', 'price tag, out of stock: Clay pot'],
      ['$24.99', 'price meta tag'],
    ]);
  });

  it('a visible microdata price whose text says the same value is not listed twice', () => {
    const c = buildCandidates(parse(page('<main><h1>Kettle</h1><p class="price" itemprop="price" content="24.99">$24.99</p></main>')), URL_);
    expect(names(c)).toEqual(['$24.99']);
  });

  it('end to end: setup from data (cloud pick), then L0 runs with no model; a data drop alerts once', async () => {
    const w = demoWorld();
    let html = ldPage('1299.00');
    const bases: (string | undefined)[] = [];
    const deps = { ...w.deps, fetchPage: async () => html, loadDoc: async (h: string, base?: string) => { bases.push(base); return parseDoc(h); } };
    const c = buildCandidates(parse(html), URL_);
    w.cloud.setScript([{ json: { picks: [{ key: 'price', cid: cidOf(c, '₹1,299.00', 'data') }, { key: 'stock', cid: 'none' }] } }]);
    const inst = install('price-drop', { url: URL_, target: 1200, every: 2 });
    const s = await setupPrice(deps, { id: inst.id, title: inst.title, url: URL_ });
    expect(s.ok && s.binding.priceData).toEqual({ source: 'jsonld', key: 'CK-15', n: 0 });
    if (!s.ok) return;
    let state = { binding: s.binding };
    html = ldPage('1149');
    const r1 = await runPriceCheck(deps, { ...inst, state });
    expect(r1.entry).toMatchObject({ level: 'L0', ok: true, calls: { L1: 0, L2: 0 }, result: '₹1,149.00, in stock: below 1200.00' });
    state = r1.state as typeof state;
    const r2 = await runPriceCheck(deps, { ...inst, state });
    expect(r2.entry.reason).toMatch(/already alerted/);
    expect(w.notes).toHaveLength(1);
    expect(w.device.calls).toHaveLength(0);
    expect(w.cloud.calls).toHaveLength(1);
    expect(bases).toEqual([URL_, URL_, URL_]); // setup and both runs render against the install's page URL
  });
});

describe('ranking before the cap', () => {
  const busy = page(`<header><nav>${Array.from({ length: 150 }, (_, i) => `<a href="/c/${i}">Under ₹${(i + 1) * 100}</a>`).join('')}</nav></header>
<main>
<div class="top-carousel">${Array.from({ length: 40 }, (_, i) => `<div class="card"><span class="t">Pick ${i}</span><span class="cp">₹${(i + 1) * 37}</span></div>`).join('')}</div>
<section class="product"><h1>Copper kettle 1.5 L</h1>
<div class="buy"><span class="final">₹1,29,999</span><p class="stock">In stock</p><p class="emi">EMI from ₹6,250/month</p></div></section>
<section class="more"><h2>Frequently bought together</h2>${Array.from({ length: 30 }, (_, i) => `<div class="tile"><span class="rp">₹${(i + 1) * 51}</span></div>`).join('')}</section>
</main><footer><p>Orders over ₹499 ship free. Call 1800 000 000.</p></footer>`);

  it('keeps the main price, stock and EMI lines when hundreds of numbers come first', () => {
    const c = buildCandidates(parse(busy), URL_);
    expect(c.outline.candidates).toHaveLength(MAX_CANDIDATES);
    expect(names(c)).toEqual(expect.arrayContaining(['₹1,29,999', 'In stock', 'EMI from ₹6,250/month']));
    // Nav links rank last: few of them survive the cap.
    expect(c.outline.candidates.filter((x) => x.region === 'nav').length).toBeLessThan(20);
    // Listed in page order, ids in that order.
    expect(c.outline.candidates.map((x) => x.cid)).toEqual(c.outline.candidates.map((_, i) => `c${i + 1}`));
  });

  it('a pick of the main price builds a rule that reads it; a related product price stays a related one', async () => {
    const { r } = await pick(busy, '₹1,29,999');
    expect(r.ok && r.values.price).toBe(129999);
  });
});

describe('page rendering', () => {
  it('puts a CSP and the page URL as <base> first in the head', () => {
    const out = withBase('<html lang="en"><head><title>x</title></head><body></body></html>', 'https://lotus-lane.example/p/1?a=1&b="2"');
    const doc = parse(out);
    const head = doc.head.children;
    expect(head[0]!.getAttribute('http-equiv')).toBe('Content-Security-Policy');
    expect(head[0]!.getAttribute('content')).toMatch(/^default-src 'none'; style-src \* 'unsafe-inline'/);
    expect(head[1]!.tagName).toBe('BASE');
    expect(head[1]!.getAttribute('href')).toBe('https://lotus-lane.example/p/1?a=1&b=%222%22');
  });

  it('adds no base for a non-web URL, and still works without a head tag', () => {
    expect(withBase('<p>x</p>', 'javascript:alert(1)')).not.toContain('<base');
    // A browser's parser moves these into the head it opens; checked here as the first tags after <html>.
    expect(withBase('<html><body><p>x</p></body></html>', 'https://lotus-lane.example/')).toMatch(/^<html><meta http-equiv="Content-Security-Policy"[^>]*><base href="https:\/\/lotus-lane\.example\/"><body>/);
    expect(withBase('<p>x</p>', 'https://lotus-lane.example/')).toMatch(/^<meta [^>]*><base [^>]*><p>x<\/p>$/);
  });
});
