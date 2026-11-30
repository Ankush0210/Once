// pnpm exec tsx eval/scripts/app-runs.ts [log] [--since <ISO time>] [--chrome <v>] [--machine <text>] [--demo-host <host>]
//
// Real runs of the Once page's own automations, as its Activity ledger recorded them. The web dev server appends
// every ledger entry to .build/hybrid-runs.json (apps/web/vite.config.ts, hybridLog). This script keeps the entries
// of a session on our demo pages and writes their counts to eval/results/app-YYYY-MM-DD.json; `pnpm eval:table`
// then puts them in the README. No text from a run (results, reasons, what was sent, page addresses) goes into the
// file: only counts, levels and times. The recipe eval (eval-table.ts) measures pass rates; this measures what the
// app itself does on every check: which level each run needed and how long it took.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

type Level = 'L0' | 'L1' | 'L2';
const LEVELS: Level[] = ['L0', 'L1', 'L2'];

/** One `type: "ledger"` line of the dev log (LedgerEntry in apps/web/src/hybrid/storage.ts, plus dev-only extras). */
interface LogEntry {
  at: number;
  installId: string;
  automation: string;
  step: string;
  level: Level;
  ms: number;
  ok: boolean;
  calls: { L1: number; L2: number };
  result?: string;
  reason?: string;
  sent?: string;
  url?: string;
  simulated?: boolean;
  /** Set by the extension: "extension-panel" or "extension-background". Absent: the Once page. */
  source?: string;
}

export interface AppGroup {
  automation: string;
  step: string;
  runs: number;
  ok: number;
  levels: Record<Level, number>;
  /** Median and count of the passed runs' times, per level. */
  ms: Partial<Record<Level, { n: number; median: number }>>;
  calls: { L1: number; L2: number };
}

