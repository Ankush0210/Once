// publishRecipe checks that need no database (card C4). The full flow runs in test/emu/publish.test.ts.
import { describe, expect, it } from 'vitest';
import { contentHash, structureHash, type Recipe } from '@once/spec';
import { badgeProvenance, compareSemver, FAKE_BADGE_MODEL, gate, PublishInputSchema, UNLABELED_BADGE_MODEL } from '../src/publish';
import { storeCodeOf } from '../src/lib/errors';
import type { ServerConfig } from '../src/lib/config';
import { fixture, hostile, publishRequest, reportFor } from './helpers';

const cfg: ServerConfig = { publishMinPassRate: 0.6, sellerMinVerifiedRuns: 5, minScheduleMinutes: 15, cloudModel: 'gemini-3.5-flash-lite' };

const input = async (recipe: Record<string, unknown>, extra = {}) => PublishInputSchema.parse(await publishRequest(recipe, extra));

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return storeCodeOf(e) ?? `untyped: ${String(e)}`;
  }
}

describe('gate', () => {
  it('passes a valid recipe with a matching report and returns both hashes', async () => {
    const recipe = fixture('price-stock-alert');
    const g = await gate(await input(recipe), cfg, false);
    expect(g.contentHash).toBe(await contentHash(recipe));
    expect(g.structureHash).toBe(await structureHash(recipe as unknown as Recipe));
    expect(g.report).toMatchObject({ n: 10, pass: 10, passRate: 1, levels: { L0: 6, L1: 3, L2: 1 } });
  });

  it('rejects a schema-invalid recipe as INVALID_RECIPE with rule-1 issues', async () => {
    const recipe = { ...fixture('price-stock-alert'), steps: [] };
    const req = await input(recipe);
    await expect(gate(req, cfg, false)).rejects.toMatchObject({ details: { code: 'INVALID_RECIPE', detail: [expect.objectContaining({ rule: 1 })] } });
  });

  it('rejects a reference error as INVALID_RECIPE', async () => {
    expect(await codeOf(gate(await input(hostile('07')), cfg, false))).toBe('INVALID_RECIPE');
  });

  it.each(['03', '13', '22', '23', '28'])('rejects hostile case %s as HOSTILE', async (n) => {
    expect(await codeOf(gate(await input(hostile(n)), cfg, false))).toBe('HOSTILE');
  });

  it('rejects an unused permission as UNUSED_PERMISSION', async () => {
    expect(await codeOf(gate(await input(hostile('14')), cfg, false))).toBe('UNUSED_PERMISSION');
  });

  it('rejects a report whose hash, id or version does not match', async () => {
    const recipe = fixture('price-stock-alert');
    const wrongHash = await reportFor(recipe, { hash: 'a'.repeat(64) });
    expect(await codeOf(gate(await input(recipe, { testReport: wrongHash }), cfg, false))).toBe('REPORT_MISMATCH');
    const wrongVersion = { ...(await reportFor(recipe)), version: '9.9.9' };
    expect(await codeOf(gate(await input(recipe, { testReport: wrongVersion }), cfg, false))).toBe('REPORT_MISMATCH');
    const { contentHash: _drop, ...noHash } = await reportFor(recipe);
    expect(await codeOf(gate(await input(recipe, { testReport: noHash }), cfg, false))).toBe('REPORT_MISMATCH');
  });

  it("rejects a report whose totals don't match its cases", async () => {
    const recipe = fixture('price-stock-alert');
    const inflated = { ...(await reportFor(recipe, { n: 10, pass: 3 })), pass: 10 };
    expect(await codeOf(gate(await input(recipe, { testReport: inflated }), cfg, false))).toBe('REPORT_MISMATCH');
  });

  it('rejects a pass rate below publish_min_pass_rate and accepts one at it', async () => {
    const recipe = fixture('price-stock-alert');
    expect(await codeOf(gate(await input(recipe, { testReport: await reportFor(recipe, { n: 10, pass: 5 }) }), cfg, false))).toBe('LOW_PASS_RATE');
    expect(await codeOf(gate(await input(recipe, { testReport: await reportFor(recipe, { n: 10, pass: 6 }) }), cfg, false))).toBe('ok');
    expect(await codeOf(gate(await input(recipe, { testReport: await reportFor(recipe, { n: 0 }) }), cfg, false))).toBe('LOW_PASS_RATE');
  });

  it('requires a dry-run report for act recipes', async () => {
    const recipe = fixture('shop-reorder');
    expect(await codeOf(gate(await input(recipe, { testReport: await reportFor(recipe, { n: 0 }) }), cfg, true))).toBe('DRY_RUN_REQUIRED');
    expect(await codeOf(gate(await input(recipe), cfg, true))).toBe('ok');
  });

  // The shape the Once app's Create tab sends (apps/web/src/hybrid/store/report.ts): one case per Nano run,
  // levels per step id, no expected values or inputs. The gate must accept it and label it Studio tests,
  // and an edit after testing must make the same report a mismatch (the creator tests again).
  it('accepts a Create-tab report built from runs, and refuses it once the recipe changes', async () => {
    const recipe = fixture('price-stock-alert') as { steps: { id: string }[] } & Record<string, unknown>;
    const levels = Object.fromEntries(recipe.steps.map((st, i) => [st.id, i === 0 ? 'code' : 'L1'] as const));
    const runs = [true, true, false].map((pass, i) => ({ id: `run-${i + 1}`, pass, levels, failedChecks: pass ? [] : ['schema'], ms: 900 + i }));
    const report = {
      id: recipe.id as string, version: recipe.version as string, n: 3, pass: 2, levels: { L0: 0, L1: 3, L2: 0 },
      medianMs: { L1: 901 }, cases: runs, contentHash: await contentHash(recipe), at: Date.now(),
    };
    const provenance = { source: 'studio' as const, model: 'Gemini Nano' };
    const g = await gate(await input(recipe, { testReport: report, provenance }), cfg, false, false);
    expect(g.report).toMatchObject({ n: 3, pass: 2, levels: { L0: 0, L1: 3, L2: 0 } });
    expect(g.report.passRate).toBeCloseTo(2 / 3, 9);
    expect(g.provenance).toEqual({ source: 'studio', model: 'Gemini Nano (Studio tests)' });

    const edited = { ...recipe, description: `${recipe.description as string} Edited after testing.` };
    expect(await codeOf(gate(await input(edited, { testReport: report, provenance }), cfg, false, false))).toBe('REPORT_MISMATCH');
  });

  it('allows localhost demo sites only when localhost is allowed', async () => {
    expect(await codeOf(gate(await input(fixture('shop-reorder')), cfg, false))).toBe('HOSTILE');
  });
});

