// Remote Config in the extension (B10, LLD §11.6 step 6, §14.5): defaults from remoteconfig.template.json
// (through @once/store-client) until a fetch succeeds, then the fetched values. `policy()` is what runs read.
import { policyFrom, type Policy, type RcKey } from '@once/ai';
import { loadRemoteConfig, REMOTE_DEFAULTS, type OnceFirebase, type RemoteConfigValues } from '@once/store-client';

/** Typed Remote Config value → the string form policyFrom parses. */
const asRcString = (v: unknown): string | undefined =>
  v === undefined ? undefined : typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v);

export const policyFromValues = (v: RemoteConfigValues): Policy =>
  policyFrom((k: RcKey) => asRcString((v as Record<string, unknown>)[k]));

let values: RemoteConfigValues = REMOTE_DEFAULTS;
let current: Policy = policyFromValues(values);
let status: { source: 'remote' | 'defaults'; reason?: string } = { source: 'defaults', reason: 'not loaded yet' };

export const policy = (): Policy => current;
export const rcValues = (): RemoteConfigValues => values;
export const rcStatus = () => status;

/** fetchAndActivate once for this context; local configs keep the defaults (with the reason). */
export async function loadRc(fb?: Pick<OnceFirebase, 'app' | 'local'>): Promise<typeof status> {
  if (!fb) return (status = { source: 'defaults', reason: 'Firebase is not initialized in this context' });
  const r = await loadRemoteConfig(fb);
  values = r.values;
  current = policyFromValues(values);
  status = { source: r.source, ...(r.reason ? { reason: r.reason } : {}) };
  return status;
}

/** Tests. */
export function resetRc(v: RemoteConfigValues = REMOTE_DEFAULTS): void {
  values = v;
  current = policyFromValues(v);
  status = { source: 'defaults', reason: 'reset' };
}
