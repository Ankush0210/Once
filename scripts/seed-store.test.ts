// pnpm exec vitest run --root scripts. Regression tests for the store seed (card C14).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TestReportSchema, type Recipe } from '../packages/spec/src/index';
import { creatorFor, evalReport, isTransient, readEvalFiles, retrying, toTestReport, uidOf } from './seed-store';

const HASH = 'a'.repeat(64);
const recipe = { id: 'page-watcher', version: '1.0.0' } as Recipe;

/** One recipes[] entry in the exact shape the eval page writes (EvalRecipe, apps/extension/.../eval/results.ts). */
const evalEntry = {
  id: 'page-watcher', version: '1.0.0', kind: 'watch', contentHash: HASH,
  n: 2, levels: { L0: 1, L1: 1, L2: 0 }, pass: 1, medianMs: { L0: 40, L1: 900 },
  configure: { ok: 1, level: 'L1', L1Calls: 3, L2Calls: 0, ms: 4200, issues: [] },
  bindings: { main: 'configure' },
  variants: { L0: { n: 2, pass: 1, medianMs: 40 }, L1: { n: 2, pass: 2, medianMs: 900 } },
  calls: { L1: 5, L2: 0 },
  cases: [
    {
      id: 'c1', name: 'price drops', pass: true, levels: { extract: 'code' }, failedChecks: [], ms: 40,
      calls: { L1: 0, L2: 0 },
      variants: { L0: { pass: true, levels: {}, failedChecks: [], ms: 40, calls: { L1: 0, L2: 0 } } },
    },
    {
      id: 'c2', name: 'v2 layout', hard: true, pass: false, levels: { pick: 'L1' }, failedChecks: ['changed: expected true'], ms: 900,
      error: { code: 'MODEL_ERROR', message: 'bad', stepId: 'pick' },
      calls: { L1: 5, L2: 0 }, variants: {},
    },
  ],
  skipped: [{ id: 'c3', reason: 'needs a file' }],
};

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const writeResults = (data: unknown): string => {
  dir = mkdtempSync(join(tmpdir(), 'once-seed-test-'));
  writeFileSync(join(dir, '2026-11-29.json'), JSON.stringify(data));
  return dir;
};

describe('eval reports (regression: strict TestReport parse threw on real eval files)', () => {
  it('maps an eval page entry onto a valid TestReport', () => {
    const files = readEvalFiles(writeResults({ date: '2026-11-29', chrome: '139', cloudModel: 'model-x', recipes: [evalEntry] }));
    const pick = evalReport(files, recipe, HASH);
    expect(pick).toBeDefined();
    expect(TestReportSchema.safeParse(pick!.report).success).toBe(true);
    expect(pick!.report).toEqual({
      id: 'page-watcher', version: '1.0.0', n: 2, levels: { L0: 1, L1: 1, L2: 0 }, pass: 1, medianMs: { L0: 40, L1: 900 },
      configure: { ok: 1, level: 'L1', L2Calls: 0 },
      cases: [
        { id: 'c1', pass: true, levels: { extract: 'code' }, failedChecks: [], ms: 40 },
        { id: 'c2', pass: false, levels: { pick: 'L1' }, failedChecks: ['changed: expected true'], ms: 900 },
      ],
      contentHash: HASH,
      at: Date.parse('2026-11-29'),
    });
    expect(pick!.label).toBe('eval results eval/results/2026-11-29.json (cloud model model-x)');
    expect(pick!.provenance).toEqual({ source: 'eval', model: 'model-x' });   // the badge names the eval's model
  });

  it('skips an entry whose contentHash differs and one for another version', () => {
    const files = readEvalFiles(writeResults({ recipes: [{ ...evalEntry, contentHash: 'b'.repeat(64) }, { ...evalEntry, version: '0.9.0' }] }));
    expect(evalReport(files, recipe, HASH)).toBeUndefined();
  });

  it('still refuses an entry that lacks report fields', () => {
    const { n: _n, ...broken } = evalEntry;
    expect(() => toTestReport(broken, HASH)).toThrow(/n/);
  });
});

describe('creator per recipe (regression: owner came from the loop index)', () => {
  const creators = [1, 2, 3].map((i) => ({ name: `Demo creator ${i}`, uid: `uid-${i}`, idToken: `t${i}` }));
  const ids = ['article-30s', 'bill-to-calendar', 'receipt-to-expense', 'shop-reorder', 'weekly-tab-tidy'];

  it('depends only on the id, not on which other recipes are in the run', () => {
    const full = new Map(ids.map((id) => [id, creatorFor(id, creators).name]));
    expect(creatorFor('shop-reorder', creators).name).toBe(full.get('shop-reorder'));          // --only shop-reorder
    for (const id of [...ids].reverse()) expect(creatorFor(id, creators).name).toBe(full.get(id)); // re-sorted run
    expect(new Set(full.values()).size).toBeGreaterThan(1);                                   // spread over accounts
  });

  it('keeps the existing owner of a published listing', () => {
    const own = creatorFor('shop-reorder', creators);
    const other = creators.find((c) => c !== own)!;
    expect(creatorFor('shop-reorder', creators, other.uid)).toBe(other);
    expect(creatorFor('shop-reorder', creators, 'someone-else')).toBe(own);
  });

  it('reads the uid of a Firebase ID token', () => {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    expect(uidOf(`${b64({ alg: 'RS256' })}.${b64({ user_id: 'u-1', sub: 'u-1' })}.sig`)).toBe('u-1');
    expect(uidOf('not-a-jwt')).toBeUndefined();
  });
});

describe('retrying (regression: one ECONNRESET from an emulator failed the whole seed)', () => {
  const reset = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });

  it('runs the step again after a dropped connection', async () => {
    let calls = 0;
    const out = await retrying(async () => {
      if (++calls < 3) throw reset();
      return 'done';
    }, 4, 0);
    expect(out).toBe('done');
    expect(calls).toBe(3);
  });

  it('gives up after the last try with the network error', async () => {
    let calls = 0;
    await expect(retrying(async () => { calls++; throw reset(); }, 3, 0)).rejects.toThrow('fetch failed');
    expect(calls).toBe(3);
  });

  it('never retries an error that is not a dropped connection', async () => {
    let calls = 0;
    await expect(retrying(async () => { calls++; throw new Error('reading listings/x: HTTP 500'); }, 4, 0)).rejects.toThrow('HTTP 500');
    expect(calls).toBe(1);
    expect(isTransient(new TypeError('fetch failed'))).toBe(false);
    expect(isTransient(reset())).toBe(true);
  });
});
