// Every builder call is L2 (cloud) with structured output, under the creator's build quota and consent (LLD §10, §14.6).
import { estTokens, type AIClient, type BuiltPrompt, type QuotaScope, type QuotaStore } from '@once/ai';
import { err, ok, onceError, type OutSchema, type Result, type ValidateContext } from '@once/spec';

export type BuildCall = 'plan' | 'draft' | 'recording' | 'tests' | 'fix' | 'moderate';

/** What the creator is shown before anything is sent. `preview` is exactly the creator data in the prompt. */
export interface BuildConsentRequest { call: BuildCall; preview: string; reason: string }

export interface BuilderDeps {
  /** The L2 client. The extension builds it with `policy.builderModel`. */
  cloud: AIClient;
  quota: QuotaStore;
  /** Shows the preview and returns the creator's answer. Asked for every new payload; repairs of the same one ask once. */
  consent: (req: BuildConsentRequest) => Promise<boolean>;
  /** `{ trusted: true }` selects the trusted creator build limit. */
  scope?: QuotaScope;
  /** Remote Config commit words (policy.commitWords): recorded clicks on them become commit targets. */
  commitWords?: readonly string[];
  /** Passed to validateRecipe (allowLocalhost in dev and test builds). */
  validate?: ValidateContext;
  now?: () => number;
}

export type Ask = (prompt: BuiltPrompt, schema: OutSchema) => Promise<Result<unknown>>;

export const builtPrompt = (parts: string[], userText: string): BuiltPrompt => {
  const text = parts.filter(Boolean).join('\n\n');
  return { text, userText, estTokens: estTokens(text) };
};

/**
 * A caller for one builder operation. It checks availability and quota before every call, asks consent for
 * every new payload (a repair that resends the same creator data asks once), and spends quota after each send. The reply's `json` may be undefined (not JSON).
 */
export function cloudCaller(deps: BuilderDeps, call: BuildCall, reason: string): Ask {
  let consented: string | undefined;   // the creator data the last answer covered
  return async (prompt, schema) => {
    if (deps.cloud.level !== 'L2') return err(onceError('INTERNAL', 'the builder needs the cloud (L2) client'));
    if (!(await deps.cloud.available())) {
      return err(onceError('CLOUD_UNAVAILABLE', 'Cloud AI is not available, so the builder cannot run. It needs a real Firebase config.'));
    }
    if (!(await deps.quota.allow('build', deps.scope))) return err(onceError('QUOTA_REACHED', 'You have used today\'s build limit. Try again tomorrow.'));
    if (consented !== prompt.userText) {
      if (!(await deps.consent({ call, preview: prompt.userText, reason }))) return err(onceError('CONSENT_DECLINED', 'Not sent: you declined cloud AI for this build step.'));
      consented = prompt.userText;
    }
    const r = await deps.cloud.generate(prompt, schema);
    if (!r.ok) return r;
    await deps.quota.spend('build', deps.scope);
    return ok(r.value.json);
  };
}
