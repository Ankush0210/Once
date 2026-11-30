// The real eval environment in the side panel: the Studio's models, policy and tab driver, with an eval-only
// consent ('always', never saved) and an eval-only quota, and real configure (LLD §8) on the live demo apps.
import { configureRecipe } from '@once/configure';
import { createExtHost } from '../../../drivers/ext-host';
import { DEMO_BASE_URL } from '../../../shared/env';
import type { StudioServices } from '../../state/studio-test-services';
import { evalConsentStore, evalQuota, type EvalEnv } from './runner';

export interface EvalWiringOpts { gapMs?: number }

export function evalEnvFrom(s: StudioServices, o: EvalWiringOpts = {}): EvalEnv {
  const consent = { store: evalConsentStore(), ask: async () => ({ ok: false }) };
  const quota = evalQuota();
  const env: EvalEnv = {
    device: s.device, cloud: s.cloud, policy: s.policy, consent, quota,
    allowLocalhost: s.allowLocalhost, demoOrigin: DEMO_BASE_URL,
    ...(s.tabs ? { tabs: s.tabs } : {}), ...(s.layoutUrl ? { layoutUrl: s.layoutUrl } : {}),
    ...(o.gapMs ? { gapMs: o.gapMs } : {}),
  };
  const tabsFor = s.tabs;
  if (tabsFor) {
    env.configure = async (recipe, inputs) => {
      const tabs = await tabsFor('dom');
      if (!tabs) throw new Error('configure needs the tab driver');
      try {
        return await configureRecipe(recipe, inputs, {
          tabs,
          // Configure only reads pages; a confirm request would be a bug, so it is answered no.
          host: createExtHost({ recipeId: recipe.id, context: 'panel', confirm: async () => false }),
          device: s.device, cloud: s.cloud, consent, quota, policy: s.policy, mode: 'install', installId: recipe.id,
          online: () => navigator.onLine, allowLocalhost: s.allowLocalhost, inputs,
          parseDoc: (html: string) => new DOMParser().parseFromString(html, 'text/html'),
        });
      } finally {
        await (tabs as { release?: () => Promise<void> }).release?.().catch(() => undefined);
      }
    };
  }
  return env;
}
