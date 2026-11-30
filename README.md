# Once

**A platform for browser automations. Anyone can create one and publish it, free or with a fee. Others buy it (in
test mode for now) and run it on their own device. The big model builds it once. The small model runs it. Most runs
need no model at all.**

A creator describes an automation in plain words. Gemini in the cloud builds it once as a *recipe*, which is checked
data, never code. The creator tries it on Gemini Nano on their own device, then publishes it to the store, free or with
a price they set. Anyone can find it under **From creators**, get it, or buy it in test mode. It is set up once for
them, and then it runs in their own Chrome: as plain code, on Gemini Nano on the device, or in the cloud only when a
step really needs it and the person agrees. The creator's **Creator tab** shows each listing's installs, runs and
test-mode sales, all counted by the store's Cloud Functions.

Built for #BuildHybridAI 2026 on **Firebase AI Logic hybrid inference** (Web/Chrome): the Once app (a web page and the
same app in a Chrome extension, MV3) and the store behind it.

## Overview

1. **Create (creator, cloud once).** The creator describes the task. The builder (L2) drafts a recipe. Code validates
   it: it is data, never code. The creator tries it on Gemini Nano with sample inputs, and the results become the
   recipe's test report.
2. **Publish (creator).** **Publish to the store** with a title, a description, a category and a price: free, or a fee
   the creator sets. The `publishRecipe` Cloud Function validates the recipe again, scans it, checks the test report
   and moderates the text before anything becomes public. Sales are in test mode: no money moves.
3. **Get or buy (anyone).** Others browse **From creators** next to the automations **Made by Once**. A free listing
   is **Get**. A paid one is **Buy · test mode**, which records a test-mode order and the right to install it. There
   are no card fields anywhere.
4. **Set up once (buyer).** An automation that reads a page is configured once for that person's page: a model (Nano
   first, then the cloud with consent) only **picks candidate ids** from an outline, and code turns the picks into
   rules and locators and tests them live. Text automations need no setup.
5. **Run (every time, on the device).** Steps run at the lowest level that passes its checks: **L0** code with the
   saved rules and locators, **L1** Gemini Nano for judgment, **L2** cloud Gemini only for hard cases, with consent and
   quotas. Code checks every answer. Activity shows which level answered and exactly what left the device. Each run of a
   store automation sends the store counts only, never the content.
6. **Heal (when a site changes).** When a saved rule or locator stops matching, Nano finds the moved price or button
   from the page outline, so this run finishes, and later runs go back to L0.
7. **See installs and sales (creator).** The **Creator tab** lists the creator's listings with their status, price, installs, runs,
   rating and test-mode sales.

![The execution ladder: L0 code, L1 Gemini Nano on device, L2 Gemini in the cloud with consent](docs/images/ladder.svg)

![Architecture: extension contexts and shared packages in Chrome; Firebase AI Logic, App Check, Auth, Firestore, Remote Config, Functions, Storage, Hosting](docs/images/architecture.svg)

## Technical implementation

How hybrid inference is used. Every file named here exists in the repo.
[docs/FIREBASE_AI_LOGIC.md](docs/FIREBASE_AI_LOGIC.md) lists each Firebase AI Logic call with line numbers.

- **One place calls the models.** [packages/ai/src/firebase-client.ts](packages/ai/src/firebase-client.ts) is the only
  file that imports `firebase/ai`, and ESLint enforces it. L1 uses `InferenceMode.ONLY_ON_DEVICE` with a JSON
  `responseConstraint`. L2 uses `InferenceMode.ONLY_IN_CLOUD` with `responseSchema`. We never use a `PREFER_*` mode:
  our router picks the level for each call, so the ledger always knows which model answered. An L1 reply that didn't
  come from the device is rejected, so data can't silently leave the device.
- **The router** ([packages/ai/src/router.ts](packages/ai/src/router.ts)) runs one AI step: compiled rules (L0), then
  Nano with one retry that is told which checks failed (L1), then the cloud (L2). L2 runs only when the recipe has
  the `cloud.ai` permission, Remote Config allows it, the device is online, the quota has room and the person agreed.
  Background runs never show a dialog: their cloud steps wait in the inbox.
