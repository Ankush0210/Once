// One run of each built-in automation. Every run returns a ledger entry and the install's next state.
// Price: L0 rule → (rule fails on a fetched page of another site) read it once more after its scripts ran →
// L1 Nano heal → L2 only if the person turned on cloud help (and, for a page read in a tab, OKs a fresh preview).
// Results: L0 text compare → (changed) L1 Nano decide through the real router + verifier.
import { resolve, toText, type Json, type TemplateScope } from '@once/spec';
import { buildCandidates, NO_PRICE_PICKED, pickAndTest, pricePickPrompt, readWithBinding, type PriceBinding, type ReadValues } from './candidates';
import { aiStep, catalogItem } from './catalog';
import { itemFor } from './items';
import { fetchText, loadPage, quotaOf, RENDER_REASON, snapshotMiss, type PageOk, type RunDeps } from './configure-price';
import { createDemoRouter, runAutomation, type RunReport } from './engine';
import { lineDiff, pageText, type LoadedDoc } from './page-doc';
import { formatPrice } from './price';
import { uid, type Install, type InstallState, type LedgerEntry, type LedgerLevel } from './storage';

export interface RunOutcome { entry: LedgerEntry; state: InstallState; output?: Json }

interface Draft {
  t0: number;
  calls: { L1: number; L2: number };
  reasons: string[];
  sent?: string;
}

function finish(deps: RunDeps, inst: Install, d: Draft, step: string, level: LedgerLevel, ok: boolean, result: string): LedgerEntry {
  const now = deps.now ?? Date.now;
  return {
    id: uid('run'), at: d.t0, installId: inst.id, automation: inst.title, step, level, ms: now() - d.t0, ok, result,
    reason: d.reasons.join(' → '), calls: { ...d.calls }, ...(d.sent !== undefined && { sent: d.sent }),
  };
}

const withLast = (state: InstallState, e: LedgerEntry): InstallState =>
  ({ ...state, last: { at: e.at, ok: e.ok, level: e.level, result: e.result } });

type Read = { page: PageOk; loaded: LoadedDoc };
/** Where every cloud send needs a fresh OK (the extension), the router asks with exactly what it will send. */
const askFirst = (deps: RunDeps) => (deps.askBeforeCloud && deps.confirmCloud ? { confirm: deps.confirmCloud } : {});
const RANK: Record<LedgerLevel, number> = { L0: 0, L1: 1, L2: 2 };

