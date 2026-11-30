import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMMIT_WORDS } from '@once/spec';
import { DEFAULT_POLICY, policyFrom, RC_DEFAULTS, type RcKey } from '../src/index';

const template = JSON.parse(readFileSync(new URL('../../../remoteconfig.template.json', import.meta.url), 'utf8')) as {
  parameters: Record<string, { defaultValue: { value: string } }>;
};

describe('policy', () => {
  it('RC_DEFAULTS match remoteconfig.template.json key for key', () => {
    const fromTemplate = Object.fromEntries(Object.entries(template.parameters).map(([k, v]) => [k, v.defaultValue.value]));
    // JSON values compare parsed, so spacing in the template doesn't matter.
    const norm = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.startsWith('[') ? JSON.parse(v) : v]));
    expect(norm({ ...RC_DEFAULTS })).toEqual(norm(fromTemplate));
  });

  it('defaults follow LLD §14.5', () => {
    expect(DEFAULT_POLICY).toEqual({
      cloudEnabled: true,
      cloudModel: 'gemini-3.5-flash-lite',
      builderModel: 'gemini-3.5-flash',
      deviceTokenLimit: 8000,
      deviceInputChars: 12000,
      deviceLanguages: ['en', 'ja', 'es', 'de', 'fr'],
      killSwitch: [],
      quotas: { userDailyCloud: 20, setupPerInstall: 3, healPerInstallWeek: 3, creatorDailyBuild: 300, trustedCreatorDailyBuild: 1000 },
      healAfterFailures: 1,
      approvalTtlHours: 12,
      minScheduleMinutes: 15,
      commitWords: [...COMMIT_WORDS],
    });
  });

  it('reads Remote Config values', () => {
    const rc: Partial<Record<RcKey, string>> = {
      cloud_enabled: 'false', cloud_model: 'gemini-x', device_token_limit: '4000', device_languages: '["en"]',
      kill_switch_recipes: '["bad-recipe"]', quota_user_daily_cloud: '1', heal_after_failures: '2',
    };
    const p = policyFrom((k) => rc[k]);
    expect(p).toMatchObject({ cloudEnabled: false, cloudModel: 'gemini-x', builderModel: 'gemini-3.5-flash', deviceTokenLimit: 4000, deviceLanguages: ['en'], killSwitch: ['bad-recipe'], healAfterFailures: 2 });
    expect(p.quotas.userDailyCloud).toBe(1);
  });

  it('falls back to defaults for malformed values', () => {
    const rc: Partial<Record<RcKey, string>> = {
      cloud_enabled: 'maybe', device_token_limit: 'lots', device_input_chars: '-5', device_languages: '{"en":1}',
      kill_switch_recipes: 'not json', cloud_model: '  ', quota_setup_per_install: '',
    };
    expect(policyFrom((k) => rc[k])).toEqual(DEFAULT_POLICY);
  });

  it('reads commit_words, falling back to the compiled list', () => {
    expect(policyFrom((k) => (k === 'commit_words' ? '["donate"]' : undefined)).commitWords).toEqual(['donate']);
    expect(policyFrom((k) => (k === 'commit_words' ? 'oops' : undefined)).commitWords).toEqual(DEFAULT_POLICY.commitWords);
    expect(DEFAULT_POLICY.commitWords).toContain('place order');
  });

  it('accepts 0 and 1 as booleans', () => {
    expect(policyFrom((k) => (k === 'cloud_enabled' ? '0' : undefined)).cloudEnabled).toBe(false);
    expect(policyFrom((k) => (k === 'cloud_enabled' ? '1' : undefined)).cloudEnabled).toBe(true);
  });
});