- **Code verifies every answer** ([packages/ai/src/verifier.ts](packages/ai/src/verifier.ts)): output schema, grounding
  in the input, number and date normalizing, ranges, and two answers that must agree.
- **Per-install configure and self-heal** ([packages/configure/src/configure.ts](packages/configure/src/configure.ts),
  [heal.ts](packages/configure/src/heal.ts), [build-binding.ts](packages/configure/src/build-binding.ts),
  [live-test.ts](packages/configure/src/live-test.ts)). Models pick from an outline of the page. Code builds the
  selectors and tests them live. The old binding is kept for rollback.
- **Nano re-locates moved buttons** in act recipes. The locator engine
  ([packages/runtime/src/act/resolve-target.ts](packages/runtime/src/act/resolve-target.ts)) tries the stored locator
  (L0), then a Nano pick (L1), then a cloud pick (L2), and scores each candidate against the saved fingerprint
  ([fingerprint.ts](packages/runtime/src/act/fingerprint.ts), [make-locator.ts](packages/runtime/src/act/make-locator.ts)).
- **Background runs on the device.** Scheduled runs use `chrome.alarms`
  ([apps/extension/src/sw/alarms.ts](apps/extension/src/sw/alarms.ts)) and run in the offscreen document
  ([apps/extension/src/offscreen/run-queue.ts](apps/extension/src/offscreen/run-queue.ts)). An unchanged page stops the
  run before any model call. Background runs never perform side effects, and commit steps pause for approval in the
  inbox.
- **Safety in code, not in prompts.** The recipe validator
  ([packages/spec/src/validate.ts](packages/spec/src/validate.ts)) and safe regex
  ([safe-regex.ts](packages/spec/src/safe-regex.ts)) check every recipe. Commit steps are found both from the recipe and
  at run time ([packages/spec/src/risk.ts](packages/spec/src/risk.ts),
  [packages/runtime/src/act/risk-runtime.ts](packages/runtime/src/act/risk-runtime.ts)), and they always ask first. Act
  steps work only on the recipe's own sites ([packages/runtime/src/act/exec.ts](packages/runtime/src/act/exec.ts)).
  Password and card fields are never typed into, recorded or outlined
  ([apps/extension/src/content/sensitive.ts](apps/extension/src/content/sensitive.ts)). The consent dialog shows the
  exact text that will be sent ([packages/ai/src/consent.ts](packages/ai/src/consent.ts)), and quotas cap cloud calls
  per user, install and creator ([packages/ai/src/quota.ts](packages/ai/src/quota.ts)).
- **Firebase products.** App Check, with a debug token in development builds, and Auth (anonymous for free installs
  and run counts, Google to publish and buy)
  ([packages/store-client/src/firebase.ts](packages/store-client/src/firebase.ts),
  [auth.ts](packages/store-client/src/auth.ts)). Firestore, which clients can only read ([firestore.rules](firestore.rules)).
  Cloud Functions for every store write ([apps/functions/src](apps/functions/src)). Remote Config for models, limits and
  quotas ([remoteconfig.template.json](remoteconfig.template.json)). Storage for icons ([storage.rules](storage.rules)).
- **Tests.** Unit tests in every package. Firestore and Storage rules tests on the emulators
  ([tests/rules](tests/rules)). Functions tests on the emulators. A hostile recipe corpus
  ([tests/security/hostile](tests/security/hostile)). Recipe integration tests with scripted fake models
  ([recipes/_harness](recipes/_harness)). Playwright E2E specs E2E-01 to E2E-32 that load the real extension
  ([tests/e2e](tests/e2e)). See [docs/TESTING.md](docs/TESTING.md).

## Design

