import { COMMIT_WORDS } from '@once/spec';
import { DEFAULT_DEVICE_LANGUAGES } from './lang';
import type { QuotaLimits } from './quota';
import { DEVICE_TOKEN_LIMIT } from './tokens';

/** Runtime policy read from Remote Config (LLD §5.1, §14.5). Code reads models, caps and thresholds only from here. */
export interface Policy {
  cloudEnabled: boolean;
  cloudModel: string;
  builderModel: string;
  deviceTokenLimit: number;
  deviceInputChars: number;
  deviceLanguages: string[];
  killSwitch: string[];
  quotas: QuotaLimits;
  healAfterFailures: number;
  approvalTtlHours: number;
  minScheduleMinutes: number;
  /** Extra commit words from Remote Config; they only add to COMMIT_WORDS (hasCommitWord's `extra`). */
  commitWords: string[];
}

/** Client defaults for every Remote Config key (LLD §14.5), in Remote Config's string form. */
export const RC_DEFAULTS = {
  cloud_enabled: 'true',
  cloud_model: 'gemini-3.5-flash-lite', // verified 28 Nov 2026 (2.x models are retired for new projects)
  builder_model: 'gemini-3.5-flash',    // verified 28 Nov 2026
  device_token_limit: String(DEVICE_TOKEN_LIMIT),
  device_input_chars: '12000',
  device_languages: JSON.stringify(DEFAULT_DEVICE_LANGUAGES),
  min_schedule_minutes: '15',
  heal_after_failures: '1',
  approval_ttl_hours: '12',
  quota_user_daily_cloud: '20',
  quota_setup_per_install: '3',
  quota_heal_per_install_week: '3',
  quota_creator_daily_build: '300',
  quota_trusted_creator_daily_build: '1000',
  publish_min_pass_rate: '0.6',
  seller_min_verified_runs: '5',
  kill_switch_recipes: '[]',
  featured_recipes: JSON.stringify(['shop-reorder', 'price-stock-alert', 'page-watcher', 'bill-to-calendar', 'mail-to-ticket', 'polite-reply']),
  commit_words: JSON.stringify(COMMIT_WORDS),
} as const;
export type RcKey = keyof typeof RC_DEFAULTS;

/** Remote Config values are untrusted strings: anything malformed falls back to the default. */
export function policyFrom(get: (key: RcKey) => string | undefined = () => undefined): Policy {
  const str = (k: RcKey) => {
    const v = get(k)?.trim();
    return v ? v : RC_DEFAULTS[k];
  };
  const num = (k: RcKey) => {
    const n = Number(str(k));
    return Number.isFinite(n) && n >= 0 ? n : Number(RC_DEFAULTS[k]);
  };
  const bool = (k: RcKey) => {
    const v = str(k).toLowerCase();
    return v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : RC_DEFAULTS[k] === 'true';
  };
  const list = (k: RcKey): string[] => {
    try {
      const v: unknown = JSON.parse(str(k));
      if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v;
    } catch { /* fall through to the default */ }
    return JSON.parse(RC_DEFAULTS[k]) as string[];
  };
  return {
    cloudEnabled: bool('cloud_enabled'),
    cloudModel: str('cloud_model'),
    builderModel: str('builder_model'),
    deviceTokenLimit: num('device_token_limit'),
    deviceInputChars: num('device_input_chars'),
    deviceLanguages: list('device_languages'),
    killSwitch: list('kill_switch_recipes'),
    quotas: {
      userDailyCloud: num('quota_user_daily_cloud'),
      setupPerInstall: num('quota_setup_per_install'),
      healPerInstallWeek: num('quota_heal_per_install_week'),
      creatorDailyBuild: num('quota_creator_daily_build'),
      trustedCreatorDailyBuild: num('quota_trusted_creator_daily_build'),
    },
    healAfterFailures: num('heal_after_failures'),
    approvalTtlHours: num('approval_ttl_hours'),
    minScheduleMinutes: num('min_schedule_minutes'),
    commitWords: list('commit_words'),
  };
}

export const DEFAULT_POLICY: Policy = policyFrom();
