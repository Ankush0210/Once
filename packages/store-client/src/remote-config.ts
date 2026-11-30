// Remote Config (LLD §14.5). Defaults come from the repo's remoteconfig.template.json so client and
// console can't drift. A bad remote value falls back to that key's default instead of breaking the app.
import { fetchAndActivate, getAll, getRemoteConfig } from 'firebase/remote-config';
import { z } from 'zod';
import template from '../../../remoteconfig.template.json';
import type { OnceFirebase } from './firebase';

const num = z.number().finite().nonnegative();
const strings = z.array(z.string());

export const RemoteConfigSchema = z.object({
  cloud_enabled: z.boolean(),
  cloud_model: z.string().min(1),
  builder_model: z.string().min(1),
  device_token_limit: num,
  device_input_chars: num,
  device_languages: strings,
  min_schedule_minutes: num,
  heal_after_failures: num,
  approval_ttl_hours: num,
  quota_user_daily_cloud: num,
  quota_setup_per_install: num,
  quota_heal_per_install_week: num,
  quota_creator_daily_build: num,
  quota_trusted_creator_daily_build: num,
  publish_min_pass_rate: z.number().min(0).max(1),
  seller_min_verified_runs: num,
  kill_switch_recipes: strings,
  featured_recipes: strings,
  commit_words: strings,
});
export type RemoteConfigValues = z.infer<typeof RemoteConfigSchema>;
export type RemoteConfigKey = keyof RemoteConfigValues;

type Param = { defaultValue: { value: string }; valueType: string };
const PARAMS = template.parameters as Record<string, Param>;
const KEYS = Object.keys(RemoteConfigSchema.shape) as RemoteConfigKey[];

/** The template's default strings, as `remoteConfig.defaultConfig` wants them. */
export const REMOTE_DEFAULT_STRINGS: Record<string, string> = Object.fromEntries(
  KEYS.map((k) => [k, PARAMS[k]?.defaultValue.value ?? '']),
);

function decode(type: string | undefined, raw: string): unknown {
  switch (type) {
    case 'BOOLEAN': return raw === 'true' ? true : raw === 'false' ? false : undefined;
    case 'NUMBER': return raw.trim() === '' ? undefined : Number(raw);
    case 'JSON':
      try { return JSON.parse(raw); } catch { return undefined; }
    default: return raw;
  }
}

export const REMOTE_DEFAULTS: RemoteConfigValues = RemoteConfigSchema.parse(
  Object.fromEntries(KEYS.map((k) => [k, decode(PARAMS[k]?.valueType, REMOTE_DEFAULT_STRINGS[k] ?? '')])),
);

export function parseRemoteConfig(raw: Record<string, string | undefined>): RemoteConfigValues {
  const out: Record<string, unknown> = {};
  for (const k of KEYS) {
    const v = raw[k] === undefined ? undefined : RemoteConfigSchema.shape[k].safeParse(decode(PARAMS[k]?.valueType, raw[k]));
    out[k] = v?.success ? v.data : REMOTE_DEFAULTS[k];
  }
  return out as RemoteConfigValues;
}

export interface LoadedRemoteConfig { values: RemoteConfigValues; source: 'remote' | 'defaults'; reason?: string }

/** fetchAndActivate with a 1 h minimum interval (LLD §11.6 step 6). Local configs skip the network. */
export async function loadRemoteConfig(fb: Pick<OnceFirebase, 'app' | 'local'>): Promise<LoadedRemoteConfig> {
  if (fb.local) return { values: REMOTE_DEFAULTS, source: 'defaults', reason: 'local config: Remote Config needs a real Firebase project' };
  try {
    // [VERIFY] Remote Config (IndexedDB + installations) in the MV3 service worker and offscreen document.
    const rc = getRemoteConfig(fb.app);
    rc.settings.minimumFetchIntervalMillis = 3_600_000;
    rc.defaultConfig = REMOTE_DEFAULT_STRINGS;
    await fetchAndActivate(rc);
    const raw = Object.fromEntries(Object.entries(getAll(rc)).map(([k, v]) => [k, v.asString()]));
    return { values: parseRemoteConfig(raw), source: 'remote' };
  } catch (e) {
    return { values: REMOTE_DEFAULTS, source: 'defaults', reason: `Remote Config fetch failed: ${(e as Error)?.message ?? e}` };
  }
}
