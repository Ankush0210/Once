import { describe, expect, it } from 'vitest';
import type { TestCase } from '@once/spec';
import { retestableCases } from '../src/retest-cases';

const data = (id: string, over: Partial<TestCase> = {}): TestCase => ({ id, name: id, kind: 'data', ...over } as TestCase);

describe('retestableCases', () => {
  it('keeps text data cases, with or without source text (inputs-only cases run from the step input template)', () => {
    const keep = [data('a', { source: { text: 'Price 5' } }), data('b', { inputs: { draft: 'Send it' } })];
    expect(retestableCases(keep).map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('drops act cases, file sources, $ inputs and arrays inside arrays', () => {
    const drop = [
      { id: 'x', name: 'x', kind: 'act' } as TestCase,
      data('h', { source: { htmlFile: 'p.html' } }), data('i', { source: { imageFile: 'p.png' } }),
      data('d', { inputs: { $baselineText: 'old' } }), data('n', { inputs: { rows: [[1, 2]] } as never }),
    ];
    expect(retestableCases(drop)).toEqual([]);
  });

  it('keeps at most 50', () => {
    expect(retestableCases(Array.from({ length: 60 }, (_, i) => data(`c${i}`)))).toHaveLength(50);
  });
});
