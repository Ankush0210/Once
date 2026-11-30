// Which test cases go along with a publish, so the store's weekly retest (retestListings) can re-run them.
// One rule for every publisher (Studio, seed); the functions then keep the cases each recipe can run.
import type { TestCase } from '@once/spec';

const nestedArray = (v: unknown, inArray = false): boolean =>
  Array.isArray(v) ? inArray || v.some((x) => nestedArray(x, true)) : v !== null && typeof v === 'object' && Object.values(v).some((x) => nestedArray(x));

/**
 * Text data cases: no page or image files (the server has neither) and no harness-only `$` inputs. Firestore
 * can't store an array directly inside an array, so such cases are left out too. At most 50.
 */
export function retestableCases(cases: TestCase[]): TestCase[] {
  return cases
    .filter((c) => c.kind === 'data' && !c.source?.htmlFile && !c.source?.imageFile)
    .filter((c) => !Object.keys(c.inputs ?? {}).some((k) => k.startsWith('$')) && !nestedArray(c))
    .slice(0, 50);
}
