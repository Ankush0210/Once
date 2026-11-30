// What the marketing site may show as numbers and log lines. Live numbers come only from this browser's Activity
// ledger (the one the app writes); anything else is a labelled sample. The DEV-only fixture seeds that same ledger
// with `fx-` installs, so its rows are labelled as fixture data, never as the viewer's own runs.
import type { LedgerEntry } from '../storage';

export type LedgerSource = 'device' | 'fixture' | 'empty';

export function ledgerSource(all: LedgerEntry[]): LedgerSource {
  if (all.length === 0) return 'empty';
  return all.some((e) => e.installId.startsWith('fx-')) ? 'fixture' : 'device';
}

export type SiteRun = Pick<LedgerEntry, 'at' | 'automation' | 'step' | 'level' | 'ms' | 'ok' | 'reason' | 'calls' | 'sent' | 'simulated'> & {
  /** An illustrative row, not a run in this browser. It carries no time: we never print made-up latencies. */
  sample?: true;
};

const MIN = 60_000;

// What the cloud is sent at price setup: the page title and host, then a short list of candidate lines (the real
// prompt shape). On the deployed site the host is this site's own; on a dev machine it reads "demo shop".
const host = () => {
  const h = typeof location === 'undefined' ? '' : location.host;
  return !h || /^(localhost|127\.|\[::1\])/.test(h) ? 'demo shop' : h;
};
const setupSent = () => [
  `Page: Blue enamel kettle (${host()})`,
  'Candidates (id|role|name|region|near):',
  'c1|generic|$24.99|main|near:Blue enamel kettle In stock A 1.7 litre stovetop kettle with',
  'c2|generic|In stock|main|near:Blue enamel kettle $24.99 A 1.7 litre stovetop kettle with a',
  'c3|generic|A 1.7 litre stovetop kettle with a cool-touch handle and a whistle.|main|near:Blue enamel kettle $24.99 In stock',
  'c4|generic|Free delivery on orders over $40.00.|main|near:Blue enamel kettle $24.99 In stock A 1.7 litre stovetop kett',
].join('\n');

const none = { L1: 0, L2: 0 };
const nano = { L1: 1, L2: 0 };

/**
 * Illustrative runs in the shape of real ledger entries (the same story the demo fixture seeds), oldest first.
 * No row has a time (ms 0, shown as "—"): no duration on this page is invented, code checks included.
 */
const SAMPLE: (Omit<SiteRun, 'at' | 'sent' | 'ms'> & { ago: number; sendsSetup?: true })[] = [
  { ago: 58, automation: 'Price drop alert', step: 'setup', level: 'L2', ok: true, calls: { L1: 0, L2: 1 }, reason: '4 candidate lines → cloud picked c1 → code built the rule → live test passed', sendsSetup: true },
  { ago: 41, automation: 'Results posted watcher', step: 'check', level: 'L0', ok: true, calls: none, reason: 'first look saved' },
  { ago: 38, automation: 'Price drop alert', step: 'check', level: 'L0', ok: true, calls: none, reason: 'price rule passed → alert sent' },
  { ago: 35, automation: 'Results posted watcher', step: 'check', level: 'L0', ok: true, calls: none, reason: 'page unchanged → no model needed' },
  { ago: 32, automation: 'Bill to calendar reminder', step: 'extract', level: 'L1', ok: true, calls: nano, reason: 'Gemini Nano answered → grounded check passed' },
  { ago: 29, automation: 'Price drop alert', step: 'check', level: 'L0', ok: true, calls: none, reason: 'price rule passed → already alerted for this drop' },
  { ago: 26, automation: 'Results posted watcher', step: 'decide', level: 'L1', ok: true, calls: nano, reason: 'page changed → Nano decided: not meaningful' },
  { ago: 22, automation: 'Results posted watcher', step: 'check', level: 'L0', ok: false, calls: none, reason: 'could not load the page (the server answered 503)' },
  { ago: 14, automation: 'Polite reply', step: 'rewrite', level: 'L1', ok: true, calls: nano, reason: 'Gemini Nano answered → facts kept' },
  { ago: 11, automation: 'Price drop alert', step: 'check', level: 'L0', ok: true, calls: none, reason: 'price rule passed → already alerted for this drop' },
  { ago: 7, automation: 'Results posted watcher', step: 'check', level: 'L0', ok: true, calls: none, reason: 'page unchanged → no model needed' },
  { ago: 4, automation: 'Price drop alert', step: 'heal', level: 'L1', ok: true, calls: nano, reason: 'price rule failed (the saved line moved) → Nano re-located the price → healed' },
  { ago: 1, automation: 'Results posted watcher', step: 'check', level: 'L0', ok: true, calls: none, reason: 'page unchanged → no model needed' },
];

export function sampleRuns(now: number): SiteRun[] {
  return SAMPLE.map(({ ago, sendsSetup, ...r }) => ({ ...r, at: now - ago * MIN, ms: 0, sample: true as const, ...(sendsSetup && { sent: setupSent() }) }));
}

export const modelCalls = (r: Pick<SiteRun, 'calls'>) => r.calls.L1 + r.calls.L2;

/**
 * What the "took" column may show. A time is printed only for a run that really happened in this browser:
 * an illustrative sample shows "—", and so does a simulated (dev fixture) run, the same rule the app's Activity uses.
 */
export const timed = (r: SiteRun): boolean => !r.simulated && !r.sample;
