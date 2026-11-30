import { describe, expect, it } from 'vitest';
import { applyRules, htmlText, parseHtml } from '@once/runtime';
import { DEMO_ORIGIN, FakeTabDriver } from '@once/runtime/testing';
import { RuleSchema, type Binding } from '@once/spec';
import {
  buildConfigurePrompt, DEFAULT_MATCH_WORDS, fieldItems, negatedMatch, ruleFor, ruleSelector, targetItems, targetLocator, testFieldRule, testTarget, withPrevious,
} from '../src/index';
import { priceRecipe, shopRecipe } from './helpers';

const field = (parse: 'price' | 'text' | 'date' | 'present' | 'match' | 'number', required = true) => ({ name: 'x', description: 'x', parse, required });

describe('ruleSelector / ruleFor', () => {
  it('reads the same element back with applyRules, using nth for repeated selectors', () => {
    const html = '<html><body><ul><li class="row">$1.00</li><li class="row">$2.50</li></ul><p>Due 2026-05-03</p></body></html>';
    const doc = parseHtml(html);
    const second = doc.querySelectorAll('li')[1]!;
    const rule = ruleFor(field('price'), second)!;
    expect(RuleSchema.safeParse(rule).success).toBe(true);
    expect(applyRules(html, [rule], parseHtml)).toEqual({ ok: true, value: { x: 2.5 } });
    expect(ruleSelector(doc.querySelector('p')!)).not.toBeNull();
  });

  it('adds default match words for match fields only', () => {
    const doc = parseHtml('<p class="stock">In stock</p>');
    expect(ruleFor(field('match'), doc.querySelector('p')!)?.match).toEqual(DEFAULT_MATCH_WORDS);
    expect(ruleFor(field('text'), doc.querySelector('p')!)?.match).toBeUndefined();
  });

  it('regression: default match words never read a negated stock line as in stock', () => {
    // Rules match by substring (LLD §4.5), so no default word may sit inside a common negation.
    expect(DEFAULT_MATCH_WORDS).not.toContain('available');
    const reads = (text: string) => {
      const html = `<html><body><p class="stock">${text}</p></body></html>`;
      const rule = ruleFor(field('match'), parseHtml(html).querySelector('p')!)!;
      const r = applyRules(html, [rule], parseHtml);
      return r.ok ? r.value.x : r.error.message;
    };
    for (const yes of ['In stock', 'Only 2 left in stock', 'Available now']) expect(reads(yes), yes).toBe(true);
    for (const no of ['Currently unavailable', 'Not available', 'Out of stock', 'Sold out', 'No longer available'])
      expect(reads(no), no).toBe(false);
  });

  it('negatedMatch finds negations as whole phrases', () => {
    for (const t of ['Currently unavailable', 'NOT in stock', 'not available', 'Out of stock', 'Sold out', 'no longer available']) expect(negatedMatch(t), t).toBe(true);
    for (const t of ['In stock', 'Available now', 'Ships today', 'Sold outside the EU? No.']) expect(negatedMatch(t), t).toBe(false);
  });

  it('a many target drops nth', () => {
    expect(targetLocator({ css: 'a.result', nth: 2, role: 'link' }, true)).toEqual({ css: 'a.result', role: 'link' });
    expect(targetLocator({ css: 'a.result', nth: 2 }, false)).toEqual({ css: 'a.result', nth: 2 });
  });

  it('withPrevious keeps exactly one level', () => {
    const base = { recipeId: 'r', recipeVersion: '1.0.0', bindingId: 'b', url: 'u', createdAt: 1, createdBy: 'L1', tested: { at: 1, pageHash: 'h' }, status: 'ok', staleCount: 0 } as Binding;
    const a = withPrevious({ ...base, url: 'a' }, { ...base, url: 'old', previous: { ...base, url: 'older' } });
    expect(a.previous).toEqual({ ...base, url: 'old' });
  });
});

