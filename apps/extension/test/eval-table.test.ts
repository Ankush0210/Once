// pnpm eval:table (card F4): the README table between the eval markers, from the newest results file; numbers
// are copied from the file, never computed differently. Also a round trip with a file the eval runner wrote.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, FakeAIClient } from '@once/ai';
import {
  EMPTY, END, main, newestResults, parseResults, renderTable, replaceBlock, START, updateReadme, type TableFile,
} from '../../../eval/scripts/eval-table';
import type { EvalPackage } from '../src/sidepanel/pages/eval/bundle';
import { resultsJson } from '../src/sidepanel/pages/eval/results';
import { evalConsentStore, evalQuota, runEval } from '../src/sidepanel/pages/eval/runner';
import { dataCase, dataRecipe, productBinding } from './studio-b-fixtures';

const file = (over: Partial<TableFile> = {}): TableFile => ({
  date: '2026-11-29', chrome: '139.0.7258.5', sdk: '12.6.0', cloudModel: 'model-x', machine: 'Test machine 16GB',
  deviceAvailable: true, complete: true,
  recipes: [
    { id: 'price-stock-alert', version: '1.0.0', kind: 'watch', n: 10, pass: 9, levels: { L0: 7, L1: 2, L2: 1 },
      medianMs: { L0: 12, L1: 2100, L2: 1800 }, configure: { ok: 1, level: 'L1', L2Calls: 0 },
      variants: { L0: { n: 8, pass: 6 }, L1: { n: 10, pass: 8 }, L2: { n: 10, pass: 10 } }, calls: { L1: 20, L2: 12 } },
    { id: 'shop-reorder', version: '1.2.0', kind: 'act', n: 4, pass: 4, levels: { L0: 3, L1: 1, L2: 0 }, medianMs: { L0: 900 },
      variants: { v1: { n: 4, pass: 4 }, v2: { n: 4, pass: 3 }, 'v1-nodevice': { n: 4, pass: 4 }, 'v2-nodevice': { n: 4, pass: 2 } },
      calls: { L1: 3, L2: 5 } },
  ],
  ...over,
});

const tmpRoot = (readme: string): string => {
  const root = mkdtempSync(join(tmpdir(), 'once-eval-table-'));
  writeFileSync(join(root, 'README.md'), readme);
  mkdirSync(join(root, 'eval', 'results'), { recursive: true });
  return root;
};

describe('renderTable', () => {
  const md = renderTable(file(), 'eval/results/2026-11-29.json');
  const row = (id: string) => md.split('\n').find((l) => l.startsWith(`| ${id} `))!;

  it('says where the numbers come from', () => {
    expect(md).toContain('[`eval/results/2026-11-29.json`](eval/results/2026-11-29.json)');
    expect(md).toContain('Chrome 139.0.7258.5, Firebase JS SDK 12.6.0, cloud model model-x, Test machine 16GB');
    expect(md).toContain('14 cases in 2 recipes, 13 passed (93%), 17 cloud calls in all.');
  });

  it('writes one row per recipe with the file\'s numbers', () => {
    expect(row('price-stock-alert')).toBe('| price-stock-alert 1.0.0 | watch | 10 | 9 (90%) | 70% | 20% | 10% | L0 12 ms · L1 2.1 s · L2 1.8 s | 8/10 | 10/10 | – | L1, 0 cloud calls |');
    expect(row('shop-reorder')).toBe('| shop-reorder 1.2.0 | act | 4 | 4 (100%) | 75% | 25% | 0% | L0 900 ms | – | – | 3/4 (2/4) | – |');
    expect(row('**All**')).toBe('| **All** | | 14 | 13 (93%) | 71% | 21% | 7% | | | | | |');
  });

  it('flags a partial run and a missing device', () => {
    const p = renderTable(file({ complete: false, deviceAvailable: false }), 'x.json');
    expect(p).toContain('**Partial run:**');
    expect(p).toContain('**Gemini Nano was not available during this run**');
    expect(md).not.toContain('Partial run');
  });

  it('names the cases the live eval could not run', () => {
    const f = file();
    f.recipes[1]!.skipped = [{ id: 't08', reason: 'r' }, { id: 't09', reason: 'r' }];
    expect(renderTable(f, 'x.json')).toContain('Not run live (they need page snapshots the live demo apps don\'t serve; the fake-tab recipe tests cover them): shop-reorder 2 cases.');
    expect(md).not.toContain('Not run live');
  });

  it('escapes pipes from free-text fields', () => {
    expect(renderTable(file({ machine: 'a | b' }), 'x.json')).toContain('a \\| b');
  });
});

