// D13 / D14 pure logic: publish pre-checks, request, gate error mapping; dashboard stats.
import { describe, expect, it } from 'vitest';
import type { TestReport } from '@once/spec';
import type { LedgerEntry } from '../src/shared/messages';
import {
  formFromRecipe, gateIssue, precheck, priceCents, priceLockedReason, publishRequest, type Account,
} from '../src/sidepanel/state/studio-test-publish';
import { buildReport } from '../src/sidepanel/state/studio-test-runner';
import { levelShare, relocateEvents, revenueByRecipe, stepFailures, sumDaily } from '../src/sidepanel/pages/dashboard/stats';
import { actRecipe, dataCase, dataRecipe } from './studio-b-fixtures';

const linked: Account = { uid: 'u1', googleLinked: true, profile: { uid: 'u1', displayName: 'Me', createdAt: 1, roles: [], trusted: false, sellerEligible: true, stats: { listings: 1, installs: 0, ratingAvg: 0 } } };
const passing = (pass: number, n: number, recipe = dataRecipe()): Promise<TestReport> =>
  buildReport(recipe, Array.from({ length: n }, (_, i) => ({ id: `t${i}`, pass: i < pass, levels: {}, failedChecks: [], ms: 1 })));

describe('publish pre-checks', () => {
  it('passes a valid draft with a current report from a Google-linked account', async () => {
    const recipe = dataRecipe();
    expect(await precheck({ recipe, report: await passing(10, 10), form: formFromRecipe(recipe), account: linked, minPassRate: 0.6 })).toEqual([]);
  });

  it('flags account, report, hash, pass rate, form, price and icon problems', async () => {
    const recipe = dataRecipe();
    const form = { ...formFromRecipe(recipe), title: '', tags: 'a,b,c,d,e,f', price: '2.5', category: 'nope' };
    const issues = await precheck({
      recipe, report: await passing(5, 10, actRecipe()), form, account: { uid: 'u1', googleLinked: false }, minPassRate: 0.6,
      icon: { size: 300 * 1024, type: 'image/png' },
    });
    expect(issues.map((i) => i.message)).toEqual([
      'Publishing needs a Google-linked account.',
      'The title must be 1 to 60 characters.',
      'Pick a category.',
      'Use at most 5 tags of up to 30 characters.',
      'Selling needs a Google-linked account.',
      'The icon must be a PNG of at most 256 KB.',
      'The recipe changed after the last test run.',
      '50% of tests pass; the store needs 60%.',
    ]);
    expect(issues.find((i) => i.message.startsWith('50%'))!.tab).toBe('tests');
  });

  it('asks for a report, and for sign-in', async () => {
    const recipe = dataRecipe();
    const issues = await precheck({ recipe, form: formFromRecipe(recipe), account: { uid: null, googleLinked: false }, minPassRate: 0.6 });
    expect(issues.map((i) => [i.tab, i.message])).toEqual([['account', 'You are not signed in.'], ['tests', 'There is no test report yet.']]);
  });

  it('reads prices and explains when selling is locked', () => {
    expect([priceCents(''), priceCents('0'), priceCents('2.5'), priceCents('2.50'), priceCents('2.505'), priceCents('-1'), priceCents('1001')]).toEqual([0, 0, 250, 250, null, null, null]);
    expect(priceLockedReason(linked)).toBeUndefined();
    expect(priceLockedReason({ ...linked, profile: { ...linked.profile!, sellerEligible: false } })).toMatch(/verified runs/);
  });
});

