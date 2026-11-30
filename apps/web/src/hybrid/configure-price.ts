// Price drop alert setup (cloud, once): fetch the page, list candidates, the cloud model picks the price line,
// code builds the rule and live-tests it. Falls back to a Gemini Nano pick when the cloud can't or may not be used.
// A page on another site that shows no price as fetched (its own scripts fill it in) is read once more after those
// scripts ran, in a tab of the person's Chrome, and the rule remembers to read it that way.
import { createQuotaStore, type QuotaStore } from '@once/ai';
import { buildCandidates, NO_PRICE_PICKED, pickAndTest, pricePickPrompt, type PriceBinding, type ReadValues } from './candidates';
import type { HybridDeps } from './engine';
import type { DocLoader, LoadedDoc } from './page-doc';
import { blankPrivateRegions, dropPageSecrets } from './private-regions';
import { uid, type LedgerEntry, type LedgerLevel } from './storage';

export type ReadMode = 'fetch' | 'render';
/** In the ledger's reason chain when the page was read after its own scripts ran. */
export const RENDER_REASON = 'read in a background tab of your Chrome';

export interface PageSnapshot { url: string; mode: ReadMode; reason: string; html: string }

export interface RunDeps extends HybridDeps {
  /** Resolves the page HTML; throws with a readable message when it can't. */
  fetchPage(url: string): Promise<string>;
  /**
   * Like fetchPage, plus the address the page ended up at after redirects (its relative stylesheets resolve there).
   * `render`: read it after its own scripts ran, in a tab of the person's Chrome (`rendered` says it was).
   */
  readPage?(url: string, opts?: { render?: boolean }): Promise<{ html: string; finalUrl: string; rendered?: boolean }>;
  /** Whether readPage can render this page (another site, read through the Once extension). */
  renders?(url: string): boolean;
  loadDoc: DocLoader;
  /** System notification (when allowed) plus an in-app toast. */
  notify(n: { title: string; body: string; url?: string }): void;
  /** Dev server only: keeps a copy of a page where no price was found (vite.config.ts, .build/page-snapshots). */
  snapshot?(s: PageSnapshot): void;
  /**
   * Shows exactly what will be sent; resolves true on Allow. A run without it (scheduled, nobody watching) never
   * sends a page read in a tab, which had the person's session.
   */
  confirmCloud?(req: { preview: string; reason: string }): Promise<boolean>;
  /** Every cloud send waits for confirmCloud first, also for fetched pages (the extension sets it; the web page does not). */
  askBeforeCloud?: boolean;
}

export interface SetupDeps extends RunDeps {
  confirmCloud(req: { preview: string; reason: string }): Promise<boolean>;
}

export type SetupPhase = 'fetch' | 'render' | 'read' | 'consent' | 'cloud' | 'device' | 'done';
export const PHASE_TEXT: Record<SetupPhase, string> = {
  fetch: 'Loading the page',
  render: 'Letting the page load in a background tab of your Chrome',
  read: 'Listing the lines that look like a price or stock status',
  consent: 'Waiting for your OK to send the list to Gemini in the cloud',
  cloud: 'Gemini in the cloud is choosing the price line; code then tests the rule',
  device: 'Gemini Nano is choosing the price line; code then tests the rule',
  done: 'Done',
};

export type SetupOutcome =
  | { ok: true; binding: PriceBinding; values: ReadValues; entry: LedgerEntry; note?: string }
  | { ok: false; error: string; entry: LedgerEntry; cancelled?: true };

const fallbackQuota = new WeakMap<object, QuotaStore>();
export function quotaOf(deps: HybridDeps): QuotaStore {
  if (deps.quota) return deps.quota;
  let q = fallbackQuota.get(deps);
  if (!q) fallbackQuota.set(deps, (q = createQuotaStore({ limits: () => deps.policy.quotas })));
  return q;
}

export type PageRead = { ok: true; html: string; finalUrl: string; mode: ReadMode } | { ok: false; reason: string };
export type PageOk = Extract<PageRead, { ok: true }>;

