// Side panel run services (B7, LLD §11.2): foreground runs and resumes run here, in the panel, with its own
// dialogs (Nano is most likely available in a visible page); background runs go to the offscreen document.
// Also the tab drivers for the Studio and the bound configurer (D4/D5) for install and heal.
import { configure, heal } from '@once/configure';
import type { RunResult, TabDriver } from '@once/runtime';
import { ok, type Result } from '@once/spec';
import type { OnceFirebase } from '@once/store-client';
import { createCdpDriver } from '../drivers/cdp-driver';
import { createDomDriver } from '../drivers/dom-driver';
import { createExtHost } from '../drivers/ext-host';
import { chromeConsentStore } from '../shared/consent-store';
import { send } from '../shared/messages';
import { chromeQuotaStore } from '../shared/quota-store';
import type { BoundConfigurer, RunStarter } from '../sidepanel/state/services';
import type { DialogHost } from '../sidepanel/state/dialogs';
import { newRunId, type RunEnv } from './deps';
import { createRunEnv } from './env';
import { resume, startRun } from './start-run';

export interface PanelRunOpts { fb?: OnceFirebase; reason?: string; dialogs: DialogHost }

export function panelRunEnv(o: PanelRunOpts): RunEnv {
  return createRunEnv('panel', {
    ...(o.fb ? { fb: o.fb } : {}), ...(o.reason ? { reason: o.reason } : {}),
    confirm: (r) => o.dialogs.confirm({
      recipeId: r.recipeId, stepId: r.stepId, summary: r.summary,
      ...(r.preview ? { preview: r.preview } : {}), ...(r.screenshotId ? { screenshotId: r.screenshotId } : {}),
    }),
    consentAsk: (r) => o.dialogs.consent({ recipeId: r.recipeId, purpose: r.purpose, preview: r.preview, reason: r.reason }),
  });
}

// RUN_RESULT is broadcast with runtime.sendMessage, which Chrome does not deliver back to this page, so in-panel
// runs also tell the panel's own pages (sidepanel/pages/activity/run-watch.ts RUN_RESULT_EVENT).
const announce = (result: RunResult) => { globalThis.dispatchEvent?.(new CustomEvent('once:run-result', { detail: result })); };

/** Foreground runs in this panel; background runs and their resumes in the offscreen document. */
export function panelRunStarter(env: RunEnv): RunStarter {
  return {
    async start(recipeId, o) {
      if (o.mode === 'background') {
        return send('sw', {
          t: 'RUN', recipeId, mode: 'background', ...(o.dryRun !== undefined ? { dryRun: o.dryRun } : {}), ...(o.inputs ? { inputs: o.inputs } : {}),
          ...(o.triggerUrl ? { triggerUrl: o.triggerUrl } : {}),
        });
      }
      const runId = newRunId();
      void startRun({
        recipeId, mode: 'foreground', runId, ...(o.dryRun !== undefined ? { dryRun: o.dryRun } : {}), ...(o.inputs ? { inputs: o.inputs } : {}),
        ...(o.triggerUrl ? { triggerUrl: o.triggerUrl } : {}),
      }, env).then(announce);
      return ok({ runId });
    },
    async resume(runId, decision): Promise<Result<{ runId: string }>> {
      void resume(runId, decision, env).then(announce);
      return ok({ runId });
    },
  };
}

export const panelTabs = async (driver: 'dom' | 'cdp'): Promise<TabDriver> => (driver === 'cdp' ? createCdpDriver() : createDomDriver());

/** LLD §8 configure and heal with the panel's context bound (install screen, Library re-configure). */
export function panelConfigurer(env: RunEnv): BoundConfigurer {
  const ctxFor = async (recipeId: string, mode: 'install' | 'heal') => {
    const { device, cloud } = await env.ai();
    return {
      tabs: createDomDriver(), host: createExtHost({ recipeId, context: env.context, ...(env.confirm ? { confirm: env.confirm } : {}) }),
      device, cloud, consent: { store: chromeConsentStore(), ask: env.consentAsk! }, quota: chromeQuotaStore(() => env.policy().quotas),
      policy: env.policy, mode, installId: recipeId, online: env.online ?? (() => navigator.onLine), allowLocalhost: env.allowLocalhost,
      parseDoc: (html: string) => new DOMParser().parseFromString(html, 'text/html'),
    };
  };
  return {
    async configure(recipe, inputs) {
      return configure(recipe, inputs, { ...(await ctxFor(recipe.id, 'install')), inputs });
    },
    async heal(binding, recipe) {
      const r = await heal(binding, recipe, await ctxFor(recipe.id, 'heal'));
      return r.ok ? ok(r.value) : { ok: false, error: r.error };
    },
  };
}

/** Everything createAppServices takes from this unit. */
export function panelRunServices(o: PanelRunOpts) {
  const env = panelRunEnv(o);
  return { runs: panelRunStarter(env), tabs: panelTabs, configurer: panelConfigurer(env), env };
}
