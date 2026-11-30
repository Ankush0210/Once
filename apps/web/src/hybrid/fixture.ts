// DEV ONLY: hybrid.html?fixture=1. Swaps the real AI clients for scripted FakeAIClients and seeds this browser's
// storage with believable installs and activity, so every view can be screenshotted in headless Chromium (which has
// neither Gemini Nano nor cloud access). Loaded only through a dynamic import behind import.meta.env.DEV in main.tsx.
// Overwrites the page's localStorage on each fixture load.
import { createQuotaStore, FakeAIClient, type FakeRule } from '@once/ai';
import type { Recipe } from '@once/spec';
import type { AppDeps } from './app-deps';
import { buildCandidates } from './candidates';
import { catalogItem, demoUrl } from './catalog';
import { setupPrice, type SetupDeps } from './configure-price';
import { runResultsWatch } from './runs';
import { DEFAULT_DESCRIPTION } from './samples';
import { saveInstalls, saveLedger, uid, type Install, type LedgerEntry, type LedgerLevel } from './storage';

const MIN = 60_000;

/** Nano's scripted answers: each sample bill, the polite reply, the results judge. */
const BILL_ANSWERS: FakeRule[] = [
  { match: /Northfield Water/, json: { biller: 'Northfield Water Services', amount: 48.2, currency: 'USD', dueDate: '2026-12-05' } },
  { match: /LAKEVIEW ELECTRIC/, json: { biller: 'LAKEVIEW ELECTRIC CO-OP', amount: 112.75, currency: 'USD', dueDate: '2026-12-09' } },
  { match: /Harbor Lane Internet/, json: { biller: 'Harbor Lane Internet', amount: 43.19, currency: 'USD', dueDate: '2026-12-12' } },
  { match: /Maple Court Apartments/, json: { biller: 'Maple Court Apartments', amount: 1250, currency: 'USD', dueDate: '2026-12-01' } },
  { match: /Riverside Family Dental/, json: { biller: 'Riverside Family Dental', amount: 65, currency: 'USD', dueDate: '2026-12-15' } },
];
const OTHER_ANSWERS: FakeRule[] = [
  { match: /invoice/i, json: { text: 'Hi! I have asked for the invoice a few times now. Could you please send it today? Otherwise I will need to cancel the order. Thank you.' } },
  { match: /meaningful/i, json: { meaningful: false, reason: 'Only the "last checked" time changed.' } },
];

/** The model's pick reply naming the lines whose text is `price` and `stock`, on the page as the app renders it. */
async function picksOn(deps: AppDeps, html: string, price: string, stock: string) {
  const loaded = await deps.loadDoc(html, demoUrl('product'));
  try {
    const { outline } = buildCandidates(loaded.doc, demoUrl('product'));
    const cid = (t: string) => outline.candidates.find((c) => c.name === t)?.cid ?? 'none';
    return { picks: [{ key: 'price', cid: cid(price) }, { key: 'stock', cid: cid(stock) }] };
  } finally {
    loaded.dispose();
  }
}

/** The custom recipe shown on the Create tab: the bill transform under its own name. */
function createdRecipe(): Recipe {
  const r = catalogItem('bill-reminder')!.recipe;
  return { ...r, id: 'my-bill-reminder', title: 'My bill reminder', description: 'Pulls the biller, amount, currency and due date out of a pasted bill, then makes a calendar file.' } as Recipe;
}

interface Row { ago: number; install: Install; step: string; level: LedgerLevel; ok: boolean; result: string; reason: string; ms: number; calls?: { L1: number; L2: number }; sent?: string }

function entry(now: number, r: Row): LedgerEntry {
  const calls = r.calls ?? { L1: r.level === 'L1' ? 1 : 0, L2: r.level === 'L2' ? 1 : 0 };
  return {
    id: uid('run'), at: now - r.ago * MIN, installId: r.install.id, automation: r.install.title, step: r.step, level: r.level,
    ms: r.ms, ok: r.ok, result: r.result, reason: r.reason, calls, ...(r.sent !== undefined && { sent: r.sent }),
    // No model ran for a seeded row either: any row that names a model call is labelled simulated.
    ...(calls.L1 + calls.L2 > 0 && { simulated: true }),
  };
}

/**
 * Seeds storage and returns deps whose AI is scripted. Price setup runs for real against the demo product page
 * (with a scripted cloud pick), so the saved rule works when the in-page schedule fires during a screenshot.
 */
