// The RunEnv for a context (B7): AI clients from shared/firebase.ts (fakes in test builds), policy from Remote
// Config, receipts, and IndexedDB screenshots. The side panel passes its own dialogs; the offscreen document
// asks the side panel through messages.
import type { OnceFirebase } from '@once/store-client';
import { aiClients } from '../shared/firebase';
import { ALLOW_LOCALHOST } from '../shared/env';
import { createScreenStore } from '../shared/idb';
import type { Ctx } from '../shared/messages';
import { policy } from '../shared/rc';
import { receiptSender } from '../shared/receipts';
import type { RunEnv } from './deps';

export interface RunEnvOpts {
  fb?: OnceFirebase;
  /** Why `fb` is missing (shown as the AI clients' reason). */
  reason?: string;
  confirm?: RunEnv['confirm'];
  consentAsk?: RunEnv['consentAsk'];
  show?: RunEnv['show'];
}

export function createRunEnv(context: Ctx, o: RunEnvOpts = {}): RunEnv {
  const screens = createScreenStore();
  return {
    context,
    policy,
    allowLocalhost: ALLOW_LOCALHOST,
    async ai() {
      const c = await aiClients({ ...(o.fb ? { fb: o.fb } : {}), ...(o.reason ? { reason: o.reason } : {}), policy });
      if (!c.ok) throw new Error(c.error.message);
      return { device: c.value.device, cloud: c.value.cloud };
    },
    receipt: receiptSender(o.fb),
    saveScreenshot: (img) => screens.put(img),
    ...(o.confirm ? { confirm: o.confirm } : {}),
    ...(o.consentAsk ? { consentAsk: o.consentAsk } : {}),
    ...(o.show ? { show: o.show } : {}),
  };
}