export interface AppRunsFile {
  kind: 'app-runs';
  date: string;
  chrome?: string;
  machine?: string;
  from: string;
  to: string;
  totals: { runs: number; ok: number; levels: Record<Level, number>; calls: { L1: number; L2: number }; where: Record<string, number> };
  excluded: { simulated: number; fixture: number; otherSites: number; beforeSince: number };
  groups: AppGroup[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLevel = (v: unknown): v is Level => v === 'L0' || v === 'L1' || v === 'L2';

function isEntry(v: unknown): v is LogEntry {
  return isObj(v) && v.type === 'ledger' && typeof v.at === 'number' && typeof v.installId === 'string'
    && typeof v.automation === 'string' && typeof v.step === 'string' && isLevel(v.level)
    && typeof v.ms === 'number' && v.ms >= 0 && typeof v.ok === 'boolean'
    && isObj(v.calls) && typeof v.calls.L1 === 'number' && typeof v.calls.L2 === 'number';
}

const LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

/** Hosts an entry names: its page address, and "https://host" or "(host)" in what it sent or said. */
export function hostsOf(e: LogEntry): string[] {
  const hosts: string[] = [];
  if (e.url) {
    try { hosts.push(new URL(e.url).host.toLowerCase()); } catch { hosts.push('(bad url)'); }
  }
  const text = [e.sent, e.result, e.reason].filter(Boolean).join('\n');
  for (const m of text.matchAll(/https?:\/\/([^\s/()"'<>]+)/gi)) hosts.push(m[1]!.toLowerCase());
  for (const m of text.matchAll(/\(((?:[a-z0-9-]+\.)+[a-z]{2,}|localhost)(?::\d+)?\)/gi)) hosts.push(m[1]!.toLowerCase());
  return hosts;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

const localDate = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export interface BuildOpts { since?: number; chrome?: string; machine?: string; demoHosts?: string[] }

/**
 * The results file from the dev log's entries. Left out: simulated runs (the DEV fixture's scripted models), the
 * fixture's own `fx-` installs, runs before `since`, and every run of an automation that named a host other than
 * this machine or `demoHosts` (a real site can't be in the video or its numbers).
 */
export function buildAppRuns(log: unknown[], o: BuildOpts = {}): AppRunsFile {
  const entries = log.filter(isEntry);
  const demo = (h: string) => LOCAL.test(h) || (o.demoHosts ?? []).includes(h);
  const otherSite = new Set(entries.filter((e) => hostsOf(e).some((h) => !demo(h))).map((e) => e.installId));
  const excluded = { simulated: 0, fixture: 0, otherSites: 0, beforeSince: 0 };
  const kept = entries.filter((e) => {
    if (o.since !== undefined && e.at < o.since) { excluded.beforeSince++; return false; }
    if (e.simulated) { excluded.simulated++; return false; }
    if (e.installId.startsWith('fx-')) { excluded.fixture++; return false; }
    if (otherSite.has(e.installId)) { excluded.otherSites++; return false; }
    return true;
  });
  if (!kept.length) throw new Error('no runs left to count (see "left out" above); run the session on the demo pages first');

  const byKey = new Map<string, LogEntry[]>();
  for (const e of kept) {
    const k = `${e.automation}\u0000${e.step}`;
    byKey.set(k, [...(byKey.get(k) ?? []), e]);
  }
  const zero = (): Record<Level, number> => ({ L0: 0, L1: 0, L2: 0 });
  const groups: AppGroup[] = [...byKey.values()].map((es) => {
    const levels = zero();
    for (const e of es) levels[e.level]++;
    const ms: AppGroup['ms'] = {};
    for (const l of LEVELS) {
      const t = es.filter((e) => e.ok && e.level === l).map((e) => e.ms);
      if (t.length) ms[l] = { n: t.length, median: median(t) };
    }
    return {
      automation: es[0]!.automation, step: es[0]!.step, runs: es.length, ok: es.filter((e) => e.ok).length, levels, ms,
      calls: { L1: es.reduce((s, e) => s + e.calls.L1, 0), L2: es.reduce((s, e) => s + e.calls.L2, 0) },
    };
  }).sort((a, b) => a.automation.localeCompare(b.automation) || a.step.localeCompare(b.step));

  const levels = zero();
  const where: Record<string, number> = {};
  for (const e of kept) {
    levels[e.level]++;
    const w = e.source ?? 'once-page';
    where[w] = (where[w] ?? 0) + 1;
  }
  const ats = kept.map((e) => e.at);
  const to = Math.max(...ats);
  return {
    kind: 'app-runs', date: localDate(to),
    ...(o.chrome ? { chrome: o.chrome } : {}), ...(o.machine ? { machine: o.machine } : {}),
    from: new Date(Math.min(...ats)).toISOString(), to: new Date(to).toISOString(),
    totals: {
      runs: kept.length, ok: kept.filter((e) => e.ok).length, levels,
      calls: { L1: groups.reduce((s, g) => s + g.calls.L1, 0), L2: groups.reduce((s, g) => s + g.calls.L2, 0) },
      where,
    },
    excluded, groups,
  };
}

/** Parses and checks an app-runs file; throws with the file name and the first problem. */
export function parseAppRuns(text: string, name: string): AppRunsFile {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { throw new Error(`${name}: not JSON (${e instanceof Error ? e.message : String(e)})`); }
  if (!isObj(raw) || raw.kind !== 'app-runs' || typeof raw.date !== 'string' || !isObj(raw.totals) || !Array.isArray(raw.groups)) {
    throw new Error(`${name}: not an app-runs file`);
  }
  for (const g of raw.groups as unknown[]) {
    if (!isObj(g) || typeof g.automation !== 'string' || typeof g.runs !== 'number' || !isObj(g.levels) || !isObj(g.ms)) {
      throw new Error(`${name}: a group is malformed`);
    }
  }
  return raw as unknown as AppRunsFile;
}

/** The newest eval/results/app-YYYY-MM-DD*.json, or null. */
export function newestAppRuns(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => /^app-\d{4}-\d{2}-\d{2}.*\.json$/.test(f)).sort();
  return files.length ? join(dir, files[files.length - 1]!) : null;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const pct = (k: number, n: number) => (n > 0 ? `${Math.round((k / n) * 100)}%` : '–');
const fmt = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const NAME: Record<Level, string> = { L0: 'no model', L1: 'Nano', L2: 'cloud' };

/** The README Markdown for an app-runs file (eval-table.ts puts it inside the eval block). */
export function renderAppTable(f: AppRunsFile, source: string): string {
  const t = f.totals;
  const about = [f.chrome && `Chrome ${f.chrome}`, f.machine].filter(Boolean).join(', ');
  const lines = [
    `App runs of ${f.date} from [\`${source}\`](${source})${about ? ` (${cell(about)})` : ''}: the Once page's own automations on the demo pages, as its Activity ledger recorded them.`,
    `${t.runs} runs, ${t.ok} passed. By level: ${LEVELS.map((l) => `${NAME[l]} ${t.levels[l]} (${pct(t.levels[l], t.runs)})`).join(', ')}. Model calls: ${t.calls.L1} on device, ${t.calls.L2} to the cloud.`,
    '',
    '| Automation | Step | Runs | Passed | No model (L0) | Nano (L1) | Cloud (L2) | Median time of passed runs | Cloud calls |',
    '|---|---|--:|--:|--:|--:|--:|---|--:|',
  ];
  for (const g of f.groups) {
    const times = LEVELS.filter((l) => g.ms[l]).map((l) => `${l} ${fmt(g.ms[l]!.median)} (n ${g.ms[l]!.n})`).join(' · ') || '–';
    lines.push(`| ${cell(g.automation)} | ${cell(g.step)} | ${g.runs} | ${g.ok} | ${g.levels.L0} | ${g.levels.L1} | ${g.levels.L2} | ${times} | ${g.calls.L2} |`);
  }
  lines.push('', 'Times are whole runs, reading the page included. A run counts once, at the highest level it used. Passed: the run finished and its code checks passed; it is not graded against expected answers (the recipe eval is).');
  return lines.join('\n');
}

function args(argv: string[]): { log?: string; since?: number; chrome?: string; machine?: string; demoHosts: string[] } {
  const out: ReturnType<typeof args> = { demoHosts: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--since') {
      const t = Date.parse(value());
      if (Number.isNaN(t)) throw new Error('--since needs a date and time, for example 2026-11-30T09:00:00+05:30');
      out.since = t;
    } else if (a === '--chrome') out.chrome = value();
    else if (a === '--machine') out.machine = value();
    else if (a === '--demo-host') out.demoHosts.push(value().toLowerCase());
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else out.log = a;
  }
  return out;
}

export function main(argv: string[], root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')): number {
  try {
    const a = args(argv);
    const logPath = resolve(root, a.log ?? '.build/hybrid-runs.json');
    if (!existsSync(logPath)) throw new Error(`${logPath} not found: run the session with pnpm dev:web, which writes it`);
    const log: unknown = JSON.parse(readFileSync(logPath, 'utf8'));
    if (!Array.isArray(log)) throw new Error(`${logPath}: expected a JSON array`);
    const f = buildAppRuns(log, a);
    const out = join(root, 'eval', 'results', `app-${f.date}.json`);
    if (existsSync(out)) throw new Error(`eval/results/app-${f.date}.json exists; keep it, and move the new log aside or rename the old file`);
    writeFileSync(out, `${JSON.stringify(f, null, 2)}\n`);
    const x = f.excluded;
    console.log(`app-runs: ${f.totals.runs} runs → eval/results/app-${f.date}.json (left out: ${x.simulated} simulated, ${x.fixture} fixture, ${x.otherSites} on other sites, ${x.beforeSince} before --since). Now run pnpm eval:table.`);
    return 0;
  } catch (e) {
    console.error(`app-runs: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
