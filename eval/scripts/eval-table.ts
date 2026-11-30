// pnpm eval:table [results file]: rewrites the README's eval table (between <!-- eval:start --> and
// <!-- eval:end -->) from the newest eval/results/YYYY-MM-DD*.json, or from the file given. Every number comes
// from the results file as the eval page wrote it (LLD §12); this script only formats them. The newest
// eval/results/app-YYYY-MM-DD.json (app-runs.ts: the Once page's own runs on the demo pages) is added below it.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { newestAppRuns, parseAppRuns, renderAppTable } from './app-runs';

export const START = '<!-- eval:start -->';
export const END = '<!-- eval:end -->';
export const EMPTY = '_No eval results committed yet._';

type Level = 'L0' | 'L1' | 'L2';
interface Pass { n: number; pass: number }

/** The fields of a results file the table reads (the eval page writes more). */
export interface TableRecipe {
  id: string;
  version: string;
  kind?: string;
  n: number;
  pass: number;
  levels: Record<Level, number>;
  medianMs?: Partial<Record<Level, number>>;
  configure?: { ok: number; level: Level; L2Calls: number };
  variants?: Partial<Record<'L0' | 'L1' | 'L2' | 'v1' | 'v2' | 'v1-nodevice' | 'v2-nodevice', Pass>>;
  calls?: { L1: number; L2: number };
  /** Cases the live eval could not run (not in n). */
  skipped?: { id: string; reason: string }[];
}

export interface TableFile {
  date: string;
  chrome?: string;
  sdk?: string;
  cloudModel?: string;
  machine?: string;
  deviceAvailable?: boolean;
  complete?: boolean;
  recipes: TableRecipe[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** Parses and checks a results file; throws with the file name and the first problem. */
export function parseResults(text: string, name: string): TableFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`${name}: not JSON (${e instanceof Error ? e.message : String(e)})`);
  }
  const bad = (what: string): never => { throw new Error(`${name}: ${what}`); };
  if (!isObj(raw)) return bad('expected an object');
  if (typeof raw.date !== 'string') bad('"date" is missing');
  if (!Array.isArray(raw.recipes)) bad('"recipes" is missing');
  (raw.recipes as unknown[]).forEach((r, i) => {
    const at = `recipes[${i}]`;
    if (!isObj(r) || typeof r.id !== 'string') return bad(`${at}.id is missing`);
    if (!isCount(r.n) || !isCount(r.pass) || r.pass > r.n) bad(`${r.id}: "n" and "pass" must be counts with pass ≤ n`);
    if (!isObj(r.levels) || !(['L0', 'L1', 'L2'] as const).every((l) => isCount((r.levels as Record<string, unknown>)[l]))) {
      bad(`${r.id}: "levels" needs L0, L1 and L2 counts`);
    }
  });
  return raw as unknown as TableFile;
}

/** The newest results file in `dir` (YYYY-MM-DD*.json, by name), or null. */
export function newestResults(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}.*\.json$/.test(f)).sort();
  return files.length ? join(dir, files[files.length - 1]!) : null;
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const pct = (k: number, n: number) => (n > 0 ? `${Math.round((k / n) * 100)}%` : '–');
const ratio = (p?: Pass) => (p ? `${p.pass}/${p.n}` : '–');
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const LEVELS: Level[] = ['L0', 'L1', 'L2'];

function medians(r: TableRecipe): string {
  const parts = LEVELS.filter((l) => r.medianMs?.[l] !== undefined).map((l) => `${l} ${ms(r.medianMs![l]!)}`);
  return parts.length ? parts.join(' · ') : '–';
}

function setup(r: TableRecipe): string {
  if (!r.configure) return '–';
  const c = r.configure;
  return c.ok ? `${c.level}, ${c.L2Calls} cloud call${c.L2Calls === 1 ? '' : 's'}` : `failed (${c.level})`;
}

const isAct = (r: TableRecipe) => r.kind === 'act';

