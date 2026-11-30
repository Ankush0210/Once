// What every Studio tab takes from the side panel shell: the builder (consent through the shell's dialog host,
// build quota), the run consent and commit confirm dialogs (the shell's single dialog queue, B9) and toasts.
// Studio tabs never draw their own consent or confirm dialogs, so two prompts can never overlap.
import { useMemo } from 'react';
import type { ConsentAnswer, ConsentRequest } from '@once/ai';
import { createBuilder, type Builder } from '@once/builder';
import type { ConfirmRequest } from '@once/runtime';
import { useServices } from './services';
import { useStudioServices } from './studio-test-services';
import type { Toaster } from './toasts';

export interface StudioShell {
  builder: Builder;
  /** The router's or locator engine's consent request, shown by the shell's ConsentDialog. */
  consentAsk: (req: ConsentRequest) => Promise<ConsentAnswer>;
  /** A commit step's confirm request, shown by the shell's ConfirmDialog. */
  confirm: (req: ConfirmRequest) => Promise<boolean>;
  toasts: Toaster;
}

export function useStudioShell(): StudioShell {
  const app = useServices();
  const s = useStudioServices();
  return useMemo(() => ({
    // The app wires one builder for the panel; a test or partial wiring may only provide Studio services.
    builder: app.builder ?? createBuilder({
      cloud: s.builderClient, quota: s.quota, consent: (r) => app.dialogs.buildConsent(r),
      commitWords: s.policy().commitWords, validate: { allowLocalhost: s.allowLocalhost },
    }),
    consentAsk: (r) => app.dialogs.consent({ recipeId: r.recipeId, purpose: r.purpose, preview: r.preview, reason: r.reason }),
    confirm: (r) => app.dialogs.confirm({
      recipeId: r.recipeId, stepId: r.stepId, summary: r.summary,
      ...(r.preview ? { preview: r.preview } : {}), ...(r.screenshotId ? { screenshotId: r.screenshotId } : {}),
    }),
    toasts: app.toasts,
  }), [app, s]);
}