describe('publish request and gate errors', () => {
  it('builds the publishRecipe request with retestable text cases and lineage', async () => {
    const recipe = dataRecipe();
    const report = await passing(1, 1);
    const req = publishRequest({
      recipe, report, form: { ...formFromRecipe(recipe), tags: ' price , alert ,', price: '1.99', changelog: ' Fixes ' },
      testCases: [dataCase('t01'), dataCase('t02', { source: { htmlFile: 'p.html' } }), { id: 'a1', name: 'act', kind: 'act' }],
      iconUploadId: 'up_1', parent: { id: 'other-recipe', version: '1.0.0' },
    });
    expect(req).toEqual({
      recipe, testReport: report, testCases: [dataCase('t01')], parent: { id: 'other-recipe', version: '1.0.0' }, provenance: { source: 'studio' },
      listing: { title: recipe.title, description: recipe.description, category: 'shopping', tags: ['price', 'alert'], price: { amount: 199, currency: 'USD' }, changelog: 'Fixes', iconUploadId: 'up_1' },
    });
  });

  it('labels the badge source: Studio tests, or fake AI in a test build', async () => {
    const recipe = dataRecipe();
    const base = { recipe, report: await passing(1, 1), form: formFromRecipe(recipe), testCases: [] };
    expect(publishRequest(base).provenance).toEqual({ source: 'studio' });
    expect(publishRequest({ ...base, fakeAi: true }).provenance).toEqual({ source: 'fake-ai-local' });
  });

  it('maps every gate error to a fix and a tab', () => {
    const cases = [
      ['REPORT_MISMATCH', 'tests'], ['LOW_PASS_RATE', 'tests'], ['DRY_RUN_REQUIRED', 'tests'], ['HOSTILE', 'edit'], ['UNUSED_PERMISSION', 'edit'],
      ['DUPLICATE', 'edit'], ['ID_TAKEN', 'json'], ['VERSION_EXISTS', 'json'], ['GOOGLE_REQUIRED', 'account'], ['SELLER_NOT_ELIGIBLE', 'publish'],
      ['MODERATION_REJECTED', 'publish'], ['INTERNAL', 'publish'],
    ] as const;
    for (const [code, tab] of cases) {
      const i = gateIssue({ code, message: `m ${code}` });
      expect(i).toMatchObject({ message: `m ${code}`, tab });
      expect(i.fix.length).toBeGreaterThan(5);
    }
  });
});

describe('dashboard stats', () => {
  it('sums daily docs and computes the level share', () => {
    const t = sumDaily([
      { date: '20261128', runs: 3, success: 2, L0: 2, L1: 1, L2: 0, installs: 1 },
      { date: '20261127', runs: 1, success: 1, L0: 0, L1: 0, L2: 1, installs: 0 },
    ]);
    expect(t).toEqual({ runs: 4, success: 3, L0: 2, L1: 1, L2: 1, installs: 1 });
    expect(levelShare(t)).toEqual({ L0: 0.5, L1: 0.25, L2: 0.25 });
    expect(levelShare({ L0: 0, L1: 0, L2: 0 })).toBeNull();
  });

  it('counts per-step failures: failed checks, and the step a run stopped at', () => {
    const e = (runId: string, stepId: string, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
      runId, recipeId: 'r', recipeVersion: '1.0.0', stepId, at: 1, kind: 'act.click', level: 'L0', attempt: 1, reason: 'ok', ms: 1, leftDevice: false, ...extra,
    });
    const entries = [
      e('1', 'open'), e('1', 'add'), e('1', 'order'),
      e('2', 'open'), e('2', 'add', { located: { level: 'L1', score: 0.7, name: 'Add to basket' } }),
      e('3', 'open'), e('3', 'add', { level: 'skipped' }), e('3', 'order', { verdict: 'fail' }),
      e('x', 'open', { recipeId: 'other' }),
    ];
    expect(stepFailures(entries, 'r', 'order')).toEqual([
      { stepId: 'open', runs: 3, failures: 0 }, { stepId: 'add', runs: 2, failures: 1 }, { stepId: 'order', runs: 2, failures: 1 },
    ]);
    expect(relocateEvents(entries, 'r')).toBe(1);
  });

  it('sums test-mode revenue per recipe', () => {
    const o = (recipeId: string, amount: number) => ({ id: recipeId + amount, buyerUid: 'b', sellerUid: 's', recipeId, amount, currency: 'USD' as const, mode: 'test' as const, status: 'paid' as const, createdAt: 1 });
    expect(revenueByRecipe([o('a', 100), o('a', 250), o('b', 99)])).toEqual({ a: { orders: 2, cents: 350 }, b: { orders: 1, cents: 99 } });
  });
});
