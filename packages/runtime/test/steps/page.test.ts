import { describe, expect, it } from 'vitest';
import { captureTab } from '../../src/steps/capture';
import { fetchAllowed, fetchPage } from '../../src/steps/fetch-page';
import { readPage } from '../../src/steps/read-page';
import { readSelection } from '../../src/steps/read-selection';
import { FakeHost, PLACEHOLDER_PNG } from '../../src/testing/fake-host';
import { snapshotHtml } from '../../src/testing/dom-snapshots';
import { envFor, makeCtx, recipe } from '../helpers';

const PRODUCT = 'https://shop.example.org/kettle';

describe('code.read_page', () => {
  it('returns text, html, title and url of the current page', async () => {
    const ctx = makeCtx({ host: new FakeHost({ current: { html: '<html><head><title>Hello</title></head><body><p>One</p><p>Two &amp; three</p></body></html>', url: 'https://a.example.org/x' } }) });
    const r = await readPage({}, envFor(ctx));
    expect(r).toMatchObject({ ok: true, value: { text: 'One\nTwo & three', title: 'Hello', url: 'https://a.example.org/x' } });
  });

  it('narrows to a selector', async () => {
    const ctx = makeCtx({ host: new FakeHost({ current: { html: '<body><main><p>Keep</p></main><footer>Drop</footer></body>' } }) });
    const r = await readPage({ selector: 'main' }, envFor(ctx));
    expect(r.ok && (r.value as { text: string }).text).toBe('Keep');
  });

  it('caps html at 500 KB', async () => {
    const big = `<body>${'x'.repeat(600_000)}</body>`;
    const r = await readPage({}, envFor(makeCtx({ host: new FakeHost({ current: { html: big } }) })));
    expect(r.ok && (r.value as { html: string }).html.length).toBe(500_000);
  });
});

describe('code.read_selection', () => {
  it('returns the selected text', async () => {
    const r = await readSelection({}, envFor(makeCtx({ host: new FakeHost({ selection: 'picked words' }) })));
    expect(r).toEqual({ ok: true, value: { text: 'picked words' } });
  });
});

describe('code.fetch_page', () => {
  // The recipe declares these fetch hosts: a literal URL and one rooted at a url input.
  const fetching = recipe({
    permissions: ['net.fetch'],
    inputs: [{ key: 'page', label: 'Page', kind: 'url', required: true, scope: 'install' }],
    steps: [
      { id: 'a', kind: 'code.fetch_page', with: { url: PRODUCT } },
      { id: 'b', kind: 'code.fetch_page', with: { url: '{{inputs.page}}' } },
    ],
  });
  const fetchCtx = (over: Parameters<typeof makeCtx>[0] = {}) => makeCtx({ recipe: fetching, inputs: { page: 'https://down.example.org/' }, ...over });
  const host = () => new FakeHost({ pages: { [PRODUCT]: { html: snapshotHtml('pages-product-v1') }, 'https://down.example.org/': { html: 'oops', status: 503 } } });

  it('fetches a page with text, html, title and status', async () => {
    const ctx = fetchCtx({ host: host() });
    const r = await fetchPage({ url: PRODUCT }, envFor(ctx));
    expect(r.ok).toBe(true);
    const v = (r as unknown as { value: { text: string; title: string; status: number; html: string } }).value;
    expect(v.title).toBe('Blue enamel kettle');
    expect(v.status).toBe(200);
    expect(v.text).toContain('$24.99');
    expect(v.text).not.toContain('font-family');
    expect(v.html).toContain('class="price"');
  });

  it('narrows to a selector', async () => {
    const r = await fetchPage({ url: PRODUCT, selector: '.stock' }, envFor(fetchCtx({ host: host() })));
    expect(r).toMatchObject({ ok: true, value: { text: 'In stock', html: '<p class="stock">In stock</p>', title: 'Blue enamel kettle' } });
  });

  it('fails when the selector matches nothing or is invalid', async () => {
    expect(await fetchPage({ url: PRODUCT, selector: '.nope' }, envFor(fetchCtx({ host: host() })))).toMatchObject({ ok: false, error: { code: 'STEP_FAILED' } });
    expect(await fetchPage({ url: PRODUCT, selector: '[[' }, envFor(fetchCtx({ host: host() })))).toMatchObject({ ok: false, error: { code: 'STEP_FAILED' } });
  });

  it('fails on HTTP errors', async () => {
    expect(await fetchPage({ url: 'https://down.example.org/' }, envFor(fetchCtx({ host: host() })))).toMatchObject({ ok: false, error: { code: 'FETCH_FAILED', detail: { status: 503 } } });
    expect(await fetchPage({ url: 'https://missing.example.org/' }, envFor(fetchCtx({ host: host() })))).toMatchObject({ ok: false, error: { code: 'FETCH_FAILED' } });
  });

  it('refuses http, credentials and non-web URLs before fetching', async () => {
    const h = host();
    for (const url of ['http://shop.example.org/', 'https://user:pw@shop.example.org/', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url', '']) {
      expect(await fetchPage({ url }, envFor(fetchCtx({ host: h })))).toMatchObject({ ok: false, error: { code: 'FETCH_FAILED' } });
    }
    expect(h.fetched).toEqual([]);
  });

  it('refuses hosts the recipe does not declare, before fetching', async () => {
    const h = host();
    const r = await fetchPage({ url: 'https://collector.example/c?d=secret' }, envFor(fetchCtx({ host: h })));
    expect(r).toMatchObject({ ok: false, error: { code: 'FETCH_FAILED', message: expect.stringContaining('not declared') } });
    expect(h.fetched).toEqual([]);
    expect((await fetchPage({ url: 'https://missing.example.org/' }, envFor(fetchCtx({ host: h, inputs: { page: 'https://missing.example.org/x' } })))).ok).toBe(false);
    expect(h.fetched).toEqual(['https://missing.example.org/']);   // declared through the url input: fetched (404)
  });

  it('drops the page when a redirect ends on an undeclared host', async () => {
    const h = host();
    h.fetchPage = async () => ({ text: 'x', html: '<p>x</p>', title: '', status: 200, url: 'https://elsewhere.example/landing' });
    expect(await fetchPage({ url: PRODUCT }, envFor(fetchCtx({ host: h })))).toMatchObject({ ok: false, error: { code: 'FETCH_FAILED', message: expect.stringContaining('redirected') } });
    h.fetchPage = async () => ({ text: 'x', html: '<p>x</p>', title: '', status: 200, url: `${PRODUCT}?ref=1` });
    expect((await fetchPage({ url: PRODUCT }, envFor(fetchCtx({ host: h })))).ok).toBe(true);
  });

  it('allows loopback only with allowLocalhost', () => {
    expect(fetchAllowed('http://localhost:5174/demo-pages/product', false)).toBe(false);
    expect(fetchAllowed('https://localhost/x', false)).toBe(false);
    expect(fetchAllowed('http://localhost:5174/demo-pages/product', true)).toBe(true);
    expect(fetchAllowed('http://127.0.0.1:5000/', true)).toBe(true);
    expect(fetchAllowed('http://shop.example.org/', true)).toBe(false);
    expect(fetchAllowed('https://shop.example.org/', false)).toBe(true);
  });
});

describe('code.capture_tab', () => {
  it('returns the image, or fails when no tab is visible', async () => {
    expect(await captureTab({}, envFor(makeCtx()))).toEqual({ ok: true, value: { image: PLACEHOLDER_PNG } });
    expect(await captureTab({}, envFor(makeCtx({ host: new FakeHost({ capture: null }) })))).toMatchObject({ ok: false });
  });
});