/** The Markdown that goes between the markers. `source` is the results file's path as the README links it. */
export function renderTable(file: TableFile, source: string): string {
  const rs = file.recipes;
  const n = rs.reduce((s, r) => s + r.n, 0);
  const pass = rs.reduce((s, r) => s + r.pass, 0);
  const lv = (l: Level) => rs.reduce((s, r) => s + r.levels[l], 0);
  const cloudCalls = rs.every((r) => r.calls) ? rs.reduce((s, r) => s + r.calls!.L2, 0) : undefined;
  const about = [
    file.chrome && `Chrome ${file.chrome}`, file.sdk && `Firebase JS SDK ${file.sdk}`,
    file.cloudModel && `cloud model ${file.cloudModel}`, file.machine,
  ].filter(Boolean).join(', ');
  const lines = [
    `Eval of ${file.date} from [\`${source}\`](${source})${about ? `: ${cell(about)}` : ''}.`,
    `${n} cases in ${rs.length} recipes, ${pass} passed (${pct(pass, n)})${cloudCalls !== undefined ? `, ${cloudCalls} cloud calls in all` : ''}.`,
  ];
  if (file.complete === false) lines.push('', '**Partial run:** the eval was stopped before every case ran.');
  if (file.deviceAvailable === false) lines.push('', '**Gemini Nano was not available during this run**, so the on-device numbers are failures, not measurements.');
  lines.push(
    '',
    '| Recipe | Kind | Cases | Pass | Rules (L0) | Nano (L1) | Cloud (L2) | Median time | Nano only | Cloud only | v2 layout (no device) | Setup |',
    '|---|---|--:|--:|--:|--:|--:|---|--:|--:|--:|---|',
  );
  for (const r of rs) {
    lines.push(`| ${cell(r.id)} ${cell(r.version ?? '')} | ${cell(r.kind ?? '–')} | ${r.n} | ${r.pass} (${pct(r.pass, r.n)}) | ${pct(r.levels.L0, r.n)} | ${pct(r.levels.L1, r.n)} | ${pct(r.levels.L2, r.n)} | ${medians(r)} | ${isAct(r) ? '–' : ratio(r.variants?.L1)} | ${isAct(r) ? '–' : ratio(r.variants?.L2)} | ${isAct(r) ? `${ratio(r.variants?.v2)} (${ratio(r.variants?.['v2-nodevice'])})` : '–'} | ${setup(r)} |`);
  }
  lines.push(`| **All** | | ${n} | ${pass} (${pct(pass, n)}) | ${pct(lv('L0'), n)} | ${pct(lv('L1'), n)} | ${pct(lv('L2'), n)} | | | | | |`);
  const skipped = rs.filter((r) => r.skipped?.length);
  if (skipped.length) {
    lines.push('', `Not run live (they need page snapshots the live demo apps don't serve; the fake-tab recipe tests cover them): ${
      skipped.map((r) => `${cell(r.id)} ${r.skipped!.length} case${r.skipped!.length === 1 ? '' : 's'}`).join(', ')}.`);
  }
  lines.push(
    '',
    'Rules, Nano and Cloud: the share of cases by the highest level the full ladder needed (binding rules, then Gemini Nano, then the cloud). '
    + 'Nano only and Cloud only: the same data cases with one model and no binding. '
    + 'v2 layout: act dry runs on the renamed demo layout with Nano on (and off). Setup: the level and cloud calls configure needed.',
  );
  return lines.join('\n');
}

/** Replaces the text between the markers; adds a "Measured results" section with the markers when they are missing. */
export function replaceBlock(readme: string, block: string): string {
  const s = readme.indexOf(START);
  const e = readme.indexOf(END);
  if (s === -1 || e === -1 || e < s) {
    return `${readme.replace(/\s*$/, '')}\n\n## Measured results\n\n${START}\n${block}\n${END}\n`;
  }
  return `${readme.slice(0, s + START.length)}\n${block}\n${readme.slice(e)}`;
}

/** Rewrites README.md in `root` from `resultsFile` (default: the newest in eval/results). */
export function updateReadme(root: string, resultsFile?: string): { readme: string; source: string | null; app: string | null; changed: boolean } {
  const readmePath = join(root, 'README.md');
  const file = resultsFile ? resolve(root, resultsFile) : newestResults(join(root, 'eval', 'results'));
  const before = readFileSync(readmePath, 'utf8');
  const rel = (f: string) => relative(root, f).split('\\').join('/');
  const parts: string[] = [];
  let source: string | null = null;
  if (file) {
    source = rel(file);
    parts.push(renderTable(parseResults(readFileSync(file, 'utf8'), source), source));
  }
  const appFile = newestAppRuns(join(root, 'eval', 'results'));
  const app = appFile ? rel(appFile) : null;
  if (appFile && app) parts.push(renderAppTable(parseAppRuns(readFileSync(appFile, 'utf8'), app), app));
  const after = replaceBlock(before, parts.length ? parts.join('\n\n') : EMPTY);
  if (after !== before) writeFileSync(readmePath, after);
  return { readme: after, source, app, changed: after !== before };
}

export function main(argv: string[], root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')): number {
  try {
    const r = updateReadme(root, argv[0]);
    const from = [r.source, r.app].filter(Boolean).join(' and ');
    if (!from) console.log('eval:table: no results file in eval/results yet; the README says so.');
    else console.log(`eval:table: README ${r.changed ? 'updated' : 'already up to date'} from ${from}`);
    return 0;
  } catch (e) {
    console.error(`eval:table: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
