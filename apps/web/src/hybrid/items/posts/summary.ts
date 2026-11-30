// One-line summaries of new posts, by Gemini Nano only (route local_only: a post never leaves the device for this).
// Each goes through the real @once/ai router (Nano, one retry) and its verifier, plus a fact check: a summary may
// not name a number or a name that the post's own title and text do not have.
import {
  createRouter, memoryConsentStore, normText, verifier, type Verifier,
} from '@once/ai';
import type { AIStep, Recipe } from '@once/spec';
import { quotaOf, type RunDeps } from '../../configure-price';
import type { Post } from './lists';

/** At most this many Nano calls (plus retries) per run; more new posts show their titles only. */
export const MAX_SUMMARIES = 5;

/**
 * Numbers and capitalised words (names, places, days) in `text` that `source` does not have, in text order. The
 * first word of a sentence is capitalised anyway, so it is not counted.
 */
export function unsupportedFacts(text: string, source: string): string[] {
  const words = new Set(normText(source).split(' '));
  const digits = new Set(source.match(/\d+/g) ?? []);
  const out: string[] = [];
  let start = true;
  for (const m of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*|[.!?:;]/gu)) {
    const w = m[0];
    if (/^[.!?:;]$/.test(w)) { start = w !== ';'; continue; }
    const missing = /\d/.test(w)
      ? (w.match(/\d+/g) ?? []).some((d) => !digits.has(d))
      : !start && /^\p{Lu}/u.test(w) && w !== 'I' && normText(w).split(' ').some((p) => !words.has(p));
    if (missing && !out.includes(w)) out.push(w);
    start = false;
  }
  return out;
}

/** The stock verifier, then the fact check on `summary` against the step input (the post's title and text). */
const factVerifier: Verifier = {
  verify(output, step, source, opts) {
    const v = verifier.verify(output, step, source, opts);
    if (!v.pass) return v;
    const extra = unsupportedFacts(String((output as { summary?: unknown }).summary ?? ''), source);
    return extra.length
      ? { pass: false, failures: [{ check: 'grounded', field: 'summary', detail: `${extra.map((x) => `"${x}"`).join(', ')} not in the post` }] }
      : v;
  },
};

export interface Summaries { byLink: Map<string, string>; calls: number; failed: number; available: boolean }

/** Summaries for up to MAX_SUMMARIES posts, keyed by link. Nano unavailable: none, and `available` says so. */
export async function summarize(deps: RunDeps, recipe: Recipe, step: AIStep, posts: Post[], runId: string): Promise<Summaries> {
  const out: Summaries = { byLink: new Map(), calls: 0, failed: 0, available: await deps.device.available() };
  if (!out.available) return out;
  const router = createRouter({
    device: deps.device, cloud: deps.cloud, verifier: factVerifier, policy: () => deps.policy,
    consent: { store: memoryConsentStore({ [recipe.id]: { run: 'never' } }), ask: async () => ({ ok: false }) },
    online: deps.online ?? (() => true),
    quota: quotaOf(deps),
    queue: async () => {},
    rules: {
      apply: () => ({ ok: false, error: { code: 'STEP_FAILED', message: 'no binding for summaries' } }),
      parseDoc: (html) => new DOMParser().parseFromString(html, 'text/html'),
    },
  });
  for (const p of posts.slice(0, MAX_SUMMARIES)) {
    const input = `Title: ${p.title}\nText: ${p.snippet || '(none)'}`;
    const r = await router.runStep(step, input, {
      runId, mode: 'background', recipe: { id: recipe.id, permissions: recipe.permissions, cloud: recipe.cloud }, bindings: {}, resolve: (t) => t,
    });
    out.calls += r.calls.L1;
    const summary = r.ok ? (r.value as { summary?: unknown }).summary : undefined;
    if (typeof summary === 'string' && summary.trim()) out.byLink.set(p.link, summary.trim());
    else out.failed++;
  }
  return out;
}
