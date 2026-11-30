// app-runs.ts: counts from the dev log of the Once page's ledger, with no run text in the file, and the README block.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAppRuns, hostsOf, main, newestAppRuns, parseAppRuns, renderAppTable } from './app-runs';
import { END, START, updateReadme } from './eval-table';

const T0 = Date.parse('2026-11-30T10:00:00Z');
let n = 0;
const entry = (o: Record<string, unknown> = {}) => ({
  type: 'ledger', id: `run-${n++}`, at: T0 + n * 60_000, installId: 'inst-price', automation: 'Price drop alert',
  step: 'check', level: 'L0', ms: 40, ok: true, result: 'Price $24.99', reason: 'price rule passed', calls: { L1: 0, L2: 0 },
  url: 'http://localhost:5173/demo-pages/product', ...o,
});

describe('hostsOf', () => {
  it('reads the page address and hosts named in what was sent or said', () => {
    expect(hostsOf(entry({ sent: 'Page: Kettle (shop.example)\nc1|…', reason: 'see https://news.example/a' }) as never))
      .toEqual(['localhost:5173', 'news.example', 'shop.example']);
  });
  it('ignores prices, sizes and times', () => {
    expect(hostsOf(entry({ url: undefined, result: 'Now $18.99 (was $24.99), 1.7 litre (5 parts, 4 min 24 s)' }) as never)).toEqual([]);
  });
});

describe('buildAppRuns', () => {
  it('groups by automation and step, with levels, medians of passed runs and calls', () => {
    const f = buildAppRuns([
      entry({ step: 'setup', level: 'L2', ms: 7000, calls: { L1: 0, L2: 1 }, sent: 'Page: Blue enamel kettle (localhost:5173)' }),
      entry({ ms: 30 }), entry({ ms: 50 }), entry({ ms: 900, ok: false }),
      entry({ step: 'heal', level: 'L1', ms: 9000, calls: { L1: 1, L2: 0 } }),
      entry({ installId: 'inst-bill', automation: 'Bill to calendar reminder', step: 'extract', level: 'L1', ms: 12000, calls: { L1: 2, L2: 0 }, url: undefined, source: 'extension-panel' }),
      { type: 'build', ok: true, ms: 5 },
    ]);
    expect(f.kind).toBe('app-runs');
    expect(f.totals).toEqual({
      runs: 6, ok: 5, levels: { L0: 3, L1: 2, L2: 1 }, calls: { L1: 3, L2: 1 }, where: { 'once-page': 5, 'extension-panel': 1 },
    });
    const check = f.groups.find((g) => g.automation === 'Price drop alert' && g.step === 'check')!;
    expect(check).toEqual({
      automation: 'Price drop alert', step: 'check', runs: 3, ok: 2, levels: { L0: 3, L1: 0, L2: 0 },
      ms: { L0: { n: 2, median: 40 } }, calls: { L1: 0, L2: 0 },
    });
    expect(f.groups.map((g) => `${g.automation}/${g.step}`)).toEqual([
      'Bill to calendar reminder/extract', 'Price drop alert/check', 'Price drop alert/heal', 'Price drop alert/setup',
    ]);
  });

  it('writes no run text: results, reasons, what was sent and addresses stay out', () => {
    const f = buildAppRuns([entry({ result: 'SECRET-RESULT', reason: 'SECRET-REASON', sent: 'SECRET-SENT (localhost:5173)' })]);
    const text = JSON.stringify(f);
    for (const s of ['SECRET', 'localhost', 'demo-pages']) expect(text).not.toContain(s);
  });

  it('leaves out every run of an automation that touched another site, simulated and fixture runs, and runs before --since', () => {
    const f = buildAppRuns([
      entry({ installId: 'inst-real', step: 'setup', sent: 'Page: Thing (store.example)' }),
      entry({ installId: 'inst-real' }),
      entry({ installId: 'inst-real2', url: 'https://jobs.example/new' }),
      entry({ installId: 'fx-price' }),
      entry({ level: 'L1', simulated: true }),
      entry({ at: T0 - 1 }),
      entry(),
      entry({ installId: 'inst-hosted', url: 'https://once-demo.example/demo-pages/product' }),
    ], { since: T0, demoHosts: ['once-demo.example'] });
    expect(f.excluded).toEqual({ simulated: 1, fixture: 1, otherSites: 3, beforeSince: 1 });
    expect(f.totals.runs).toBe(2);
  });

  it('refuses a log with nothing left to count', () => {
    expect(() => buildAppRuns([entry({ simulated: true })])).toThrow(/no runs left/);
  });
});

describe('files and the README', () => {
  const tmpRoot = (readme: string) => {
    const root = mkdtempSync(join(tmpdir(), 'once-app-runs-'));
    mkdirSync(join(root, 'eval', 'results'), { recursive: true });
    mkdirSync(join(root, '.build'));
    writeFileSync(join(root, 'README.md'), readme);
    return root;
  };

  it('main writes eval/results/app-<date>.json once, and eval:table puts it in the eval block', () => {
    const root = tmpRoot(`# X\n${START}\n_none_\n${END}\nafter\n`);
    writeFileSync(join(root, '.build', 'hybrid-runs.json'), JSON.stringify([entry(), entry({ ms: 60 })]));
    const log = console.log;
    const err = console.error;
    console.log = () => undefined;
    console.error = () => undefined;
    try {
      expect(main(['--chrome', '142.0', '--machine', 'Apple M2, 16 GB'], root)).toBe(0);
      expect(main([], root)).toBe(1); // never overwrites a results file
    } finally {
      console.log = log;
      console.error = err;
    }
    const file = newestAppRuns(join(root, 'eval', 'results'))!;
    expect(file).toBe(join(root, 'eval', 'results', 'app-2026-11-30.json'));
    const f = parseAppRuns(readFileSync(file, 'utf8'), 'app');
    expect(f).toMatchObject({ chrome: '142.0', machine: 'Apple M2, 16 GB', totals: { runs: 2 } });

    const r = updateReadme(root);
    expect(r).toMatchObject({ source: null, app: 'eval/results/app-2026-11-30.json', changed: true });
    const md = readFileSync(join(root, 'README.md'), 'utf8');
    const block = md.slice(md.indexOf(START), md.indexOf(END));
    expect(block).toContain('App runs of 2026-11-30 from [`eval/results/app-2026-11-30.json`]');
    expect(block).toContain('| Price drop alert | check | 2 | 2 | 2 | 0 | 0 | L0 50 ms (n 2) | 0 |');
    expect(md.endsWith(`${END}\nafter\n`)).toBe(true);
  });

  it('renders seconds for slow steps and a dash when nothing passed', () => {
    const f = buildAppRuns([entry({ step: 'summarize', level: 'L1', ms: 14_200, calls: { L1: 1, L2: 0 } }), entry({ ok: false })]);
    const md = renderAppTable(f, 'eval/results/app-x.json');
    expect(md).toContain('| Price drop alert | summarize | 1 | 1 | 0 | 1 | 0 | L1 14.2 s (n 1) | 0 |');
    expect(md).toContain('| Price drop alert | check | 1 | 0 | 1 | 0 | 0 | – | 0 |');
  });

  it('parseAppRuns rejects other files', () => {
    expect(() => parseAppRuns('{"date":"2026-11-30","recipes":[]}', 'x.json')).toThrow(/not an app-runs file/);
    expect(() => parseAppRuns('{', 'x.json')).toThrow(/not JSON/);
  });
});
