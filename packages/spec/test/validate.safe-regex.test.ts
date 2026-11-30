import { describe, expect, it } from 'vitest';
import { MAX_REGEX_LENGTH, safeRegex } from '../src/index';

describe('safeRegex', () => {
  it.each([
    '\\d+(?:\\.\\d{2})?',
    '(?:in stock|available)',
    'price: (\\d+)',
    '[a+]+',              // quantifier chars inside a class are literal
    '(ab){2}c+',          // fixed repeat of a group without inner repetition
    '(a+)?',              // optional, not repeated
    '(?<year>\\d{4})-(\\d{2})',
    '\\(a+\\)+',          // escaped parens are not groups
    '(a|b)+',
    '[\\]]+x*',
  ])('accepts %s', (p) => {
    const r = safeRegex(p);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toBeInstanceOf(RegExp);
  });

  it.each([
    ['(a+)+$', /nested/],
    ['(a*)*', /nested/],
    ['(?:\\d+,)*x', /nested/],
    ['((ab)+c)+', /nested/],
    ['(a+){2,}', /nested/],
    ['(a{1,5})+', /nested/],
    ['(\\w+)\\s\\1', /backreference/],
    ['(?<w>a)\\k<w>', /backreference/],
    ['(unclosed', /compile/],
    ['a{2,1}', /compile/],
    ['x'.repeat(MAX_REGEX_LENGTH + 1), /longer/],
  ])('rejects %s', (p, why) => {
    const r = safeRegex(p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(why);
  });

  it('applies flags and rejects bad ones', () => {
    const r = safeRegex('abc', 'i');
    expect(r.ok && r.value.test('ABC')).toBe(true);
    expect(safeRegex('abc', 'q').ok).toBe(false);
  });

  it('accepts exactly 200 chars', () => {
    expect(safeRegex('x'.repeat(MAX_REGEX_LENGTH)).ok).toBe(true);
  });
});
