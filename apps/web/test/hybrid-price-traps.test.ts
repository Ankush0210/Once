// @vitest-environment happy-dom
// Price-reading traps found in review: labels on minified pages, short struck values, layout swaps onto another
// item, stale or ranged structured data, badges inside the price, quantities after it, other products' stock, and
// the page's final address after a redirect. Every page here is invented.
import { describe, expect, it } from 'vitest';
import { FakeAIClient } from '@once/ai';
import { buildCandidates, isOldPrice, pickAndTest, pricePickPrompt, readWithBinding, type Candidates } from '../src/hybrid/candidates';
import { setupPrice } from '../src/hybrid/configure-price';
import { parseDoc, structuredOffers } from '../src/hybrid/page-doc';
import { parsePrice, priceProblem } from '../src/hybrid/price';
import { runPriceCheck } from '../src/hybrid/runs';
import { demoWorld, install } from '../src/hybrid/testing';

const URL_ = 'https://lotus-lane.example/p/copper-kettle';
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const page = (body: string, head = '') => `<!doctype html><html><head><title>Copper kettle | Lotus Lane Market</title>${head}</head><body>${body}</body></html>`;
const ld = (offers: unknown) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Copper kettle', sku: 'CK-15', offers })}</script>`;
const cidOf = (c: Candidates, name: string, role?: string) => c.outline.candidates.find((x) => x.name === name && (!role || x.role === role))?.cid ?? 'none';

async function pick(html: string, name: string, role?: string) {
  const doc = parse(html);
  const c = buildCandidates(doc, URL_);
  const nano = new FakeAIClient('L1', [{ json: { picks: [{ key: 'price', cid: cidOf(c, name, role) }, { key: 'stock', cid: 'none' }] } }]);
  return { c, doc, r: await pickAndTest(nano, doc, c, pricePickPrompt(c), 0) };
}

describe('old-price labels do not depend on whitespace between tags', () => {
  it('minified: an "M.R.P.:" label in its own span still marks the MRP, so the selling price is the one saved', async () => {
    const html = page('<main><h1>Kettle</h1><div class="row"><span>M.R.P.:</span><span class="v">₹1,599</span></div><div><span class="now">₹1,299</span></div></main>');
    const doc = parse(html);
    expect(isOldPrice(doc.querySelector('.v')!)).toBe(true);
    expect(isOldPrice(doc.querySelector('.now')!)).toBe(false);
    expect((await pick(html, '₹1,599')).r).toMatchObject({ ok: false, reason: expect.stringMatching(/old or list price/) });
    expect((await pick(html, '₹1,299')).r).toMatchObject({ ok: true, values: { price: 1299 } });
  });

  it('spaced: a short struck MRP or "Was" value right before the price does not make the price an old one', async () => {
    const mrp = page('<main><h1>Kettle</h1><span>M.R.P.: <s>₹999</s></span> <span class="selling">₹799</span></main>');
    expect(isOldPrice(parse(mrp).querySelector('.selling')!)).toBe(false);
    expect((await pick(mrp, '₹799')).r).toMatchObject({ ok: true, values: { price: 799 } });
    const was = page('<main><h1>Mug</h1><span>Was $30</span> <span class="now">$24.99</span></main>');
    expect(isOldPrice(parse(was).querySelector('.now')!)).toBe(false);
    expect((await pick(was, '$24.99')).r).toMatchObject({ ok: true, values: { price: 24.99 } });
  });
});

