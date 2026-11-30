// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_DEMO_PAGE_NAMES, DEFAULT_DEMO_PAGE_STATE, isDemoPageName, MAX_NEW_POSTS, mergeDemoPageState, render, type DemoPageState,
} from '../server/pages';
import { createDemoPagesHandler, stateCors } from '../server/plugin';

const state = (over: Partial<DemoPageState> = {}): DemoPageState => ({ ...DEFAULT_DEMO_PAGE_STATE, ...over });

describe('render', () => {
  it.each(ALL_DEMO_PAGE_NAMES.flatMap((p) => [[p, 'v1'], [p, 'v2']] as const))('%s %s is a full, stable HTML document', (page, layout) => {
    const html = render(page, state({ layout }));
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('</html>');
    expect(render(page, state({ layout }))).toBe(html);
  });

  it('v1 and v2 differ for every page', () => {
    for (const p of ALL_DEMO_PAGE_NAMES) expect(render(p, state({ layout: 'v1' }))).not.toBe(render(p, state({ layout: 'v2' })));
  });

  it('product shows price and stock per layout', () => {
    const v1 = render('product', state({ price: 19.5, inStock: true }));
    expect(v1).toContain('<p class="price" itemprop="price" content="19.50">$19.50</p>');
    expect(v1).toContain('<p class="stock">In stock</p>');
    expect(render('product', state({ inStock: false }))).toContain('Out of stock');
    const v2 = render('product', state({ layout: 'v2', price: 19.5, inStock: false }));
    expect(v2).toContain('<span class="amount">$19.50</span>');
    expect(v2).toContain('Sold out');
    expect(v2).not.toContain('class="price"');
  });

  it('results reflects resultsPosted', () => {
    expect(render('results', state())).toContain('have not been posted yet');
    expect(render('results', state({ resultsPosted: true }))).toContain('are now posted');
    expect(render('results', state({ layout: 'v2', resultsPosted: true }))).toContain('results are out');
  });

  it('bill and article carry the facts recipes extract', () => {
    for (const layout of ['v1', 'v2'] as const) {
      expect(render('bill', state({ layout }))).toContain('$86.40');
      expect(render('article', state({ layout }))).toContain('How small gardens cool city streets');
    }
  });
});

// What the posts watcher reads: each post is a child of one list, with a heading link (lists.ts readPost).
function posts(html: string, list: string, item: string): { title: string; href: string }[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const lists = doc.querySelectorAll(list);
  expect(lists.length).toBe(1);
  return Array.from(lists[0]!.children).filter((el) => el.matches(item)).map((el) => {
    const a = el.querySelector('h2 a[href], h3 a[href]')!;
    return { title: a.textContent!.trim(), href: a.getAttribute('href')! };
  });
}

describe('notices page', () => {
  const v1 = (n = 0) => posts(render('notices', state({ newPosts: n })), 'ul.notice-list', 'li.notice');
  const v2 = (n = 0) => posts(render('notices', state({ layout: 'v2', newPosts: n })), 'div.board', 'article.card');

  it('lists posts with distinct web links and the same posts in both layouts', () => {
    expect(v1().length).toBeGreaterThanOrEqual(8);
    expect(new Set(v1().map((p) => p.href)).size).toBe(v1().length);
    for (const p of v1()) expect(p.href).toMatch(/^\/demo-pages\/notices\?post=n-\d+$/);
    expect(v2()).toEqual(v1());
    expect(render('notices', state({ layout: 'v2' }))).not.toContain('notice-list');
  });

  it('each post link opens that notice on its own page (only once it is on the board); anything else is the board', () => {
    const page = (post: string, n = 5) => new DOMParser().parseFromString(render('notices', state({ newPosts: n }), post), 'text/html');
    const snow = page('n-110');
    expect(snow.querySelector('h1')!.textContent).toBe('Snow day plan for the winter term');
    expect(snow.querySelector('article')!.textContent).toContain('The decision is made by 6 am');
    expect(snow.querySelector('ul.notice-list')).toBeNull();
    expect(page('n-108').querySelector('article')!.textContent).toContain('Questions about this notice go to the Library office');
    expect(page('n-110', 0).querySelector('ul.notice-list')).not.toBeNull();
    expect(page('nope').querySelector('ul.notice-list')).not.toBeNull();
    expect(createDemoPagesHandler(state({ newPosts: 2 })).handle('GET', '/notices', '', 'n-110').body).toContain('<h1>Snow day plan');
  });

  it('newPosts adds posts on top, newest first, keeping the earlier ones', () => {
    const base = v1();
    const one = v1(1);
    const two = v1(2);
    expect(one.slice(1)).toEqual(base);
    expect(two.slice(1)).toEqual(one);
    expect(v1(MAX_NEW_POSTS)).toHaveLength(base.length + MAX_NEW_POSTS);
    expect(v2(2)).toEqual(two);
  });
});