describe('testFieldRule', () => {
  const html = '<html><body><p id="p">$24.99</p><p id="d">Due 3 May 2026</p><p id="t">Acme Power</p></body></html>';
  const page = { html, doc: parseHtml(html), text: htmlText(html) };
  it('checks parse and grounding per kind', () => {
    expect(testFieldRule(page, { field: 'x', from: { css: '#p' }, parse: 'price' }, field('price'))).toEqual({ ok: true, value: 24.99 });
    expect(testFieldRule(page, { field: 'x', from: { css: '#d' }, parse: 'date' }, field('date'))).toEqual({ ok: true, value: '2026-05-03' });
    expect(testFieldRule(page, { field: 'x', from: { css: '#t' }, parse: 'text' }, field('text'))).toEqual({ ok: true, value: 'Acme Power' });
    expect(testFieldRule(page, { field: 'x', from: { css: '#t' }, parse: 'price' }, field('price')).ok).toBe(false);
    expect(testFieldRule(page, { field: 'x', from: { css: '#missing' }, parse: 'present' }, field('present')).ok).toBe(false);
    expect(testFieldRule(page, { field: 'x', from: { css: '#missing' }, parse: 'present' }, field('present', false)).ok).toBe(true);
  });

  it('regression: a match rule never reads a negated line as yes', () => {
    const neg = '<html><body><p id="a">Currently unavailable</p><p id="b">Not in stock</p><p id="c">In stock</p><p id="d">Unavailable now</p></body></html>';
    const p = { html: neg, doc: parseHtml(neg), text: htmlText(neg) };
    const rule = (css: string, match: string[]) => ({ field: 'x', from: { css }, parse: 'match' as const, match });
    expect(testFieldRule(p, rule('#a', ['in stock', 'available']), field('match'))).toEqual({ ok: true, value: false });
    expect(testFieldRule(p, rule('#b', DEFAULT_MATCH_WORDS), field('match'))).toEqual({ ok: true, value: false });
    expect(testFieldRule(p, rule('#a', DEFAULT_MATCH_WORDS), field('match'))).toEqual({ ok: true, value: false });
    expect(testFieldRule(p, rule('#c', DEFAULT_MATCH_WORDS), field('match'))).toEqual({ ok: true, value: true });
    expect(testFieldRule(p, rule('#d', DEFAULT_MATCH_WORDS), field('match'))).toEqual({ ok: true, value: false });
  });
});

describe('testTarget', () => {
  it('needs the right role, no commit control for a non-commit target, and exactly one match', async () => {
    const tabs = new FakeTabDriver({ layout: 'v1' });
    const { tabId } = await tabs.open(`${DEMO_ORIGIN}/demo/shop/product/kettle`, { background: true });
    const o = await tabs.outline(tabId, 'interactive');
    const pick = (name: string) => tabs.fingerprintOf(tabId, o.candidates.find((c) => c.name === name)!.cid);
    const add = await pick('Add to cart');
    const del = await pick('Delete account');
    const target = { description: 'Add', role: 'button' as const, binding: 'shop' };
    expect(await testTarget(tabs, tabId, target, add)).toBeNull();
    expect(await testTarget(tabs, tabId, { ...target, role: 'searchbox' }, add)).toBe('is a button, expected searchbox');
    expect(await testTarget(tabs, tabId, target, del)).toBe('"Delete account" looks like a commit control');
    expect(await testTarget(tabs, tabId, { ...target, commit: true }, del)).toBeNull();
    expect(await testTarget(tabs, tabId, target, add, ['add to cart'])).toBe('"Add to cart" looks like a commit control');   // Remote Config word
    expect(await testTarget(tabs, tabId, target, { ...add, locator: { css: 'button' } })).toMatch(/matches \d+ elements/);
    expect(await testTarget(tabs, tabId, { ...target, many: true }, { ...add, locator: { css: 'button' } })).toBeNull();
    expect(await testTarget(tabs, tabId, { ...target, many: true }, { ...add, locator: { css: '.nothing' } })).toBe('the locator matches nothing');
  });
});

describe('prompts', () => {
  it('lists fields with their parse and targets with role and previous look', () => {
    const fields = priceRecipe().setup!.bindings[0]!.fields!;
    expect(fieldItems(fields)).toEqual([
      { key: 'price', description: 'current selling price', parse: 'price' },
      { key: 'inStock', description: 'whether the item can be bought now', parse: 'match' },
    ]);
    const prev = { role: 'button' as const, name: 'Add to cart', text: 'Add to cart', tag: 'button', near: 'Blue kettle', region: 'main' as const };
    const items = targetItems(shopRecipe(), ['addToCart'], { addToCart: prev });
    expect(items).toEqual([{ key: 'addToCart', description: 'The button that adds this product to the cart', role: 'button', previous: { name: 'Add to cart', role: 'button', near: 'Blue kettle' } }]);
    const p = buildConfigurePrompt(items, { url: 'http://localhost:5174/demo/shop', title: 'Shop', candidates: [] }, ['addToCart: not found']);
    expect(p.text).toContain('addToCart — The button that adds this product to the cart — role button');
    expect(p.text).toContain('Earlier picks failed: addToCart: not found');
  });
});