describe('a saved rule that drifts onto another item fails into a heal', () => {
  const box = (main: boolean) => (main
    ? '<div class="box"><span class="price">₹1,299</span></div>'
    : '<div class="box rel"><h2>Similar items</h2><span class="price">₹499</span></div>');
  const v1 = page(`<main><h1>Kettle</h1>${box(true)}${box(false)}</main>`);
  const v2 = page(`<main><h1>Kettle</h1>${box(false)}${box(true)}</main>`);
  const rule = { priceLocator: { css: 'div.box:nth-of-type(1) > span.price:nth-of-type(1)' }, sampleText: '₹1,299' };

  it('reordered blocks: the structural rule now hits the "Similar items" price and is refused', () => {
    expect(readWithBinding(parse(v1), rule)).toMatchObject({ ok: true, value: { price: 1299 } });
    expect(readWithBinding(parse(v2), rule)).toMatchObject({ ok: false, reason: expect.stringMatching(/another product's section/) });
  });

  it('a rule built by setup never reads the other item after the swap', async () => {
    const { r } = await pick(v1, '₹1,299');
    if (!r.ok) throw new Error(r.reason);
    const again = readWithBinding(parse(v2), r.binding);
    expect(again.ok ? again.value.price : 'healed').not.toBe(499);
  });

  it('a rule whose surrounding text no longer shares a word with setup fails; unchanged text still reads', () => {
    const item = (label: string, price: string) => `<div class="box"><p>${label}</p><span class="price">${price}</span></div>`;
    const a = page(`<main><h1>Kettle</h1>${item('Copper kettle, 1.5 litres', '₹1,299')}${item('Steel strainer insert', '₹199')}</main>`);
    const b = page(`<main><h1>Kettle</h1>${item('Steel strainer insert', '₹199')}${item('Copper kettle, 1.5 litres', '₹1,299')}</main>`);
    const near = { priceLocator: { css: 'div.box:nth-of-type(1) > span.price' }, sampleText: '₹1,299', sampleNear: 'Copper kettle, 1.5 litres' };
    expect(readWithBinding(parse(a), near)).toMatchObject({ ok: true, value: { price: 1299 } });
    expect(readWithBinding(parse(b), near)).toMatchObject({ ok: false, reason: expect.stringMatching(/no longer near/) });
  });
});

describe('structured data is checked against the shown price', () => {
  const stale = page('<main><h1>Kettle</h1><span class="price">₹1,099</span></main>', ld({ '@type': 'Offer', price: 1299, priceCurrency: 'INR' }));

  it('stale page data is labelled "not shown on the page" and a pick of it fails; the shown price passes', async () => {
    const { c, r } = await pick(stale, '₹1,299.00', 'data');
    expect(c.outline.candidates.find((x) => x.role === 'data')?.near).toMatch(/^not shown on the page/);
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/not the price the page shows/) });
    expect((await pick(stale, '₹1,099')).r).toMatchObject({ ok: true, values: { price: 1099 } });
  });

  it('a saved data rule fails into a heal once the shown price stops matching the data', () => {
    const fresh = page('<main><h1>Kettle</h1><span class="price">₹1,299</span></main>', ld({ '@type': 'Offer', price: 1299, priceCurrency: 'INR' }));
    const rule = { priceData: { source: 'jsonld' as const, key: 'CK-15', n: 0 } };
    expect(readWithBinding(parse(fresh), rule)).toMatchObject({ ok: true, value: { price: 1299 } });
    expect(readWithBinding(parse(stale), rule)).toMatchObject({ ok: false, reason: expect.stringMatching(/not the price the page shows/) });
  });

  it('matching page data, or data on a page that shows no price, is still a fine pick', async () => {
    const same = page('<main><h1>Kettle</h1><span class="price">₹1,299</span></main>', ld({ '@type': 'Offer', price: 1299, priceCurrency: 'INR' }));
    expect((await pick(same, '₹1,299.00', 'data')).r).toMatchObject({ ok: true });
    const bare = page('<main><h1>Kettle</h1><p>Add to cart</p></main>', ld({ '@type': 'Offer', price: 1299, priceCurrency: 'INR' }));
    expect((await pick(bare, '₹1,299.00', 'data')).r).toMatchObject({ ok: true });
  });

  it('a lowPrice/highPrice range says so and is never saved as the price', async () => {
    const range = page('<main><h1>Kettle</h1><p>Choose a size</p></main>', ld({ '@type': 'AggregateOffer', lowPrice: 999, highPrice: 1999, priceCurrency: 'INR' }));
    expect(structuredOffers(parse(range))).toMatchObject([{ value: 999, high: 1999 }]);
    const { c, r } = await pick(range, '₹999.00', 'price-range');
    expect(c.outline.candidates[0]).toMatchObject({ role: 'price-range', near: expect.stringMatching(/lowest of ₹999\.00–₹1,999\.00 across options/) });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/lowest price across options/) });
    const one = page('<main><h1>Kettle</h1></main>', ld({ '@type': 'AggregateOffer', lowPrice: 999, highPrice: 999, priceCurrency: 'INR' }));
    expect(structuredOffers(parse(one))[0]).not.toHaveProperty('high');
  });

  it('a strikethrough or list price specification is skipped for the selling one', () => {
    const specs = (list: unknown[]) => structuredOffers(parse(page('', ld({ '@type': 'Offer', priceCurrency: 'INR', priceSpecification: list })))).map((o) => o.value);
    expect(specs([{ priceType: 'https://schema.org/StrikethroughPrice', price: 1499 }, { price: 1299 }])).toEqual([1299]);
    expect(specs([{ priceType: 'ListPrice', price: 1499 }, { priceType: 'https://schema.org/SalePrice', price: 1199 }])).toEqual([1199]);
    expect(specs([{ price: 1299 }])).toEqual([1299]);
  });
});