describe('longread page', () => {
  it('is long, with section headings, numbers and quotes, in both layouts', () => {
    for (const layout of ['v1', 'v2'] as const) {
      const doc = new DOMParser().parseFromString(render('longread', state({ layout })), 'text/html');
      const text = Array.from(doc.querySelectorAll('p')).map((p) => p.textContent).join('\n\n');
      // About 3 Nano parts at ~10,500 characters each (apps/web items/article/parts.ts).
      expect(text.length).toBeGreaterThan(18_000);
      expect(doc.querySelectorAll(layout === 'v1' ? 'article h2' : '.story__body h3').length).toBeGreaterThanOrEqual(8);
      expect(text).toContain('4.6 million dollars');
      expect(text).toContain('"A year ago this was a ditch,"');
    }
  });
});

describe('demo media', () => {
  it.each(['receipt-mossgate-cafe.png', 'bill-riverbend-water.png'])('%s is a PNG that Once does not need to shrink', (file) => {
    const b = readFileSync(resolve('public/media', file)); // vitest runs from the package folder
    expect(b.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    // MAX_EDGE in apps/web items/docs/photo.ts.
    expect(Math.max(b.readUInt32BE(16), b.readUInt32BE(20))).toBeLessThanOrEqual(1280);
  });
});

describe('mergeDemoPageState', () => {
  it('merges valid keys and rounds price', () => {
    expect(mergeDemoPageState(state(), { layout: 'v2', price: 12.345, inStock: false })).toEqual({
      ok: true, state: { layout: 'v2', resultsPosted: false, price: 12.35, inStock: false, newPosts: 0 },
    });
  });
  it.each([0, 2, MAX_NEW_POSTS])('accepts newPosts %d', (n) => {
    expect(mergeDemoPageState(state(), { newPosts: n })).toEqual({ ok: true, state: state({ newPosts: n }) });
  });
  it.each([null, [], 'x', { layout: 'v3' }, { price: -1 }, { price: Number.NaN }, { inStock: 'yes' }, { other: 1 },
    { newPosts: -1 }, { newPosts: MAX_NEW_POSTS + 1 }, { newPosts: 1.5 }, { newPosts: '2' }])('rejects %j', (bad) => {
    expect(mergeDemoPageState(state(), bad).ok).toBe(false);
  });
});

describe('demo pages handler', () => {
  it('serves pages and switches state', () => {
    const h = createDemoPagesHandler();
    const first = h.handle('GET', '/product');
    expect(first.status).toBe(200);
    expect(first.contentType).toContain('text/html');
    expect(first.body).toContain('$24.99');

    const post = h.handle('POST', '/__state', JSON.stringify({ layout: 'v2', price: 18 }));
    expect(post.status).toBe(200);
    expect(JSON.parse(post.body)).toMatchObject({ layout: 'v2', price: 18 });
    expect(h.handle('GET', '/product/').body).toContain('<span class="amount">$18.00</span>');
    expect(JSON.parse(h.handle('GET', '/__state').body)).toEqual(h.state());

    expect(JSON.parse(h.handle('POST', '/__state', '{"reset":true}').body)).toEqual(DEFAULT_DEMO_PAGE_STATE);
  });

  it('serves the video pages and adds notices, and reset clears them', () => {
    const h = createDemoPagesHandler();
    expect(isDemoPageName('notices') && isDemoPageName('longread')).toBe(true);
    expect(h.handle('GET', '/longread').status).toBe(200);
    expect(h.handle('GET', '/notices').body).not.toContain('n-109');
    expect(h.handle('POST', '/__state', '{"newPosts":2}').status).toBe(200);
    expect(h.handle('GET', '/notices').body).toContain('n-110');
    expect(h.handle('POST', '/__state', '{"newPosts":9}').status).toBe(400);
    expect(h.state().newPosts).toBe(2);
    h.handle('POST', '/__state', '{"reset":true}');
    expect(h.state().newPosts).toBe(0);
  });

  it('answers the CORS preflight for the state endpoint', () => {
    expect(createDemoPagesHandler().handle('OPTIONS', '/__state')).toMatchObject({ status: 204, body: '' });
  });

  it('rejects bad input without changing state', () => {
    expect(createDemoPagesHandler().handle('OPTIONS', '/product').status).toBe(405);
    const h = createDemoPagesHandler();
    expect(h.handle('POST', '/__state', 'not json').status).toBe(400);
    expect(h.handle('POST', '/__state', '{"layout":"v9"}').status).toBe(400);
    expect(h.handle('GET', '/nope').status).toBe(404);
    expect(h.handle('POST', '/product').status).toBe(405);
    expect(h.state()).toEqual(DEFAULT_DEMO_PAGE_STATE);
  });
});

describe('stateCors', () => {
  it.each(['http://localhost:5173', 'http://127.0.0.1:5174', 'http://localhost'])('allows the local page %s', (origin) => {
    expect(stateCors(origin)).toMatchObject({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
  });
  it.each([undefined, 'null', 'https://localhost:5173', 'http://localhost.evil.example', 'http://192.168.1.4:5173', 'https://once.example'])(
    'gives %s no CORS access', (origin) => {
      expect(stateCors(origin)).toEqual({ Vary: 'Origin' });
    },
  );
});
