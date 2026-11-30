// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { canonicalJson, contentHash } from '../src/index';
import shopReorder from './fixtures/shop-reorder.json';

it('a browser-like environment produces the same hash as node:crypto', async () => {
  expect(typeof window).toBe('object');
  expect(await contentHash(shopReorder)).toBe(createHash('sha256').update(canonicalJson(shopReorder), 'utf8').digest('hex'));
});