describe('badges and quantities around the price', () => {
  it('a percent badge inside the price element does not stop it being the price', async () => {
    const html = page('<main><h1>Kettle</h1><div class="price">₹1,299 <span class="pct">13% off</span></div></main>');
    // Numbers in separate elements are kept apart with " | " (hybrid-reader: never run together).
    expect((await pick(html, '₹1,299 | 13% off')).r).toMatchObject({ ok: true, values: { price: 1299 } });
    expect(priceProblem('$24.99 Save 20%')).toBeNull();
    expect(priceProblem('₹1,299 (-13%)')).toBeNull();
    // Discount amounts and delivery notes are still notes.
    expect(priceProblem('Save ₹200')).toMatch(/discount note/);
    expect(priceProblem('Extra 10% off on orders over ₹500')).toMatch(/delivery or discount note/);
  });

  it('a plain space before a quantity is not a thousands separator', async () => {
    expect(parsePrice('₹499 250 g')).toBe(499);
    expect(parsePrice('$5 100 ct')).toBe(5);
    expect(parsePrice('₹1,299 250 ml')).toBe(1299);
    // Real space grouping still reads.
    expect(parsePrice('1 250,50 €')).toBe(1250.5);
    expect(parsePrice('₹1 250')).toBe(1250);
    expect(parsePrice('1 250 kr')).toBe(1250);
    const html = page('<main><h1>Tea</h1><div class="price">₹499<span class="size"> 250 g</span></div></main>');
    expect((await pick(html, '₹499 | 250 g')).r).toMatchObject({ ok: true, values: { price: 499 } });
  });
});

