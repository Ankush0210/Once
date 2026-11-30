import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildSnapshots } from '../src/snapshots';

const DIR = fileURLToPath(new URL('../../../packages/runtime/src/testing/dom-snapshots/', import.meta.url));
const snaps = buildSnapshots();
const manifest = JSON.stringify(snaps.map((s) => s.meta), null, 2) + '\n';

if (process.env.UPDATE_DOM_SNAPSHOTS === '1') {
  mkdirSync(DIR, { recursive: true });
  for (const s of snaps) writeFileSync(DIR + s.meta.name + '.html', s.html);
  writeFileSync(DIR + 'manifest.json', manifest);
}

describe('dom snapshots', () => {
  it('covers every app page and demo page in both layouts', () => {
    const names = snaps.map((s) => s.meta.name);
    for (const n of ['shop-search', 'shop-results', 'shop-product', 'shop-cart', 'shop-checkout', 'mail-inbox', 'mail-message',
      'portal-tickets', 'portal-statements', 'portal-signin', 'pages-results', 'pages-product', 'pages-bill', 'pages-article']) {
      expect(names).toContain(`${n}-v1`);
      expect(names).toContain(`${n}-v2`);
    }
  });

  it('v2 has no data-testid; v1 key pages do', () => {
    for (const s of snaps.filter((x) => x.meta.layout === 'v2')) expect(s.html, s.meta.name).not.toContain('data-testid');
    for (const s of snaps.filter((x) => x.meta.layout === 'v1' && x.meta.app !== 'pages')) expect(s.html, s.meta.name).toContain('data-testid');
  });

  it('labels change between layouts', () => {
    const html = (n: string) => snaps.find((s) => s.meta.name === n)!.html;
    expect(html('shop-product-v1')).toContain('Add to cart');
    expect(html('shop-product-v2')).toContain('Add to basket');
    expect(html('shop-search-v1')).toContain('>Search</button>');
    expect(html('shop-search-v2')).toContain('>Find products</button>');
    expect(html('shop-checkout-v1')).toContain('Place order');
    expect(html('shop-checkout-v2')).toContain('Place order');
    expect(html('portal-signin-v1')).toContain('type="password"');
  });

  it('committed files match the generator (UPDATE_DOM_SNAPSHOTS=1 to regenerate)', () => {
    expect(readFileSync(DIR + 'manifest.json', 'utf8')).toBe(manifest);
    for (const s of snaps) {
      const file = DIR + s.meta.name + '.html';
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, 'utf8'), s.meta.name).toBe(s.html);
    }
  });
});
