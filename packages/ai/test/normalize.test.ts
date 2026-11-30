import { describe, expect, it } from 'vitest';
import { groundDate, groundNumber, groundString, normText, readDates, readNumbers } from '../src/index';

describe('normText', () => {
  it('lowercases, strips punctuation and symbols, collapses whitespace', () => {
    expect(normText('  Blue   KETTLE!\n(Large) — €24.99 ')).toBe('blue kettle large 24 99');
    expect(normText('ＡＢＣ')).toBe('abc');
  });
});

describe('groundString', () => {
  const src = 'Order #A-1029 — Blue Kettle (1.7 L), shipped to Jane Doe on Friday.';
  it.each([
    ['blue kettle', true],
    ['Blue  Kettle (1.7 L)', true],
    ['JANE DOE', true],
    ['a-1029', true],
    ['', true],
    ['red kettle', false],
    ['John Doe', false],
  ])('%j → %s', (v, want) => expect(groundString(v, src)).toBe(want));

  it('passes long values when ≥ 80% of their tokens appear in the source', () => {
    const source = 'The meeting about the quarterly budget review is moved to Thursday afternoon in room four.';
    expect(groundString('meeting about the quarterly budget review moved to Thursday afternoon room', source)).toBe(true);
    expect(groundString('meeting about the yearly sales forecast moved to Monday morning room seven', source)).toBe(false);
  });
});

describe('readNumbers / groundNumber', () => {
  it.each([
    '1,234.50', '1.234,50', '1 234,50', '1 234,50', '1 234.50', '1234.5', '1234,50', 'Total: €1.234,50 incl. VAT',
  ])('%j grounds 1234.5', (src) => expect(groundNumber(1234.5, src)).toBe(true));

  it.each([
    ['1,234,567.89', 1234567.89],
    ['1.234.567,89', 1234567.89],
    ['12 345 678', 12345678],
    ['24.99', 24.99],
    ['24,99 €', 24.99],
    ['Now 24.99.', 24.99],
    ['-3.5 °C', -3.5],
    ['qty 2 3', 3],
    ['v1.2.3', 2],
    ['0.005', 0.005],
  ])('%j contains %d', (src, n) => expect(groundNumber(n, src)).toBe(true));

  it('reads ambiguous single separators both ways', () => {
    expect(readNumbers('1,234')).toEqual([1234, 1.234]);
    expect(readNumbers('1.234')).toEqual([1234, 1.234]);
  });

  it('reads space-separated small numbers separately', () => {
    expect(readNumbers('qty 2 3 items')).toEqual([2, 3]);
  });

  it('does not treat digits inside words or date parts as negative', () => {
    expect(readNumbers('SKU-42 on 2026-05-03')).toEqual([42, 2026, 5, 3]);
  });

  it.each([
    [1234.5, 'Total 1,243.50'],
    [24.99, 'Was 29.99, now 24.49'],
    [100, 'no numbers here'],
    [5, '-'],
  ])('%d is not grounded in %j', (n, src) => expect(groundNumber(n, src)).toBe(false));

  it('allows a 0.005 tolerance', () => {
    expect(groundNumber(24.994, 'Price 24.99')).toBe(true);
    expect(groundNumber(24.996, 'Price 24.99')).toBe(false);
  });
});

describe('readDates / groundDate', () => {
  it.each([
    ['ISO', 'Due 2026-03-05.'],
    ['DD/MM/YYYY', 'Due 05/03/2026'],
    ['MM/DD/YYYY', 'Due 03/05/2026'],
    ['D Month YYYY', 'Due 5 March 2026'],
    ['Month D, YYYY', 'Due March 5, 2026'],
    ['abbreviated month', 'Due 5 Mar 2026'],
    ['ordinal', 'Due March 5th, 2026'],
    ['dotted', 'Fällig 05.03.2026'],
  ])('%s grounds 2026-03-05', (_, src) => expect(groundDate('2026-03-05', src)).toBe(true));

  it('tries both day/month orders', () => {
    expect([...readDates('04/07/2026')].sort()).toEqual(['2026-04-07', '2026-07-04']);
    expect([...readDates('25/12/2026')]).toEqual(['2026-12-25']);
  });

  it.each([
    ['2026-03-06', 'Due 2026-03-05'],
    ['2026-03-05', 'Due 5 March 2025'],
    ['2026-02-30', '30/02/2026'],
    ['2026-03-05', 'Due Smarch 5, 2026'],
    ['05/03/2026', '05/03/2026'],
  ])('%s is not grounded in %j', (v, src) => expect(groundDate(v, src)).toBe(false));
});