export async function runPriceCheck(deps: RunDeps, inst: Install): Promise<RunOutcome> {
  const now = deps.now ?? Date.now;
  const d: Draft = { t0: now(), calls: { L1: 0, L2: 0 }, reasons: [] };
  const url = String(inst.fields.url ?? '');
  const target = Number(inst.fields.target);
  const failed = (level: LedgerLevel, result: string): RunOutcome => {
    const entry = finish(deps, inst, d, 'check', level, false, result);
    return { entry, state: withLast(inst.state, entry) };
  };
  const binding = inst.state.binding;
  if (!binding) { d.reasons.push('no saved price rule'); return failed('L0', 'Not set up yet. Open settings and run setup again.'); }

  const first = await fetchText(deps, url, binding.read === 'render' ? 'render' : 'fetch');
  if (!first.ok) { d.reasons.push(first.reason); return failed('L0', `Check failed: ${first.reason}.`); }
  if (first.mode === 'render') d.reasons.push(RENDER_REASON);
  const reads: Read[] = [];
  const open = async (page: PageOk): Promise<Read> => {
    const r = { page, loaded: await loadPage(deps, page) };
    reads.push(r);
    return r;
  };
  let level: LedgerLevel = 'L0';
  const reach = (l: LedgerLevel) => { if (RANK[l] > RANK[level]) level = l; };
  const previous = { text: binding.sampleText, near: binding.sampleNear };

  /** L1 Nano, then L2 only if allowed, on one read of the page. `noPrice`: every pick tried found no price there. */
  const heal = async ({ page, loaded }: Read): Promise<{ ok: true; values: ReadValues; binding: PriceBinding } | { ok: false; noPrice: boolean }> => {
    const tab = page.mode === 'render';
    const c = buildCandidates(loaded.doc, url, { session: tab });
    if (c.outline.candidates.length === 0) return { ok: false, noPrice: true };
    const stamp = (b: PriceBinding): PriceBinding => ({ ...b, healedAt: now(), ...(tab && { read: 'render' as const }) });
    const failures: string[] = [];
    if (await deps.device.available()) {
      reach('L1');
      d.calls.L1++;
      const r = await pickAndTest(deps.device, loaded.doc, c, pricePickPrompt(c, previous), now(), { previousSample: binding.sampleText });
      if (r.ok) {
        d.reasons.push('Nano re-located the price', 'healed');
        return { ok: true, values: r.values, binding: stamp(r.binding) };
      }
      failures.push(r.reason);
      d.reasons.push(r.stage === 'model' ? `Nano could not answer (${r.reason})` : `Nano pick failed (${r.reason})`);
    } else {
      d.reasons.push('Gemini Nano is not available');
    }
    const quota = quotaOf(deps);
    const noPrice = () => ({ ok: false as const, noPrice: failures.length > 0 && failures.every((f) => f === NO_PRICE_PICKED) });
    if (!inst.allowCloud) {
      d.reasons.push('cloud help is off, so nothing was sent');
    } else if (!await deps.cloud.available()) {
      d.reasons.push(`cloud AI is not available${deps.cloud.reason ? ` (${deps.cloud.reason})` : ''}`);
    } else if ((tab || deps.askBeforeCloud) && !deps.confirmCloud) {
      // A page read in a tab had the person's session: what it shows is never sent without a fresh preview and OK.
      d.reasons.push('this page was read in your Chrome and may show your account, so nothing is sent without your OK: open settings and run setup again');
    } else if (!await quota.allow('heal', { installId: inst.id })) {
      d.reasons.push('weekly cloud repair limit reached');
    } else {
      const prompt = pricePickPrompt(c, previous, failures);
      const why = tab
        ? 'Find the price line again on the page read in your Chrome, so later checks need no model.'
        : 'Nano could not find the price; let Gemini in the cloud find the price line again, so later checks need no model.';
      if ((tab || deps.askBeforeCloud) && !await deps.confirmCloud!({ preview: prompt.userText, reason: why })) {
        d.reasons.push('you chose not to send');
        return noPrice();
      }
      reach('L2');
      await quota.spend('heal', { installId: inst.id });
      d.calls.L2++;
      // Page line, old price, candidates and Nano's failure: all the page data in the prompt.
      d.sent = d.sent === undefined ? prompt.userText : `${d.sent}\n---\n${prompt.userText}`;
      const r = await pickAndTest(deps.cloud, loaded.doc, c, prompt, now(), { previousSample: binding.sampleText });
      if (r.ok) {
        d.reasons.push('cloud re-located the price', 'healed');
        return { ok: true, values: r.values, binding: stamp(r.binding) };
      }
      failures.push(r.reason);
      d.reasons.push(r.stage === 'model' ? `cloud could not answer (${r.reason})` : `cloud pick failed (${r.reason})`);
    }
    return noPrice();
  };

  try {
    const main = await open(first);
    let values: ReadValues | undefined;
    let healed = binding;
    let l0 = readWithBinding(main.loaded.doc, binding);
    // A fetched page whose price now comes from its own scripts: read it once in a tab before healing.
    let tabRead: Read | undefined;
    if (!l0.ok) {
      snapshotMiss(deps, url, main.page, main.loaded.doc, l0.reason);
      if (first.mode === 'fetch' && deps.renders?.(url)) {
        d.reasons.push(`price rule failed (${l0.reason})`);
        const again = await fetchText(deps, url, 'render');
        if (!again.ok) {
          d.reasons.push(again.reason);
        } else if (again.mode === 'render') {
          d.reasons.push(RENDER_REASON);
          tabRead = await open(again);
          const l0r = readWithBinding(tabRead.loaded.doc, binding);
          // The rule works on the page as its scripts fill it in: from now on it is read that way.
          if (l0r.ok) healed = { ...binding, read: 'render' };
          else snapshotMiss(deps, url, again, tabRead.loaded.doc, l0r.reason);
          l0 = l0r;
        }
      }
    }
    if (l0.ok) {
      values = l0.value;
      d.reasons.push('price rule passed');
    } else {
      d.reasons.push(`price rule failed (${l0.reason})`);
      // Missed in both reads: the layout changed. Heal on the fetched page, so a page a fetch reads stays a fetched
      // rule; the tab read only when the fetched page has nothing to pick from or the pick there found no price.
      const order = tabRead ? [main, tabRead] : [main];
      for (const r of order) {
        const h = await heal(r);
        if (h.ok) { values = h.values; healed = h.binding; break; }
        if (!h.noPrice) break;
      }
      if (!values) return failed(level, 'Could not find the price on the page. It may have changed a lot.');
    }

    const below = values.price < target;
    if (below && !inst.state.belowNotified) {
      deps.notify({
        title: `Price dropped: ${values.priceText}`,
        body: `${inst.title}: now ${values.priceText}, below your ${formatPrice(target)}${values.inStock === false ? ' (out of stock)' : ''}.`,
        url,
      });
      d.reasons.push('alert sent');
    } else if (below) {
      d.reasons.push('already alerted for this drop');
    }
    const stock = values.inStock === undefined ? '' : values.inStock ? ', in stock' : ', out of stock';
    const result = `${values.priceText}${stock}: ${below ? 'below' : 'not below'} ${formatPrice(target)}`;
    const entry = finish(deps, inst, d, level === 'L0' ? 'check' : 'heal', level, true, result);
    return { entry, state: withLast({ ...inst.state, binding: healed, belowNotified: below }, entry), output: { price: values.price } };
  } finally {
    for (const r of reads) r.loaded.dispose();
  }
}

