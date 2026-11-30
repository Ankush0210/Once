import { describe, expect, it } from 'vitest';
import { DOM_SNAPSHOTS, SNAPSHOT_NAMES, snapshotForUrl, snapshotHtml } from './index';

describe('dom snapshots', () => {
  it('loads every snapshot in both layouts', () => {
    expect(SNAPSHOT_NAMES.length).toBeGreaterThanOrEqual(30);
    for (const name of SNAPSHOT_NAMES) {
      expect(snapshotHtml(name)).toMatch(/^<!doctype html>/);
      const twin = name.endsWith('-v1') ? name.replace(/-v1$/, '-v2') : name.replace(/-v2$/, '-v1');
      expect(DOM_SNAPSHOTS[twin], twin).toBeDefined();
    }
  });

  it('parses in the DOM with the expected targets', () => {
    const doc = new DOMParser().parseFromString(snapshotHtml('shop-product-v1'), 'text/html');
    expect(doc.querySelector('[data-testid="add-to-cart"]')?.textContent?.trim()).toBe('Add to cart');
    const v2 = new DOMParser().parseFromString(snapshotHtml('shop-product-v2'), 'text/html');
    expect(v2.querySelector('[data-testid]')).toBeNull();
    expect([...v2.querySelectorAll('button')].map((b) => b.textContent)).toContain('Add to basket');
  });

  it('maps URLs to snapshots', () => {
    expect(snapshotForUrl('http://localhost:5174/demo/shop/search?q=coffee', 'v2')?.name).toBe('shop-results-v2');
    expect(snapshotForUrl('/demo/portal/statements/', 'v1')?.name).toBe('portal-statements-v1');
    expect(snapshotForUrl('http://localhost:5174/demo-pages/product', 'v1')?.name).toBe('pages-product-v1');
    expect(snapshotForUrl('https://elsewhere.example/demo/shop', 'v1')).toBeUndefined();
    expect(() => snapshotHtml('nope')).toThrow();
  });
});
