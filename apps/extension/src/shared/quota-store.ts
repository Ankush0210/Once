// QuotaStore (A6) persisted in the `quota` storage key (LLD §14.6). Pass `() => policy().quotas` as limits.
import { createQuotaStore, type QuotaLimits, type QuotaStore } from '@once/ai';
import { local } from './storage';

export function chromeQuotaStore(limits: () => QuotaLimits, now: () => number = Date.now): QuotaStore {
  return createQuotaStore({ limits, now, load: () => local.get('quota'), save: (s) => local.set('quota', s) });
}