describe('parseResults', () => {
  it('accepts a results file and rejects broken ones with the file name', () => {
    expect(parseResults(JSON.stringify(file()), 'f.json').recipes).toHaveLength(2);
    expect(() => parseResults('{', 'f.json')).toThrow(/f.json: not JSON/);
    expect(() => parseResults('{"recipes":[]}', 'f.json')).toThrow(/"date" is missing/);
    const bad = file();
    bad.recipes[0]!.pass = 11;
    expect(() => parseResults(JSON.stringify(bad), 'f.json')).toThrow(/price-stock-alert: "n" and "pass"/);
    expect(() => parseResults(JSON.stringify({ date: 'd', recipes: [{ id: 'x', n: 1, pass: 1, levels: { L0: 1 } }] }), 'f.json')).toThrow(/levels/);
  });
});

describe('replaceBlock', () => {
  it('replaces only the text between the markers', () => {
    const readme = `# Once\n\nintro\n\n${START}\nold table\n${END}\n\nafter\n`;
    expect(replaceBlock(readme, 'new')).toBe(`# Once\n\nintro\n\n${START}\nnew\n${END}\n\nafter\n`);
  });

  it('adds a section with the markers when they are missing', () => {
    expect(replaceBlock('# Once\n\nintro\n\n', 'new')).toBe(`# Once\n\nintro\n\n## Measured results\n\n${START}\nnew\n${END}\n`);
  });
});

describe('updateReadme and main', () => {
  it('uses the newest results file by name', () => {
    const root = tmpRoot(`# X\n${START}\n${EMPTY}\n${END}\n`);
    const dir = join(root, 'eval', 'results');
    writeFileSync(join(dir, '2026-11-29.json'), JSON.stringify(file()));
    writeFileSync(join(dir, '2026-11-30.json'), JSON.stringify(file({ date: '2026-11-30' })));
    writeFileSync(join(dir, 'README.md'), '# not a results file');
    expect(newestResults(dir)).toBe(join(dir, '2026-11-30.json'));
    const r = updateReadme(root);
    expect(r).toMatchObject({ source: 'eval/results/2026-11-30.json', changed: true });
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('Eval of 2026-11-30');
    expect(updateReadme(root).changed).toBe(false);
    expect(updateReadme(root, 'eval/results/2026-11-29.json').readme).toContain('Eval of 2026-11-29');
  });

  it('says there are no results yet when the folder is empty', () => {
    const root = tmpRoot('# X\n');
    const r = updateReadme(root);
    expect(r.source).toBeNull();
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe(`# X\n\n## Measured results\n\n${START}\n${EMPTY}\n${END}\n`);
  });

  it('main returns 1 on a broken file and leaves the README alone', () => {
    const root = tmpRoot(`# X\n${START}\n${EMPTY}\n${END}\n`);
    writeFileSync(join(root, 'eval', 'results', '2026-11-29.json'), '{ broken');
    const before = readFileSync(join(root, 'README.md'), 'utf8');
    const log = console.error;
    console.error = () => undefined;
    try {
      expect(main([], root)).toBe(1);
    } finally {
      console.error = log;
    }
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe(before);
  });

  it('the repo README has the markers', () => {
    const readme = readFileSync(join(__dirname, '..', '..', '..', 'README.md'), 'utf8');
    expect(readme.indexOf(START)).toBeGreaterThan(-1);
    expect(readme.indexOf(END)).toBeGreaterThan(readme.indexOf(START));
  });
});

describe('round trip with the eval runner', () => {
  it('renders a file the eval page wrote', async () => {
    const page = '<html><body><p class="price">24.99</p><p class="stock">In stock</p></body></html>';
    const pkg: EvalPackage = {
      id: 'price-check', recipe: dataRecipe(), cases: [dataCase('t01', { source: { htmlFile: 'p.html' } })],
      rules: { product: productBinding().rules! }, files: ['p.html'], text: () => page, image: () => { throw new Error('none'); },
    };
    const reply = [{ json: { price: 24.99, inStock: true } }];
    const results = await runEval([pkg], {
      device: new FakeAIClient('L1', reply), cloud: new FakeAIClient('L2', reply), policy: () => DEFAULT_POLICY,
      consent: { store: evalConsentStore(), ask: async () => ({ ok: false }) }, quota: evalQuota(), allowLocalhost: true,
    }, { date: '2026-11-29', chrome: '139', sdk: '12', cloudModel: 'm', machine: 'x' });
    const md = renderTable(parseResults(resultsJson(results), 'r.json'), 'r.json');
    expect(md).toContain('| price-check 1.0.0 | watch | 1 | 1 (100%) | 100% | 0% | 0% |');
    expect(md).toContain('| 1/1 | 1/1 | – | – |');
  });
});
