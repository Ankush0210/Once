// Remote Config for the web Once page (LLD §14.5), as the extension does in shared/rc.ts: the template's defaults until
// the fetch lands, then the fetched values. The page installs and runs other creators' recipes, so the store's per-recipe
// kill switch (kill_switch_recipes) must reach the router here too.
import { policyFrom, type Policy } from '@once/ai';
import { loadRemoteConfig, type LoadedRemoteConfig, type OnceFirebase } from '@once/store-client';
import { policyFromValues } from '../../studio/runner';

type Load = (fb: Pick<OnceFirebase, 'app' | 'local'>) => Promise<LoadedRemoteConfig>;

/** The current policy; `ready` settles once the fetch has been tried (it never rejects). */
export function remotePolicy(fb: Pick<OnceFirebase, 'app' | 'local'>, load: Load = loadRemoteConfig): { policy: () => Policy; ready: Promise<void> } {
  let current = policyFrom();
  // loadRemoteConfig already falls back to the defaults on a failed fetch; the catch only guards a throwing loader.
  const ready = load(fb).then((rc) => { current = policyFromValues(rc.values); }, () => {});
  return { policy: () => current, ready };
}
