import { describe, expect, it } from 'vitest';
import { candidateLine, estTokens } from '@once/ai';
import { makeLocator } from '../src/act/make-locator';
import { MAX_FIELD_CANDIDATES, outlineFromHtml } from '../src/outline-html';
import { DOM_SNAPSHOTS, snapshotHtml } from '../src/testing/dom-snapshots';

const page = (body: string, title = 'T') => `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const texts = (html: string) => outlineFromHtml(html).outline.candidates.map((c) => c.text);

describe('outlineFromHtml (fields)', () => {
  it('finds price, stock and heading on the v1 product page', () => {
    const { outline } = outlineFromHtml(snapshotHtml('pages-product-v1'), 'fields', { url: 'http://localhost:5174/demo-pages/product' });
    expect(outline.url).toBe('http://localhost:5174/demo-pages/product');
    expect(outline.title).toBe('Blue enamel kettle');
    expect(outline.truncated).toBe(false);
    const byText = Object.fromEntries(outline.candidates.map((c) => [c.text, c]));
    expect(byText['$24.99']).toMatchObject({ kind: 'value', region: 'main', near: expect.stringContaining('Blue enamel kettle') });
    expect(byText['In stock']).toMatchObject({ kind: 'value', region: 'main' });
    expect(byText['Blue enamel kettle']).toMatchObject({ role: 'heading' });
    expect(outline.candidates.map((c) => c.cid)).toEqual(outline.candidates.map((_, i) => `c${i + 1}`));
  });

  it('finds the same fields in the v2 layout', () => {
    const t = texts(snapshotHtml('pages-product-v2'));
    expect(t).toContain('$24.99');
    expect(t).toContain('Available now');
    expect(t).toContain('Blue enamel kettle');
  });

  it('keeps reading order and skips text without values', () => {
    expect(texts(page('<h2>Basket</h2><p>Hello there</p><p>Total €12,50</p><p>Delivery 3 June 2026</p><span>Sold out</span>')))
      .toEqual(['Basket', 'Total €12,50', 'Delivery 3 June 2026', 'Sold out']);
  });

  it('never includes form values, hidden elements or scripts', () => {
    const html = page(`
      <form><label>Card <input name="cc" autocomplete="cc-number" value="4111 1111 1111 1111"></label>
      <input type="password" value="hunter2-99"><input type="hidden" name="t" value="secret-77">
      <textarea>note 42</textarea><select><option>Size 10</option></select><button>Pay $5</button></form>
      <p hidden>Hidden 1</p><p style="display: none">Hidden 2</p><div aria-hidden="true"><p>Hidden 3</p></div>
      <p style="color: red; visibility:hidden">Hidden 4</p>
      <script>var price = 99;</script><p>Shown 5</p>`);
    const { outline } = outlineFromHtml(html);
    expect(outline.candidates.map((c) => c.text)).toEqual(['Shown 5']);
    const all = JSON.stringify(outline);
    for (const s of ['4111', 'hunter2', 'secret-77', 'note 42', 'Size 10', 'Pay $5', 'Hidden', 'price = 99']) expect(all).not.toContain(s);
  });

  it('works on a document that is never rendered (inert DOMParser document)', () => {
    // A fetched page has no layout; visibility must come from markup alone.
    const doc = document.implementation.createHTMLDocument('x');
    doc.body.innerHTML = '<p>Price $3.00</p>';
    const { outline } = outlineFromHtml('', 'fields', { parseDoc: () => doc });
    expect(outline.candidates.map((c) => c.text)).toEqual(['Price $3.00']);
  });

  it('cuts text to 80 chars and caps candidates at 120 (truncated)', () => {
    const long = `Price 1 ${'x'.repeat(200)}`;
    expect(texts(page(`<p>${long}</p>`))[0]).toHaveLength(80);
    const many = page(Array.from({ length: 130 }, (_, i) => `<p>Item ${i}</p>`).join(''));
    const { outline } = outlineFromHtml(many);
    expect(outline.candidates).toHaveLength(MAX_FIELD_CANDIDATES);
    expect(outline.truncated).toBe(true);
    expect(outlineFromHtml(many, 'fields', { maxCandidates: 5 }).outline.candidates).toHaveLength(5);
  });

  it('estimates tokens from the serialized prompt lines', () => {
    const { outline } = outlineFromHtml(snapshotHtml('pages-product-v1'), 'fields', { url: 'u' });
    expect(outline.estTokens).toBe(estTokens(['u', outline.title, ...outline.candidates.map(candidateLine)].join('\n')));
  });

  it('stays under 4,000 estimated tokens for every demo snapshot', () => {
    for (const [name, s] of Object.entries(DOM_SNAPSHOTS)) {
      const { outline } = outlineFromHtml(s.html, 'fields', { url: s.url });
      expect(outline.estTokens, name).toBeLessThan(4000);
    }
  });

  it('maps a candidate back to its element, so configure can build a rule selector', () => {
    const o = outlineFromHtml(snapshotHtml('pages-product-v1'));
    const price = o.outline.candidates.find((c) => c.text === '$24.99')!;
    const el = o.element(price.cid)!;
    expect(el.className).toBe('price');
    expect(makeLocator(el).css).toBeTruthy();
    expect(o.doc.querySelector(makeLocator(el).css)).toBe(el);
    expect(o.element('c999')).toBeUndefined();
  });
});
