# Eval results

Each `YYYY-MM-DD.json` here is a real-model eval: the eval page (`#/eval` in a development build of the
extension) running every recipe test case in real Chrome, with Gemini Nano on the device and the cloud model
through Firebase AI Logic (LLD §12, TESTING §12). The files are written by the page and committed as they were
downloaded. **Never edit a number by hand.** If a recipe is weak, fix its prompt, examples, route or rules, run
the eval again, and commit a new file. Keep the earlier files.

`pnpm eval:table` rewrites the README table from the newest file (or `pnpm eval:table eval/results/<file>.json`).

## How to run it

1. Chrome 139 or later with the Prompt API flag on, and `chrome://on-device-internals` shows the model ready.
2. A development build with the real models and the eval page: `pnpm dev:ext` (it runs `vite build --watch
   --mode development`). `pnpm build:ext` is a release build and has no eval page. The fake-AI test build doesn't
   measure anything.
3. For cloud calls, `.env.local` holds the real Firebase web config (Gemini Developer API backend, the free tier)
   and an App Check debug token. Without it, cloud runs fail as "unavailable", and the file shows that.
4. `pnpm demo:serve` (demo apps and demo pages on `http://localhost:5174`).
5. Load `apps/extension/dist` unpacked, open the side panel at `#/eval`, fill in the machine, tick the cloud
   consent box (it applies to this eval session only), and run. Don't use the browser while it runs.
6. Download the file and save it here under the name the page gives, then run `pnpm eval:table`.

The free tier has rate limits. If cloud runs start failing with quota or rate errors, use "Pause between runs"
and run again. The eval also stops sending after 600 cloud calls of its own.

## What one file holds

Top level: `date`, `chrome`, `sdk` (Firebase JS SDK), `cloudModel`, `machine`, `deviceAvailable` and
`cloudAvailable` (what the models said before the run), `startedAt`, `finishedAt`, `complete` (false if the
run was stopped), and `recipes`.

Per recipe: `id`, `version`, `kind`, `contentHash`, and the fields from LLD §12:

- `n`, `pass`: cases and passed cases.
- `levels`: cases by the highest level the full ladder needed. L0 is binding rules or code only, L1 is Nano,
  L2 is the cloud.
- `medianMs`: median run time by that level.
- `configure`: real configure on the live v1 demo pages (`ok` 1 or 0, the highest `level`, `L1Calls`, `L2Calls`,
  `ms`, `issues`). It's missing when the recipe has no bindings.
- `bindings`: where each binding of the case runs came from. `configure` means the configure above.
  `test-rules` means the committed `recipes/<id>/bindings/<id>.json`, because configure didn't make that binding.
  `none` means no binding, so the models do the work.
- `variants`: `{ n, pass, medianMs }` for each variant over the cases that ran it.
- `calls`: model calls in the recipe's runs (Nano, cloud), configure included.
- `skipped`: act cases the live eval can't run, with the reason. These are cases whose `$pages` swap in page
  snapshots (a sold-out product, a statement, a sign-in page) that the live demo apps don't serve. They are not
  in `n`. The fake-tab recipe tests cover them.
- `cases`: the result of each case (`id`, `name`, `pass`, `levels` by step, `failedChecks`, `ms`, `error`,
  `calls`) and its `variants`.

Variants:

| Kind | Case itself | Variants |
|---|---|---|
| data | the full ladder: binding, then Nano, then the cloud (consent "always") | `L0`: binding rules only, models off. `L1`: Nano only (no binding, cloud off, with the retry rule). `L2`: cloud only (no binding, device off) |
| act | the variant matching the case's own layout and `deviceAvailable` | `v1`, `v2`, `v1-nodevice`, `v2-nodevice`: dry runs on the demo apps |

A variant is left out where the recipe tests leave it out. There's no `L0` without committed rules and an
HTML source, no `L1` for a case that says the device is unavailable, and no `L2` without the `cloud.ai`
permission.

Data runs use an in-memory host: pages come from the case. Notifications, clipboard writes, downloads and inbox
items are only counted, against the `$…` keys of `expected`. Act runs are always dry runs: a commit step is only
recorded ("would …"). Grading follows `recipes/_harness/expect.ts`. Act asserts resolve targets through the
run's locator engine.

Outputs and screenshots are not written to the file.

## Changelog

<!-- One line per new results file: date, what changed since the previous one (F5). -->
