// Consent before anything leaves the device (LLD §5.1, HLD privacy table). Set per recipe and per purpose.

export const CONSENT_PURPOSES = ['run', 'configure', 'heal', 'relocate'] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];
export type ConsentChoice = 'ask' | 'always' | 'never';

/**
 * What the consent dialog shows. `preview` must equal the user data that will be sent, in full: never cut it.
 * Only the ledger keeps a shortened copy (`ledgerPreview`).
 */
export interface ConsentRequest {
  purpose: ConsentPurpose;
  recipeId: string;
  stepId?: string;
  preview: string;
  reason: string;
}

/** How much of what was sent the ledger keeps (`sentPreview`, LLD §4.3). */
export const LEDGER_PREVIEW_CHARS = 500;

/** The ledger's copy of what left the device: the first `max` chars, labeled when cut. Not for the consent dialog. */
export function ledgerPreview(sent: string, max = LEDGER_PREVIEW_CHARS): string {
  return sent.length <= max ? sent : `${sent.slice(0, max)}… [truncated: first ${max} of ${sent.length} chars]`;
}

/** The dialog's answer (mirrors the CONSENT_RES message, LLD §11.3). */
export interface ConsentAnswer { ok: boolean; remember?: 'always' | 'never' }

/** Storage key `consent`: Record<recipeId, Record<purpose, choice>>. Missing means 'ask'. */
export interface ConsentStore {
  get(recipeId: string, purpose: ConsentPurpose): Promise<ConsentChoice>;
  set(recipeId: string, purpose: ConsentPurpose, choice: ConsentChoice): Promise<void>;
}

export type ConsentState = Record<string, Partial<Record<ConsentPurpose, ConsentChoice>>>;

export function memoryConsentStore(initial: ConsentState = {}): ConsentStore & { state: ConsentState } {
  const state: ConsentState = structuredClone(initial);
  return {
    state,
    get: async (recipeId, purpose) => state[recipeId]?.[purpose] ?? 'ask',
    set: async (recipeId, purpose, choice) => { state[recipeId] = { ...state[recipeId], [purpose]: choice }; },
  };
}

/**
 * Decides one request: 'always' → yes, 'never' → no, 'ask' → the dialog in the foreground.
 * In the background nobody can answer, so 'ask' is no and the caller queues the step to the inbox.
 */
export async function decideConsent(
  req: ConsentRequest,
  deps: { store: ConsentStore; background: boolean; ask: (req: ConsentRequest) => Promise<ConsentAnswer> },
): Promise<boolean> {
  const choice = await deps.store.get(req.recipeId, req.purpose);
  if (choice !== 'ask') return choice === 'always';
  if (deps.background) return false;
  const answer = await deps.ask(req);
  if (answer.remember) await deps.store.set(req.recipeId, req.purpose, answer.remember);
  return answer.ok && answer.remember !== 'never';
}

/** Storage key `queue`: an AI step waiting for the network or for consent (inbox `queued_step`). */
export interface QueuedStep {
  runId: string;
  recipeId: string;
  stepId: string;
  input: string;
  reason: string;
  at: number;
}
