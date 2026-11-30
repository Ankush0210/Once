// AI client wrappers for runs nobody is watching, and for the panel's "Review what will be sent".
import type { AIClient } from '@once/ai';
import { err, onceError } from '@once/spec';

export const UNATTENDED_CLOUD_REASON =
  'scheduled runs never send to the cloud on their own; open Once to review what would be sent';

/**
 * The cloud for a scheduled run: never available, so no run counts, spends quota for or sends anything. `wanted`
 * says a run asked for it (the person turned cloud help on and Nano could not do it), so the run can wait for their OK.
 */
export function unattendedCloud(reason = UNATTENDED_CLOUD_REASON): AIClient & { wanted: boolean } {
  const c = {
    level: 'L2' as const,
    reason,
    wanted: false,
    available: async () => { c.wanted = true; return false; },
    generate: async () => err(onceError('CLOUD_UNAVAILABLE', reason)),
  };
  return c;
}

/** The device client, noting whether a run found Gemini Nano unavailable. */
export function watchedDevice(client: AIClient): AIClient & { askedUnavailable: boolean } {
  const c = {
    level: client.level,
    askedUnavailable: false,
    get reason() { return client.reason; },
    available: async () => { const up = await client.available(); if (!up) c.askedUnavailable = true; return up; },
    generate: (...a: Parameters<AIClient['generate']>) => client.generate(...a),
  };
  return c;
}

export type Ask = (req: { preview: string; reason: string }) => Promise<boolean>;

/**
 * The cloud that sends only text the person OK'd. `confirm` is the run's confirmCloud: what it approves is sent
 * without asking twice; anything else is shown first with `ask`, exactly as it will be sent. A no sends nothing.
 * `sent` and `declined` say what happened, so the ledger records only what left the computer.
 */
export function consentedCloud(client: AIClient, ask: Ask): { cloud: AIClient; confirm: Ask; sent: string[]; declined: number } {
  const approved = new Set<string>();
  const g = {
    sent: [] as string[],
    declined: 0,
    confirm: (async (req) => {
      const yes = await ask(req);
      if (yes) approved.add(req.preview);
      return yes;
    }) as Ask,
    cloud: {
      level: client.level,
      get reason() { return client.reason; },
      available: () => client.available(),
      async generate(p, schema, opts) {
        if (!approved.delete(p.userText) && !await ask({ preview: p.userText, reason: 'Gemini in the cloud gets exactly this text.' })) {
          g.declined++;
          return err(onceError('CONSENT_DECLINED', 'you chose not to send'));
        }
        g.sent.push(p.userText);
        return client.generate(p, schema, opts);
      },
    } as AIClient,
  };
  return g;
}