export async function prepareFixture(base: AppDeps, now = Date.now()): Promise<AppDeps> {
  const { log: _log, ...rest } = base;
  const device = new FakeAIClient('L1', [...BILL_ANSWERS, ...OTHER_ANSWERS]);
  const cloud = new FakeAIClient('L2', []);
  const deps: AppDeps = {
    ...rest, device, cloud, builderCloud: cloud, simulated: true,
    // Its own in-memory quota: fixture loads must not spend (or be blocked by) the page's saved cloud quota.
    quota: createQuotaStore({ limits: () => base.policy.quotas }),
    nano: { status: async () => ({ state: 'available' }), prepare: async () => {} },
    cloudStatus: async () => ({ ok: true }),
  };
  const quiet = { ...deps, notify: () => {} };

  // The price pick for the page as it is now (setup in the dialog uses the same script after Allow).
  let html = '';
  try { html = await base.fetchPage(demoUrl('product')); } catch { /* setup below fails and the card says "Needs setup" */ }
  const state = await (base.demo?.get() ?? Promise.reject(new Error('no demo pages'))).catch(() => ({ price: 24.99, inStock: true }));
  const priceText = `$${state.price.toFixed(2)}`;
  const picks = html ? await picksOn(base, html, priceText, state.inStock ? 'In stock' : 'Out of stock') : undefined;
  const pickRules: FakeRule[] = picks ? [{ match: /price/i, json: picks }] : [];
  cloud.setScript(picks ? [{ json: picks }] : []);
  device.setScript([...BILL_ANSWERS, ...OTHER_ANSWERS, ...pickRules]);

  const target = Math.max(1, Math.ceil(state.price + 0.01));
  const price: Install = {
    id: 'fx-price', catalogId: 'price-drop', title: 'Price drop alert', fields: { url: demoUrl('product'), target, every: 2 },
    allowCloud: true, paused: false, createdAt: now - 60 * MIN, state: {},
  };
  const results: Install = {
    id: 'fx-results', catalogId: 'results-watch', title: 'Results posted watcher', fields: { url: demoUrl('results'), every: 2 },
    allowCloud: false, paused: false, createdAt: now - 55 * MIN, state: {},
  };
  const bill: Install = {
    id: 'fx-bill', catalogId: 'bill-reminder', title: 'Bill to calendar reminder', fields: {},
    allowCloud: false, paused: false, createdAt: now - 45 * MIN, state: {},
  };
  const create: Install = { ...bill, id: 'create', title: 'My bill reminder' };

  const setup = await setupPrice({ ...quiet, confirmCloud: async () => true } as SetupDeps, { id: price.id, title: price.title, url: String(price.fields.url) });
  const first = await runResultsWatch(quiet, results).catch(() => undefined);
  const below = `${priceText}, in stock: below ${target.toFixed(2)}`;

  const rows: Row[] = [
    { ago: 41, install: results, step: 'check', level: 'L0', ok: true, result: 'First look saved. Later checks compare with it.', reason: 'first look saved', ms: 38 },
    { ago: 38, install: price, step: 'check', level: 'L0', ok: true, result: below, reason: 'price rule passed → alert sent', ms: 46 },
    { ago: 35, install: results, step: 'check', level: 'L0', ok: true, result: 'No change', reason: 'page unchanged → no model needed', ms: 31 },
    { ago: 32, install: bill, step: 'extract', level: 'L1', ok: true, result: 'Passed the checks', reason: 'Gemini Nano answered → grounded check passed', ms: 1840 },
    { ago: 29, install: price, step: 'check', level: 'L0', ok: true, result: below, reason: 'price rule passed → already alerted for this drop', ms: 42 },
    { ago: 26, install: results, step: 'decide', level: 'L1', ok: true, result: 'Not meaningful: Only the "last checked" time changed.', reason: 'page changed (1 lines added, 1 removed) → Nano decided: not meaningful', ms: 2310 },
    { ago: 22, install: results, step: 'check', level: 'L0', ok: false, result: 'Check failed: could not load the page (the server answered 503).', reason: 'could not load the page (the server answered 503)', ms: 15 },
    {
      ago: 18, install: create, step: 'build', level: 'L2', ok: true, result: 'Built "My bill reminder"', ms: 21400, calls: { L1: 0, L2: 2 },
      reason: `${deps.policy.builderModel} planned and drafted in 2 cloud calls; the validator checked it`, sent: `${DEFAULT_DESCRIPTION}\n---\n${DEFAULT_DESCRIPTION}`,
    },
    { ago: 14, install: create, step: 'try', level: 'L1', ok: true, result: 'Passed the checks', reason: 'Gemini Nano answered → grounded check passed', ms: 1610 },
    { ago: 11, install: price, step: 'check', level: 'L0', ok: true, result: below, reason: 'price rule passed → already alerted for this drop', ms: 40 },
    { ago: 7, install: results, step: 'check', level: 'L0', ok: true, result: 'No change', reason: 'page unchanged → no model needed', ms: 29 },
    { ago: 4, install: price, step: 'heal', level: 'L1', ok: true, result: below, reason: 'price rule failed (the saved line moved) → Nano re-located the price → healed → already alerted for this drop', ms: 2650 },
    { ago: 1, install: results, step: 'check', level: 'L0', ok: true, result: 'No change', reason: 'page unchanged → no model needed', ms: 27 },
  ];
  const ledger = [{ ...setup.entry, at: now - 58 * MIN, ...(setup.entry.calls.L1 + setup.entry.calls.L2 > 0 && { simulated: true }) }, ...rows.map((r) => entry(now, r))].sort((a, b) => a.at - b.at);
  const lastOf = (id: string) => {
    const e = [...ledger].reverse().find((x) => x.installId === id);
    return e && { at: e.at, ok: e.ok, level: e.level, result: e.result };
  };

  const installs: Install[] = [
    { ...price, state: { ...(setup.ok && { binding: { ...setup.binding, healedAt: now - 4 * MIN } }), belowNotified: true, ...(setup.ok && { last: lastOf(price.id)! }) } },
    { ...results, state: { ...(first?.state ?? {}), last: lastOf(results.id)! } },
    { ...bill, state: { last: lastOf(bill.id)! } },
  ];

  saveInstalls(installs);
  saveLedger(ledger);
  try {
    localStorage.setItem('once.hybrid.recipe', JSON.stringify(createdRecipe()));
    localStorage.setItem('once.tab', 'store');
  } catch { /* the page still renders */ }
  // Fresh scripts for what the viewer does next (the setup above used some rules).
  device.setScript([...BILL_ANSWERS, ...OTHER_ANSWERS, ...pickRules]);
  cloud.setScript(picks ? [{ json: picks }] : []);
  return deps;
}