describe('more old-price and monthly spellings', () => {
  it.each(['Maximum Retail Price: ₹1,499', 'MSRP $34.99', 'M.S.R.P. $34.99', 'RRP £20.00', 'Compare at $34.99', 'Strike price: $10.00', 'List: $20.00'])(
    '%s is an old or list price', (text) => expect(priceProblem(text)).toMatch(/old or list price/),
  );
  it.each(['Price: ₹1,499', 'Members $34.99', 'Our price £20.00', 'Compared with others $9.99'])('%s is still a price', (text) => expect(priceProblem(text)).toBeNull());

  it.each(['₹2,083 p.m.', '₹2,083 pm', '₹2,083 /mth', '$41.67/mth'])('%s is a monthly payment', (text) => expect(priceProblem(text)).toMatch(/monthly payment/));
  it.each(['₹2,083', 'PM2.5 filter ₹1,299', 'Premium ₹999'])('%s is not a monthly payment', (text) => expect(priceProblem(text)).toBeNull());

  it('old-price class names, BEM modifiers included, mark an old price without any stylesheet', () => {
    const cls = (c: string) => isOldPrice(parse(page(`<main><h1>Kettle</h1><span class="${c}">₹1,499</span></main>`)).querySelector('span')!);
    for (const c of ['price--old', 'compare-at-price', 'regular-price', 'original-price', 'line-through', 'price__old']) expect(cls(c), c).toBe(true);
    for (const c of ['price--sale', 'price-now', 'bold-price', 'compare-button', 'golden']) expect(cls(c), c).toBe(false);
  });
});

describe('stock without a stock rule', () => {
  const related = '<section class="related"><h2>Customers also viewed</h2><div itemscope itemtype="https://schema.org/Product"><span itemprop="name">Clay mug</span>'
    + '<div itemprop="offers" itemscope itemtype="https://schema.org/Offer"><meta itemprop="price" content="199"><link itemprop="availability" href="https://schema.org/InStock"><span>₹199</span></div></div></section>';

  it('another product’s structured data does not say the main product is in stock', () => {
    const html = page(`<main><h1>Kettle</h1><span class="price">₹1,299</span><p>Currently unavailable</p>${related}</main>`);
    const r = readWithBinding(parse(html), { priceLocator: { css: 'span.price' } });
    expect(r).toMatchObject({ ok: true, value: { price: 1299 } });
    expect(r.ok && r.value).not.toHaveProperty('inStock');
  });

  it('the main product’s own data still gives stock, and two declared products give none', () => {
    const own = page('<main><h1>Kettle</h1><span class="price">₹1,299</span></main>', ld({ '@type': 'Offer', price: 1299, priceCurrency: 'INR', availability: 'https://schema.org/OutOfStock' }));
    expect(readWithBinding(parse(own), { priceLocator: { css: 'span.price' } })).toMatchObject({ ok: true, value: { inStock: false } });
    const other = `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Clay mug', sku: 'CM-2', offers: { '@type': 'Offer', price: 199, availability: 'InStock' } })}</script>`;
    const two = page('<main><h1>Kettle</h1><span class="price">₹1,299</span></main>', ld({ '@type': 'Offer', price: 1299, availability: 'InStock' }) + other);
    const r = readWithBinding(parse(two), { priceLocator: { css: 'span.price' } });
    expect(r.ok && r.value).not.toHaveProperty('inStock');
  });
});

describe('the page renders against its final address', () => {
  it('setup and runs pass the address after redirects as the base for stylesheets', async () => {
    const w = demoWorld();
    const final = 'https://lotus-lane.example/en/copper-kettle/p/copper-kettle';
    const html = page('<main><h1>Kettle</h1><span class="price">₹1,299</span></main>');
    const bases: (string | undefined)[] = [];
    const deps = {
      ...w.deps,
      fetchPage: async () => html,
      readPage: async () => ({ html, finalUrl: final }),
      loadDoc: async (h: string, base?: string) => { bases.push(base); return parseDoc(h); },
    };
    const c = buildCandidates(parse(html), URL_);
    w.cloud.setScript([{ json: { picks: [{ key: 'price', cid: cidOf(c, '₹1,299') }, { key: 'stock', cid: 'none' }] } }]);
    const inst = install('price-drop', { url: URL_, target: 1000, every: 2 });
    const s = await setupPrice(deps, { id: inst.id, title: inst.title, url: URL_ });
    if (!s.ok) throw new Error(s.error);
    expect(s.binding.url).toBe(URL_); // the rule stays tied to the address the person gave
    await runPriceCheck(deps, { ...inst, state: { binding: s.binding } });
    expect(bases).toEqual([final, final]);
  });
});