describe('badge provenance', () => {
  it('labels the badge with where the report came from; no provenance is "unlabeled", never a bare "test report"', async () => {
    const recipe = fixture('price-stock-alert');
    expect((await gate(await input(recipe), cfg, false, false)).provenance).toEqual({ source: 'unlabeled', model: UNLABELED_BADGE_MODEL });
    const fake = await gate(PublishInputSchema.parse({ ...(await publishRequest(recipe)), provenance: { source: 'fake-ai-local' } }), cfg, false, true);
    expect(fake.provenance).toEqual({ source: 'fake-ai-local', model: FAKE_BADGE_MODEL });
    expect(badgeProvenance({ source: 'eval', model: 'Gemini Nano' })).toEqual({ source: 'eval', model: 'Gemini Nano (eval)' });
    expect(badgeProvenance({ source: 'studio' })).toEqual({ source: 'studio', model: 'Studio tests' });
  });

  it('refuses a fake-AI report outside the emulator', async () => {
    const req = PublishInputSchema.parse({ ...(await publishRequest(fixture('price-stock-alert'))), provenance: { source: 'fake-ai-local' } });
    expect(await codeOf(gate(req, cfg, false, false))).toBe('INVALID_ARGUMENT');
  });

  it('rejects unknown provenance fields', async () => {
    const req = { ...(await publishRequest(fixture('price-stock-alert'))), provenance: { source: 'eval', verified: true } };
    expect(PublishInputSchema.safeParse(req).success).toBe(false);
  });
});

describe('compareSemver', () => {
  it.each([
    ['1.0.1', '1.0.0', 1], ['1.0.0', '1.0.0', 0], ['1.2.0', '1.10.0', -1], ['2.0.0', '1.99.99', 1],
    ['1.0.0-beta', '1.0.0', -1], ['1.0.0', '1.0.0-rc.1', 1], ['1.0.0-a', '1.0.0-b', -1],
  ])('%s vs %s → %d', (a, b, want) => {
    expect(compareSemver(a, b)).toBe(want);
  });
});