export async function runResultsWatch(deps: RunDeps, inst: Install): Promise<RunOutcome> {
  const now = deps.now ?? Date.now;
  const d: Draft = { t0: now(), calls: { L1: 0, L2: 0 }, reasons: [] };
  const url = String(inst.fields.url ?? '');
  const done = (level: LedgerLevel, ok: boolean, result: string, state: InstallState, step = 'check'): RunOutcome => {
    const entry = finish(deps, inst, d, step, level, ok, result);
    return { entry, state: withLast(state, entry) };
  };

  const page = await fetchText(deps, url);
  if (!page.ok) { d.reasons.push(page.reason); return done('L0', false, `Check failed: ${page.reason}.`, inst.state); }
  const doc = new DOMParser().parseFromString(page.html, 'text/html');
  const text = pageText(doc);
  const prev = inst.state.snapshot;
  if (prev === undefined) {
    d.reasons.push('first look saved');
    return done('L0', true, 'First look saved. Later checks compare with it.', { ...inst.state, snapshot: text });
  }
  if (prev === text) {
    d.reasons.push('page unchanged', 'no model needed');
    return done('L0', true, 'No change', inst.state);
  }

  const { added, removed } = lineDiff(prev, text);
  d.reasons.push(`page changed (${added.length} lines added, ${removed.length} removed)`);
  const recipe = catalogItem('results-watch')!.recipe;
  const step = aiStep(recipe, 'judge');
  const inputs: Record<string, Json> = {};
  for (const i of recipe.inputs) if (i.default !== undefined) inputs[i.key] = i.default;
  const scope: TemplateScope = {
    inputs: { ...inputs, url },
    steps: { page: { title: doc.title, text }, changed: { changed: true, added, removed } },
    run: { now: now(), id: d.t0.toString(36) },
  };
  const resolveText = (t: string) => toText(resolve(t, scope).value);
  const sent: string[] = [];
  const out = await createDemoRouter(deps, recipe.id, inst.allowCloud, { onSend: (t) => sent.push(t), ...askFirst(deps) }).runStep(step, resolveText(step.input), {
    runId: `${inst.id}-${d.t0}`, mode: 'foreground',
    recipe: { id: recipe.id, permissions: recipe.permissions, cloud: recipe.cloud }, bindings: {}, resolve: resolveText,
  });
  d.calls.L1 += out.calls.L1;
  d.calls.L2 += out.calls.L2;
  if (sent.length) d.sent = sent.join('\n---\n');
  // A failed step has no final level: it is L1 only if Nano was actually called.
  const level: LedgerLevel = out.level ?? (out.calls.L2 ? 'L2' : out.calls.L1 ? 'L1' : 'L0');
  if (!out.ok) {
    d.reasons.push(out.reason || 'Nano failed', out.error.message);
    // Keep the old snapshot so the next run looks at this change again.
    return done(level, false, 'Could not judge the change this time. Will try again next run.', inst.state, 'decide');
  }
  const v = out.value as { meaningful?: boolean; reason?: string };
  d.reasons.push(`${level === 'L2' ? 'cloud' : 'Nano'} decided: ${v.meaningful ? 'meaningful' : 'not meaningful'}`);
  if (v.meaningful) {
    deps.notify({ title: 'Results posted', body: `${inst.title}: ${v.reason ?? 'the page changed'}`, url });
    d.reasons.push('alert sent');
  }
  const result = v.meaningful ? `Meaningful: ${v.reason ?? ''}` : `Not meaningful: ${v.reason ?? ''}`;
  const r = done(level, true, result, { ...inst.state, snapshot: text }, 'decide');
  return { ...r, output: out.value };
}

