// Card C12: demoPage HTML per page × layout matches the shared demo-page snapshots (the same renderer
// the local Vite middleware uses), the state in demo/state changes the pages, and the demo key check.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DEMO_PAGE_STATE, DEMO_PAGE_NAMES } from '../../demo-apps/server/pages';
import { demoKeyMatches, demoPageResponse, LOCAL_DEMO_KEY, storedDemoState } from '../src/demo';

const snapshot = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../packages/runtime/src/testing/dom-snapshots/${name}.html`, import.meta.url)), 'utf8');

describe('demoPageResponse', () => {
  for (const layout of ['v1', 'v2'] as const) {
    for (const page of DEMO_PAGE_NAMES) {
      it(`renders ${page} in ${layout} like the snapshot`, () => {
        const r = demoPageResponse('GET', `/demo-pages/${page}`, { ...DEFAULT_DEMO_PAGE_STATE, layout });
        expect(r).toMatchObject({ status: 200, contentType: 'text/html; charset=utf-8' });
        expect(r.body).toBe(snapshot(`pages-${page}-${layout}`));
      });
    }
  }

  it('serves the same page on the function URL path and with a trailing slash', () => {
    const viaHosting = demoPageResponse('GET', '/demo-pages/product', DEFAULT_DEMO_PAGE_STATE).body;
    expect(demoPageResponse('GET', '/product', DEFAULT_DEMO_PAGE_STATE).body).toBe(viaHosting);
    expect(demoPageResponse('HEAD', '/demo-pages/product/', DEFAULT_DEMO_PAGE_STATE).body).toBe(viaHosting);
  });

  it('reflects the stored state', () => {
    const state = { ...DEFAULT_DEMO_PAGE_STATE, price: 17.5, inStock: false, resultsPosted: true };
    expect(demoPageResponse('GET', '/demo-pages/product', state).body).toContain('17.50');
    expect(demoPageResponse('GET', '/demo-pages/product', state).body).not.toBe(demoPageResponse('GET', '/demo-pages/product', DEFAULT_DEMO_PAGE_STATE).body);
    expect(demoPageResponse('GET', '/demo-pages/results', state).body).not.toBe(demoPageResponse('GET', '/demo-pages/results', DEFAULT_DEMO_PAGE_STATE).body);
  });

  it('404s unknown pages (including the local-only __state path) and 405s writes', () => {
    expect(demoPageResponse('GET', '/demo-pages/admin', DEFAULT_DEMO_PAGE_STATE).status).toBe(404);
    expect(demoPageResponse('GET', '/demo-pages/__state', DEFAULT_DEMO_PAGE_STATE).status).toBe(404);
    expect(demoPageResponse('GET', '/demo-pages', DEFAULT_DEMO_PAGE_STATE).status).toBe(404);
    expect(demoPageResponse('POST', '/demo-pages/results', DEFAULT_DEMO_PAGE_STATE).status).toBe(405);
  });
});

describe('storedDemoState', () => {
  it('renders the defaults for a missing or malformed doc', () => {
    expect(storedDemoState(undefined)).toEqual(DEFAULT_DEMO_PAGE_STATE);
    expect(storedDemoState({ layout: 'v9', price: -1 })).toEqual(DEFAULT_DEMO_PAGE_STATE);
  });

  it('keeps known fields and drops the rest (updatedAt and so on)', () => {
    expect(storedDemoState({ layout: 'v2', price: 9.99, updatedAt: 123, extra: true }))
      .toEqual({ ...DEFAULT_DEMO_PAGE_STATE, layout: 'v2', price: 9.99 });
  });

  it('keeps newPosts, so the hosted notices page shows the posts demoControl added', () => {
    const state = storedDemoState({ newPosts: 2 });
    expect(state).toEqual({ ...DEFAULT_DEMO_PAGE_STATE, newPosts: 2 });
    expect(demoPageResponse('GET', '/demo-pages/notices', state).body)
      .not.toBe(demoPageResponse('GET', '/demo-pages/notices', DEFAULT_DEMO_PAGE_STATE).body);
  });
});

describe('demoKeyMatches', () => {
  it('needs the configured key', () => {
    expect(demoKeyMatches('s3cret-demo', 's3cret-demo')).toBe(true);
    expect(demoKeyMatches('wrong', 's3cret-demo')).toBe(false);
    expect(demoKeyMatches(undefined, 's3cret-demo')).toBe(false);
    expect(demoKeyMatches('', 's3cret-demo')).toBe(false);
  });

  it('is closed when no key is configured outside the emulator', () => {
    expect(process.env.FUNCTIONS_EMULATOR).toBeUndefined();
    expect(process.env.ONCE_DEMO_KEY).toBeUndefined();
    expect(demoKeyMatches(LOCAL_DEMO_KEY)).toBe(false);
  });
});
