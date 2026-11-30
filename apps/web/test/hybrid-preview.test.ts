// The consent's readable list is only a view of the exact text: every candidate line becomes a row, nothing is
// invented, and text that isn't candidate lines falls back to the raw view.
import { describe, expect, it } from 'vitest';
import { parseSendPreview } from '../src/hybrid/components/preview';

const TEXT = [
  'Page: Blue enamel kettle (localhost:5173)',
  'Candidates (id|role|name|region|near):',
  'c1|generic|$24.99|main|near:Blue enamel kettle In stock',
  'c2|generic|In stock|main|near:Blue enamel kettle $24.99',
  'c3|button|Add to cart|main|',
  'Earlier picks failed: price "$9" did not parse. Choose again.',
].join('\n');

describe('parseSendPreview', () => {
  it('reads the page line, each candidate and any other line', () => {
    const p = parseSendPreview(TEXT)!;
    expect(p.page).toBe('Blue enamel kettle (localhost:5173)');
    expect(p.lines.map((l) => [l.id, l.name, l.near])).toEqual([
      ['c1', '$24.99', 'Blue enamel kettle In stock'],
      ['c2', 'In stock', 'Blue enamel kettle $24.99'],
      ['c3', 'Add to cart', ''],
    ]);
    expect(p.other).toEqual(['Earlier picks failed: price "$9" did not parse. Choose again.']);
  });

  it('gives up (so the raw text shows) when there are no candidate lines', () => {
    expect(parseSendPreview('When I paste a bill, pull out the amount.')).toBeNull();
  });
});