export async function fetchText(deps: RunDeps, url: string, mode: ReadMode = 'fetch'): Promise<PageRead> {
  try {
    if (deps.readPage) {
      const r = await deps.readPage(url, mode === 'render' ? { render: true } : undefined);
      return { ok: true, html: r.html, finalUrl: r.finalUrl, mode: r.rendered ? 'render' : 'fetch' };
    }
    return { ok: true, html: await deps.fetchPage(url), finalUrl: url, mode: 'fetch' };
  } catch (e) {
    return { ok: false, reason: `could not load the page${mode === 'render' ? ' in a background tab' : ''} (${e instanceof Error ? e.message : String(e)})` };
  }
}

/** The page as a document; a rendered one (the person's session was there) with their own regions blanked. */
export async function loadPage(deps: RunDeps, page: PageOk): Promise<LoadedDoc> {
  const loaded = await deps.loadDoc(page.html, page.finalUrl);
  if (page.mode === 'render') blankPrivateRegions(loaded.doc);
  return loaded;
}

/** Dev only: what Once read where it found no price (after blanking, without token metas or data attributes). */
export function snapshotMiss(deps: RunDeps, url: string, page: PageOk, doc: Document, reason: string): void {
  if (!deps.snapshot) return;
  const copy = doc.documentElement.cloneNode(true) as Element;
  dropPageSecrets(copy);
  deps.snapshot({ url, mode: page.mode, reason, html: `<!doctype html>${copy.outerHTML}` });
}

/**
 * `signal` cancels setup: it stops before the next step. A call already sent still finishes, and the returned
 * entry (marked cancelled) still records it and what was sent.
 */
