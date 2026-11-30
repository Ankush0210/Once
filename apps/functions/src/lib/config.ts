// Server-side policy values. Defaults come from the same Remote Config template the clients use, so the
// gate and the Studio agree. [VERIFY] Admin SDK server templates (getRemoteConfig().getServerTemplate())
// could read live values in production; the emulator has no Remote Config, so we use the template.
import template from '../../../../remoteconfig.template.json';

type Params = Record<string, { defaultValue?: { value?: string } }>;
const params = (template as { parameters: Params }).parameters;

function num(key: string, fallback: number): number {
  const env = process.env[`ONCE_${key.toUpperCase()}`];
  const v = Number(env ?? params[key]?.defaultValue?.value);
  return Number.isFinite(v) ? v : fallback;
}

function str(key: string, fallback: string): string {
  return process.env[`ONCE_${key.toUpperCase()}`] ?? params[key]?.defaultValue?.value ?? fallback;
}

export interface ServerConfig {
  publishMinPassRate: number;
  sellerMinVerifiedRuns: number;
  minScheduleMinutes: number;
  cloudModel: string;
}

/** Read per call so tests (and `ONCE_*` env overrides) take effect without a reload. */
export const serverConfig = (): ServerConfig => ({
  publishMinPassRate: num('publish_min_pass_rate', 0.6),
  sellerMinVerifiedRuns: num('seller_min_verified_runs', 5),
  minScheduleMinutes: num('min_schedule_minutes', 15),
  cloudModel: str('cloud_model', 'gemini-3.5-flash-lite'),
});