Once is a whole platform, not a single demo flow. The Once app has the store, your automations, Activity, Create and
the Creator tab, and runs as a web page and in the extension's side panel. The side panel's **Advanced** pages add the
full Studio, library, inbox and settings.

- **The Once app** ([apps/web/src/hybrid](apps/web/src/hybrid), described in [The Once page](#the-once-page)):
  **Store** with **Made by Once** and **From creators**, **My automations**, **Activity**, **Create with cloud** with
  publishing, and the **Creator tab**.
- **Advanced store pages:** home, search with filters, a listing page that shows the recipe's steps by level and risk, its badge, setup
  cost, reviews from people who ran it, and where it came from. Also checkout in test mode, install, configure, dry run
  and updates ([apps/extension/src/sidepanel/pages/store](apps/extension/src/sidepanel/pages/store),
  [install](apps/extension/src/sidepanel/pages/install), [apps/web/src/pages](apps/web/src/pages)).
- **Library and Activity:** turn automations on and off, run now, set up again, uninstall. The activity ledger shows
  for each step its level, its risk and why, and has a "left this device" view. The inbox holds approvals and waiting
  steps ([library](apps/extension/src/sidepanel/pages/library), [activity](apps/extension/src/sidepanel/pages/activity)).
- **Studio:** build from words or from a recording, a recipe editor with issues at their path, a JSON view, a test
  bench, a step debugger with highlights and re-locate, and publishing. A creator dashboard and profile come with it
  ([studio](apps/extension/src/sidepanel/pages/studio), [dashboard](apps/extension/src/sidepanel/pages/dashboard)).
- **Shared UI kit** with design tokens ([packages/ui](packages/ui)). Level and risk badges always carry text, never color
  alone. Axe checks run in E2E ([tests/e2e/a11y.spec.ts](tests/e2e/a11y.spec.ts)).
- **Our own demo apps:** Demo Shop, Demo Mail and Demo Portal, each with two layouts you can switch live to show heal
  ([apps/demo-apps](apps/demo-apps)). No third-party sites or brands appear in the demo.

## Potential impact

- **No AI bill for regular runs.** Most steps run as code or on Gemini Nano on the device. The cloud is used to build,
  to configure once per install, and to fix what breaks.
- **Creators can earn from what they build.** Anyone who builds a useful automation can publish it and set a fee.
  In this entry sales are test mode, so no money moves, but the store already records each sale against the
  creator's listing and shows it in the Creator tab.
- **One creator serves many people.** The expensive model work is done once, when the recipe is built. Each install
  then needs only a little cloud help to configure, and regular runs cost nothing.
- **Offline and on a schedule.** Code and Nano work without a network. Scheduled watches run in the background, and a
  page that hasn't changed costs nothing.
- **Works on the web apps people already use,** in their own signed-in browser, with no integrations to build. Every
  irreversible action needs confirmation.
- **Anyone can build.** Describing a task is enough. Trying it on Nano before publishing, and the server-side checks
  at publish, make the result something others can trust and buy.

## Quality of the idea

- **The big model builds, the small model runs.** Most browser agents call a large model for every click on every run.
  Once calls it when building and configuring, then replays with code and Nano.
- **A platform that creates its own supply.** Create and publish sit next to the store, so the people who use
  automations are also the people who make them. A creator can set a fee, and every listing says which model runs
  which part. Remixing keeps a record of where each recipe came from.
- **Automations that heal themselves.** When a layout changes, the run still finishes on the device, and the binding is
  rebuilt for next time.
- **Honest badges.** Listing badges come from each recipe's own test report. The README table below comes only from
  committed eval files.

## Measured results

Numbers appear here only after a real eval on Chrome, with Gemini Nano on the device and the cloud model through
Firebase AI Logic. The eval page writes a results file to [eval/results](eval/results), and `pnpm eval:table` copies it
into this table ([how the eval runs](eval/results/README.md)). Until that file is committed, the table stays empty on
purpose.

<!-- eval:start -->
_No eval results committed yet._
<!-- eval:end -->

## The Once page

The Once page ([apps/web/hybrid.html](apps/web/hybrid.html), app at `#/app`) is the platform as a single web page. It
runs in Chrome with the same hybrid code as the extension: Gemini Nano through Firebase AI Logic on the device, and
cloud Gemini only with consent on the exact text sent ([engine.ts](apps/web/src/hybrid/engine.ts),
[platform/web.ts](apps/web/src/hybrid/platform/web.ts)). The extension ships the same app as its side panel home
(`once.html`) and runs its schedules in the background ([apps/extension/src/once](apps/extension/src/once)). Its watches
read our own demo pages, and its act items hand off to the extension, which works only on our demo apps.

| Tab | What it does | Code |
|---|---|---|
| Store | **Made by Once** (the automations below) and **From creators** (published listings, each with its creator, price or Free, which model runs which part, rating and installs). **Get**, or **Buy · test mode** with "Test mode: no real money moves." | [StoreTab.tsx](apps/web/src/hybrid/components/StoreTab.tsx), [placement.ts](apps/web/src/hybrid/store/placement.ts) |
| My automations | Installs, settings, Run now and the schedule board. Runs of store automations send counts only. | [MyAutomations.tsx](apps/web/src/hybrid/components/MyAutomations.tsx), [receipt.ts](apps/web/src/hybrid/store/receipt.ts) |
| Activity | Every run with its level, and word for word what was sent to the cloud | [ActivityTab.tsx](apps/web/src/hybrid/components/ActivityTab.tsx), [SentCalls.tsx](apps/web/src/hybrid/components/SentCalls.tsx) |
| Create with cloud | Describe it, the cloud builds it once, try it on Nano, then **Publish to the store**, free or with a fee | [CreateTab.tsx](apps/web/src/hybrid/components/CreateTab.tsx), [report.ts](apps/web/src/hybrid/store/report.ts) |
| Creator tab | Your listings: status, price, installs, runs, rating, test-mode sales and gross, and **View in store** | [CreatorTab.tsx](apps/web/src/hybrid/components/CreatorTab.tsx), [creator.ts](packages/store-client/src/creator.ts) |

Every store write goes through a Cloud Function: publish ([publish.ts](apps/functions/src/publish.ts)), test-mode
orders ([orders.ts](apps/functions/src/orders.ts)), installs ([install.ts](apps/functions/src/install.ts)) and run
counts ([receipts.ts](apps/functions/src/receipts.ts)), called through
[packages/store-client/src/callables.ts](packages/store-client/src/callables.ts). Firestore rules deny every client
write ([firestore.rules](firestore.rules)).

The **Made by Once** shelf has nine automations. Each says how it runs: the level its setup uses, and the level of a regular run.
**L0** is plain code with no model, **L1** is Gemini Nano on the device, **L2** is Gemini in the cloud. The plans are in
[components/look.ts](apps/web/src/hybrid/components/look.ts) for the first four and in each item's folder for the rest.

| Automation | Setup | Regular run | Code |
|---|---|---|---|
| Price drop alert | L2 once: the cloud model picks which page line is the price, and code builds the rule | L0 rule; L1 when the page changed | [catalog.ts](apps/web/src/hybrid/catalog.ts), [configure-price.ts](apps/web/src/hybrid/configure-price.ts), [runs.ts](apps/web/src/hybrid/runs.ts) |
| Results posted watcher | None | L0 while the page is unchanged; L1 judges a change | [catalog.ts](apps/web/src/hybrid/catalog.ts), [runs.ts](apps/web/src/hybrid/runs.ts) |
| Bill to calendar reminder | None | L1 reads the bill, code checks it and saves a calendar file | [catalog.ts](apps/web/src/hybrid/catalog.ts), [runs.ts](apps/web/src/hybrid/runs.ts) |
| Polite reply | None (pick a tone) | L1 rewrites, code checks that the facts are kept | [catalog.ts](apps/web/src/hybrid/catalog.ts), [runs.ts](apps/web/src/hybrid/runs.ts) |
| New posts watcher | L2 once: the cloud model picks which list holds the posts, and code tests the rule | L0 while nothing is new; L1 summarizes new posts | [items/posts](apps/web/src/hybrid/items/posts) |
| Receipt to expense | None | L1 reads the photo or text, code checks it; the cloud only with cloud help on and consent | [items/docs](apps/web/src/hybrid/items/docs) |
| Summarise this page | None | L1 summarizes the page part by part, code checks quotes and numbers | [items/article](apps/web/src/hybrid/items/article) |
| Reorder from Demo Shop | In the extension, L1 first | L0 clicks; L1 when the shop layout changed. Always stops before Place order | [items/act](apps/web/src/hybrid/items/act) |
| Fill a form on Demo Portal | In the extension, L1 first | L1 writes the text, code types it. You press Submit | [items/act-form](apps/web/src/hybrid/items/act-form) |

## Recipes

Thirteen recipes ship in [recipes/](recipes). The first six are pre-installed as the starter pack, turned off. Manual
ones can run right away, and scheduled ones ask for their settings first. Act recipes run only on our demo apps.

| Recipe | Kind | What it does |
|---|---|---|
| [page-watcher](recipes/page-watcher) | Watch | Checks a page on a schedule with plain code. Nano looks only when the text changed. |
| [price-stock-alert](recipes/price-stock-alert) | Watch | Reads price and stock with configured rules (L0). Nano steps in when the layout changes. |
| [morning-digest](recipes/morning-digest) | Watch | Compares a slow-changing page with yesterday's each morning and summarizes what changed. |
| [article-30s](recipes/article-30s) | Transform | On a page visit, gives the gist of the article as a notification. |
| [bill-to-calendar](recipes/bill-to-calendar) | Transform | Reads who a bill is from, the amount and the due date, checks them against the page, and saves a calendar file. |
| [polite-reply](recipes/polite-reply) | Transform | Rewrites a blunt draft in a friendly, formal or brief tone, keeping facts, names and dates. |
| [receipt-to-expense](recipes/receipt-to-expense) | Transform | Reads a receipt image into an expense line (image input on device). |
| [page-to-notes](recipes/page-to-notes) | Transform | Turns the page you are reading into study notes. |
| [weekly-tab-tidy](recipes/weekly-tab-tidy) | Transform | Once a week, suggests open tabs to close in the inbox. Nothing closes without you. |
| [form-helper](recipes/form-helper) | Act | Turns rough notes into one clear paragraph and types it into a form field. |
| [shop-reorder](recipes/shop-reorder) | Act | Searches and adds your usual items in Demo Shop and opens checkout. It never places the order by itself. |
| [mail-to-ticket](recipes/mail-to-ticket) | Act | Turns a Demo Mail message into a Demo Portal ticket, and asks before "Submit". |
| [portal-statement](recipes/portal-statement) | Act | Monthly and unattended: reads the newest Demo Portal statement in a background tab. |

## Run it locally

Everything runs on one machine: the Firebase emulators (project `demo-once`), the demo apps on localhost, and the
extension loaded unpacked. No Firebase project is needed to try it. To also use cloud Gemini, a free Spark project with
the Gemini Developer API free tier is enough (hybrid testing mode). See **[docs/LOCAL.md](docs/LOCAL.md)**.

```sh
pnpm i
pnpm emulators          # Firebase emulators
pnpm dev:web            # web store, and the Once page on http://localhost:5173/hybrid.html#/app
pnpm demo:serve         # demo apps on http://localhost:5174/demo/
pnpm seed               # publish the recipes to the local store as invented demo creators
pnpm dev:ext            # load apps/extension/dist unpacked in Chrome
```

Gemini Nano needs desktop Chrome 139 or later with `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` turned
on, and a machine that meets Chrome's hardware requirements.

## Testing

```sh
pnpm verify             # typecheck, lint, unit tests, script and docs tests, secret and brand scans
pnpm test:rules         # Firestore and Storage rules on the emulators
pnpm test:functions     # Cloud Functions on the emulators
pnpm test:store-client  # store reads and callables on the emulators
pnpm e2e                # Playwright: the real extension test build, fake models, demo apps, emulators
```

CI and Playwright can't run Gemini Nano, so the E2E suite uses scripted fake models
([packages/ai/src/fake-client.ts](packages/ai/src/fake-client.ts)). Real-model numbers come only from the eval page.

## Limits

- Gemini Nano is single-turn, with no chat and no tool calling. It takes about 9,216 tokens per call (we budget 8,000),
  text and JPEG/PNG input only, and English, Japanese, Spanish, German and French. Anything else goes to the cloud with
  consent, or waits.
- It needs desktop Chrome 139 or later on supported hardware. Without Nano, recipes run cloud-assisted with consent
  and quotas.
- "Apps" means web apps in Chrome. Act recipes in this entry run on our own demo apps.
- Alarms fire only while Chrome is running. A missed schedule runs once when Chrome reopens.
- The client enforces the quotas, and a modified client could skip them. App Check and Auth protect the backend.
- The Firebase AI Logic web SDK is experimental. Points still marked `[VERIFY]` in code are listed in
  [docs/FIREBASE_AI_LOGIC.md](docs/FIREBASE_AI_LOGIC.md#8-what-is-verified-and-what-isnt).
- Sales are test mode: no money moves, no fee is taken, and the Creator tab shows gross test-mode sales. Real
  payouts and a platform fee are [PRODUCT_PLAN.md](PRODUCT_PLAN.md) Phase 2. There are no card or payment fields.
- Selling normally unlocks after a creator's free listing has enough verified runs. The local seed grants it to the
  invented demo creator accounts, and only on the emulators.
- The Once app runs text automations from the store on the page itself. Store automations that watch a page on a
  schedule, read images or tabs, or act on a site say so, and open in the Once extension's install screen
  ([placement.ts](apps/web/src/hybrid/store/placement.ts)).

## Repo layout

| Path | What |
|---|---|
| [packages/spec](packages/spec) | Recipe, target, binding and rule types (Zod), step catalog, permissions, risk, validator, hashing |
| [packages/ai](packages/ai) | AI clients (Firebase, fake), router, verifier, prompts, quotas, consent |
| [packages/runtime](packages/runtime) | Runner, code steps, act steps, rule engine, locator engine, outline, ledger, scheduler |
| [packages/configure](packages/configure) | Configure and heal |
| [packages/builder](packages/builder) | Plan, draft, repair, from recording, test cases, fix, moderation |
| [packages/store-client](packages/store-client) | Firebase init, Firestore reads, callables, auth, Remote Config |
| [packages/ui](packages/ui) | Shared React components and tokens |
| [apps/extension](apps/extension) | The Chrome extension (MV3) |
| [apps/web](apps/web) | Web store |
| [apps/functions](apps/functions) | Cloud Functions |
| [apps/demo-apps](apps/demo-apps) | Demo Shop, Demo Mail, Demo Portal |
| [recipes](recipes) | The shipped recipes with listings, tests and sources |
| [eval](eval) | Eval results and the README table script |
| [tests](tests) | E2E, rules and security tests |

Design docs: [PLAN.md](PLAN.md), [docs/HLD.md](docs/HLD.md), [docs/LLD.md](docs/LLD.md),
[docs/TASKS.md](docs/TASKS.md), [docs/TESTING.md](docs/TESTING.md),
[docs/FIREBASE_AI_LOGIC.md](docs/FIREBASE_AI_LOGIC.md), [docs/LOCAL.md](docs/LOCAL.md).

## Disclosures

AI coding assistants were used to build this project. Details and a by-date summary of what was built during the
hackathon are in [docs/SUBMISSION.md](docs/SUBMISSION.md#disclosures). All demo sites, names and test data are invented.
The project uses no third-party brands or logos.

## License

[Apache-2.0](LICENSE). See [NOTICE](NOTICE).
