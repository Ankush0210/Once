// Shared fixtures for unit and emulator tests. All data is invented.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { contentHash, type TestReport } from '@once/spec';
import type { PublishRecipeRequest } from '@once/store-client/types';

type Json = Record<string, unknown>;

const file = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

/** A recipe from test/fixtures (the LLD §2.5/§2.6 examples; shop-reorder points at the local Demo Shop). */
export const fixture = (name: 'price-stock-alert' | 'shop-reorder'): Json =>
  JSON.parse(readFileSync(file(`./fixtures/${name}.json`), 'utf8')) as Json;

/** A recipe from the hostile corpus (tests/security/hostile/NN-*.json). */
export function hostile(prefix: string): Json {
  const dir = file('../../../tests/security/hostile/');
  const name = readdirSync(dir).find((f) => f.startsWith(`${prefix}-`)) ?? '';
  return (JSON.parse(readFileSync(dir + name, 'utf8')) as { recipe: Json }).recipe;
}

/** A test report whose hash matches `recipe`. */
export async function reportFor(recipe: Json, opts: { n?: number; pass?: number; hash?: string } = {}): Promise<TestReport> {
  const n = opts.n ?? 10;
  const pass = opts.pass ?? n;
  return {
    id: recipe.id as string,
    version: recipe.version as string,
    n,
    pass,
    levels: { L0: 6, L1: 3, L2: 1 },
    medianMs: { L0: 5, L1: 900 },
    cases: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, pass: i < pass, levels: {}, failedChecks: [], ms: 10 })),
    contentHash: opts.hash ?? (await contentHash(recipe)),
    at: 1_764_000_000_000,
  };
}

export async function publishRequest(recipe: Json, extra: Partial<PublishRecipeRequest> = {}): Promise<PublishRecipeRequest> {
  return {
    recipe: recipe as PublishRecipeRequest['recipe'],
    listing: {
      title: recipe.title as string,
      description: recipe.description as string,
      category: recipe.category as PublishRecipeRequest['listing']['category'],
      tags: ['demo'],
      price: { amount: 0, currency: 'USD' },
      changelog: 'First version.',
    },
    testReport: await reportFor(recipe),
    ...extra,
  };
}

/** A copy of `recipe` with a new id (and optionally other fields). */
export const withId = (recipe: Json, id: string, patch: Json = {}): Json => ({ ...structuredClone(recipe), id, ...patch });
