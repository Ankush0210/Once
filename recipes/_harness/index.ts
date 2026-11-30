// Shared test harness for recipes/<id>/recipe.test.ts (add-recipe skill step 6).
//
// Case file conventions (TestCase, LLD §12):
// - source.htmlFile / source.text: the page the recipe reads (fetch, current tab); source.text is also the
//   selection; source.imageFile: what code.capture_tab returns.
// - inputs["$baselineFile"] / inputs["$baselineText"]: the page as the previous run saw it (for code.diff).
// - expected: see expect.ts. AI step values double as the fake models' replies (reply.ts).
// - bindings/<bindingId>.json: Rule[] for the L0 path; `layout: "v1"` cases must answer at L0, "v2" at L1.
// Act recipes: pass `caseOptions: (tc) => ({ dryRun: true, ctx: { tabs, locate, executors } })` and check
// `tc.asserts` in `check`; runCase's default tabs throw so a data test never touches a tab by accident.
export * from './expect';
export * from './listing';
export * from './load';
export * from './reply';
export * from './run-case';
export * from './suite';
export * from './spots';
export * from './act';
