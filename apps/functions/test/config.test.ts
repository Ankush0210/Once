import { afterEach, describe, expect, it } from 'vitest';
import { serverConfig } from '../src/lib/config';

afterEach(() => {
  delete process.env.ONCE_PUBLISH_MIN_PASS_RATE;
});

describe('serverConfig', () => {
  it('reads the Remote Config template defaults (LLD §14.5)', () => {
    expect(serverConfig()).toEqual({ publishMinPassRate: 0.6, sellerMinVerifiedRuns: 5, minScheduleMinutes: 15, cloudModel: 'gemini-3.5-flash-lite' });
  });

  it('takes ONCE_* env overrides and ignores bad numbers', () => {
    process.env.ONCE_PUBLISH_MIN_PASS_RATE = '0.8';
    expect(serverConfig().publishMinPassRate).toBe(0.8);
    process.env.ONCE_PUBLISH_MIN_PASS_RATE = 'lots';
    expect(serverConfig().publishMinPassRate).toBe(0.6);
  });
});