/** Bill and reply transforms: the recipe's AI step through runAutomation (Nano, retry, cloud only if allowed). */
export async function runTransform(deps: RunDeps, inst: Install, text: string): Promise<RunOutcome & { report: RunReport }> {
  const now = deps.now ?? Date.now;
  const recipe = inst.recipe ?? catalogItem(inst.catalogId)?.recipe;
  if (!recipe) throw new Error(`no recipe for ${inst.catalogId}`);
  const t0 = now();
  const inputs = Object.fromEntries(Object.entries(inst.fields).map(([k, v]) => [k, v as Json]));
  const report = await runAutomation(deps, recipe, text, { allowCloud: inst.allowCloud, runId: `${inst.id}-${t0}`, inputs, ...askFirst(deps) });
  const ai = report.steps.filter((s) => s.kind.startsWith('ai.'));
  const last = ai[ai.length - 1];
  const level: LedgerLevel = report.calls.L2 ? 'L2' : report.calls.L1 ? 'L1' : 'L0';
  const d: Draft = { t0, calls: report.calls, reasons: ai.map((s) => s.reason).filter(Boolean) };
  const sent = ai.map((s) => s.sent).filter(Boolean).join('\n---\n');
  if (sent) d.sent = sent;
  const result = report.ok ? 'Passed the checks'
    : last?.failedChecks?.length ? `Failed checks: ${last.failedChecks.join(', ')}` : 'Did not pass the checks; see the reason';
  const entry = finish(deps, inst, d, last?.kind.replace('ai.', '') ?? 'run', level, report.ok, result);
  return { entry, state: withLast(inst.state, entry), report, ...(last?.output !== undefined && { output: last.output }) };
}

/** One scheduled run: a registered item's own run, else the built-in price check or results watch. */
export function runWatch(deps: RunDeps, inst: Install): Promise<RunOutcome> {
  const own = itemFor(inst.catalogId)?.run;
  if (own) return own(deps, inst);
  return inst.catalogId === 'price-drop' ? runPriceCheck(deps, inst) : runResultsWatch(deps, inst);
}

/** One run on pasted text: a registered item's own, else the recipe's AI steps. */
export function runManual(deps: RunDeps, inst: Install, text: string): Promise<RunOutcome> {
  const own = itemFor(inst.catalogId)?.runText;
  return own ? own(deps, inst, text) : runTransform(deps, inst, text);
}

/** Installed but not runnable until setup finishes: kept off the schedule and shown as "Needs setup". */
export const needsSetup = (inst: Install): boolean =>
  inst.catalogId === 'price-drop' ? !inst.state.binding : itemFor(inst.catalogId)?.needsSetup?.(inst) ?? false;
