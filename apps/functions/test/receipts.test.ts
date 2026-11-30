// Regression: one reportRun receipt can't carry unbounded level counts (rank's local share).
import { describe, expect, it } from 'vitest';
import { boundedLevels, MAX_LEVEL_CALLS_PER_RUN } from '../src/receipts';

describe('boundedLevels', () => {
  it('keeps normal receipts as they are', () => {
    expect(boundedLevels({ L0: 2, L1: 1, L2: 0 })).toEqual({ L0: 2, L1: 1, L2: 0 });
    expect(boundedLevels({ L0: 50, L1: 0, L2: 0 })).toEqual({ L0: 50, L1: 0, L2: 0 });
  });

  it('scales an oversized receipt down to the cap, keeping proportions', () => {
    const huge = boundedLevels({ L0: 1e9, L1: 0, L2: 1e9 });
    expect(huge).toEqual({ L0: 25, L1: 0, L2: 25 });
    const odd = boundedLevels({ L0: 70, L1: 20, L2: 10 });
    expect(odd.L0 + odd.L1 + odd.L2).toBeLessThanOrEqual(MAX_LEVEL_CALLS_PER_RUN);
    expect(odd).toEqual({ L0: 35, L1: 10, L2: 5 });
  });
});