export async function setupPrice(
  deps: SetupDeps,
  install: { id: string; title: string; url: string },
  onPhase: (p: SetupPhase) => void = () => {},
  signal?: AbortSignal,
): Promise<SetupOutcome> {
  const now = deps.now ?? Date.now;
  const t0 = now();
  const calls = { L1: 0, L2: 0 };
  const reasons: string[] = [];
  let sent: string | undefined;
  const level = (): LedgerLevel => (calls.L2 ? 'L2' : calls.L1 ? 'L1' : 'L0');
  const entry = (ok: boolean, lvl: LedgerLevel, result: string): LedgerEntry => ({
    id: uid('run'), at: t0, installId: install.id, automation: install.title, step: 'setup', level: lvl, ms: now() - t0,
    ok, result, reason: reasons.join(' → '), calls: { ...calls }, ...(sent !== undefined && { sent }),
  });
  const fail = (error: string): SetupOutcome => ({ ok: false, error, entry: entry(false, level(), error) });
  const cancelled = (): SetupOutcome => {
    reasons.push('cancelled by you');
    return { ok: false, error: 'Setup cancelled.', cancelled: true, entry: entry(false, level(), 'Setup cancelled') };
  };

  onPhase('fetch');
  let page = await fetchText(deps, install.url);
  if (signal?.aborted) return cancelled();
  if (!page.ok) { reasons.push(page.reason); return fail(`Setup failed: ${page.reason}.`); }
  for (;;) {
    const r = await setupOn(page);
    if (!r.retry) return r.outcome;
    // The price may come in only from the page's own scripts: read it again once they ran.
    onPhase('render');
    const again = await fetchText(deps, install.url, 'render');
    if (signal?.aborted) return cancelled();
    if (!again.ok) { reasons.push(again.reason); return fail(`Setup failed: ${again.reason}.`); }
    if (again.mode !== 'render') return r.outcome;
    reasons.push(RENDER_REASON);
    page = again;
  }

  /** Setup on one read of the page; `retry` when the price may not be in it (a fetched page another site's scripts fill in). */
  async function setupOn(page: PageOk): Promise<{ outcome: SetupOutcome; retry?: true }> {
    const canRetry = page.mode === 'fetch' && !!deps.renders?.(install.url);
    onPhase('read');
    const loaded = await loadPage(deps, page);
    try {
      if (signal?.aborted) return { outcome: cancelled() };
      const missed = (error: string, retry = false) => {
        const outcome = fail(error);
        snapshotMiss(deps, install.url, page, loaded.doc, error);
        return { outcome, ...(retry && canRetry && { retry: true as const }) };
      };
      const done = (lvl: LedgerLevel, binding: PriceBinding, values: ReadValues, note?: string) => ({
        outcome: {
          ok: true as const, binding: page.mode === 'render' ? { ...binding, read: 'render' as const } : binding, values,
          entry: entry(true, lvl, `Found the price: ${values.priceText}`), ...(note && { note }),
        },
      });
      const c = buildCandidates(loaded.doc, install.url, { session: page.mode === 'render' });
      reasons.push(`${c.outline.candidates.length} candidate lines`);
      if (c.outline.candidates.length === 0) return missed('Setup failed: no prices were found on this page.', true);
      const failures: string[] = [];
      let note: string | undefined;

      const quota = quotaOf(deps);
      const cloudUp = await deps.cloud.available();
      const quotaOk = cloudUp && await quota.allow('setup', { installId: install.id });
      if (signal?.aborted) return { outcome: cancelled() };
      if (cloudUp && quotaOk) {
        const prompt = pricePickPrompt(c);
        onPhase('consent');
        const allowed = await deps.confirmCloud({ preview: prompt.userText, reason: 'Find which line on the page is the price, once, so later checks need no model.' });
        if (signal?.aborted) return { outcome: cancelled() };
        if (allowed) {
          onPhase('cloud');
          await quota.spend('setup', { installId: install.id });
          calls.L2++;
          sent = sent === undefined ? prompt.userText : `${sent}\n---\n${prompt.userText}`;
          const r = await pickAndTest(deps.cloud, loaded.doc, c, prompt, now());
          if (signal?.aborted) return { outcome: cancelled() };
          if (r.ok) {
            reasons.push(`cloud picked ${r.picks.price}`, 'code built the rule', 'live test passed');
            onPhase('done');
            return done('L2', r.binding, r.values);
          }
          reasons.push(r.stage === 'model' ? `cloud model error (${r.reason})` : `cloud pick failed (${r.reason})`);
          if (r.reason === NO_PRICE_PICKED && canRetry) return missed(`Setup failed: the cloud pick failed (${r.reason}).`, true);
          failures.push(r.reason);
          note = r.stage === 'model'
            ? `The cloud model could not answer (${r.reason}), so Gemini Nano tried instead.`
            : 'The cloud pick did not pass the live test, so Gemini Nano tried instead.';
        } else {
          reasons.push('you chose not to send');
          note = 'Nothing was sent. Gemini Nano set it up on this device instead.';
        }
      } else {
        reasons.push(cloudUp ? 'cloud setup limit reached' : 'cloud AI unavailable');
        note = cloudUp ? 'The cloud setup limit for this automation is reached, so Gemini Nano set it up instead.' : 'Cloud AI is not available, so Gemini Nano set it up on this device instead.';
      }

      const deviceUp = await deps.device.available();
      if (signal?.aborted) return { outcome: cancelled() };
      if (!deviceUp) {
        reasons.push('Gemini Nano unavailable');
        return { outcome: fail(`Setup failed: ${failures.length ? `the cloud pick failed (${failures[0]}) and ` : cloudUp ? '' : 'cloud AI is unavailable and '}Gemini Nano is not available on this device.`) };
      }
      onPhase('device');
      calls.L1++;
      const r = await pickAndTest(deps.device, loaded.doc, c, pricePickPrompt(c, undefined, failures), now());
      if (signal?.aborted) return { outcome: cancelled() };
      if (!r.ok) {
        reasons.push(`Nano pick failed (${r.reason})`);
        return missed(`Setup failed: ${failures.length ? `cloud: ${failures[0]}; ` : ''}Gemini Nano: ${r.reason}.`, r.reason === NO_PRICE_PICKED);
      }
      reasons.push(`Nano picked ${r.picks.price}`, 'code built the rule', 'live test passed');
      onPhase('done');
      return done('L1', r.binding, r.values, note);
    } finally {
      loaded.dispose();
    }
  }
}
