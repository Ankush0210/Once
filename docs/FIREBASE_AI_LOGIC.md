# Firebase AI Logic in Once

This page lists where Once imports and calls Firebase AI Logic, with file paths and line numbers. Every model call in the
client goes through one file, [`packages/ai/src/firebase-client.ts`](../packages/ai/src/firebase-client.ts). Everything
else talks to the `AIClient` interface ([packages/ai/src/client.ts](../packages/ai/src/client.ts)). The router, the
locator engine, configure, heal and the builder decide which level to use and when.

Each line reference has the form [`from 'firebase/ai'`](../packages/ai/src/firebase-client.ts#L3): the linked line
contains the code shown in the link text.
`pnpm test:docs` checks every reference ([docs-claims.test.ts](docs-claims.test.ts)), so if code moves, the test fails
until the line numbers here are updated.

To check it yourself:

```sh
grep -rn "from 'firebase/ai'" packages apps        # exactly one file
grep -rn "createFirebaseClients\|new FirebaseAIClient" apps packages --include='*.ts*' | grep -v test
```

ESLint enforces the single import with [`no-restricted-imports`](../eslint.config.js#L17). The only exception is that
file and its test ([`firebase-client.ts`](../eslint.config.js#L22)).

## 1. The SDK calls (one file)

| What | Where |
|---|---|
| Import (`getAI`, `getGenerativeModel`, `GoogleAIBackend`, `InferenceMode`, `InferenceSource`, `Schema`, `AIError`) | [`from 'firebase/ai'`](../packages/ai/src/firebase-client.ts#L3) |
| One `AI` instance per client, on the **Gemini Developer API** backend | [`getAI(this.opts.app`](../packages/ai/src/firebase-client.ts#L123) |
| **L1** model: Gemini Nano through Chrome's Prompt API | [`InferenceMode.ONLY_ON_DEVICE`](../packages/ai/src/firebase-client.ts#L127) |
| L1 session languages (Chrome requires them) and image input | [`expectedInputs`](../packages/ai/src/firebase-client.ts#L133) |
| L1 structured output (JSON Schema from our `OutSchema`) | [`responseConstraint`](../packages/ai/src/firebase-client.ts#L136) |
| **L2** model: Gemini in the cloud | [`InferenceMode.ONLY_IN_CLOUD`](../packages/ai/src/firebase-client.ts#L141) |
| L2 structured output (`responseMimeType: 'application/json'` + Firebase `Schema`) | [`responseSchema: toFirebaseSchema`](../packages/ai/src/firebase-client.ts#L146) |
| The call itself, text plus an optional inline JPEG/PNG, raced against a timeout | [`model.generateContent`](../packages/ai/src/firebase-client.ts#L95) |
| An L1 reply must report `inferenceSource` on device, or it is rejected | [`InferenceSource.ON_DEVICE`](../packages/ai/src/firebase-client.ts#L96) |
| Download Nano from a user gesture ("Prepare Nano") | [`initializeDeviceModel`](../packages/ai/src/firebase-client.ts#L114) |
| L1 availability: Prompt API present, then `LanguageModel.availability()` | [`languageModel()!.availability()`](../packages/ai/src/firebase-client.ts#L195) |
| L2 availability: a real project (not `demo-*`) with an API key | [`export function cloudUnavailableReason`](../packages/ai/src/firebase-client.ts#L181) |
| SDK errors to our error codes (cloud 429 becomes `QUOTA_REACHED`) | [`export function errorCodeFor`](../packages/ai/src/firebase-client.ts#L210) |
| The three clients every app uses: device (L1), cloud (L2, `cloud_model`), builder (L2, `builder_model`) | [`export function createFirebaseClients`](../packages/ai/src/firebase-client.ts#L166) |

### Modes

We only use `ONLY_ON_DEVICE` and `ONLY_IN_CLOUD`, and never `PREFER_ON_DEVICE` or `PREFER_IN_CLOUD` (HLD ADR-3). Our
router picks the level for each call, so the activity ledger always knows which model answered, and nothing goes to the
cloud without consent.

There is one guard on top of the SDK. In `@firebase/ai` 2.16, when Chrome has no Prompt API, the SDK builds no device
adapter, and an `ONLY_ON_DEVICE` request goes to the cloud instead. So L1 checks for the Prompt API before any SDK call
([`languageModelMissing() ??`](../packages/ai/src/firebase-client.ts#L77)). It also rejects any reply whose
`inferenceSource` is not on device. Data never leaves the device on a path that was supposed to stay local.

## 2. Call sites by purpose

Every row ends in `AIClient.generate()`, which is `FirebaseAIClient.generate()` in real builds and `FakeAIClient` in
tests and in the E2E test build.

| Purpose | Level | Call | Gates before the call |
|---|---|---|---|
| **Build** (plan, draft, from recording, test cases, fix, moderation pre-check) | L2 only, builder model | [`deps.cloud.generate`](../packages/builder/src/call.ts#L48) | availability, creator build quota [`deps.quota.allow('build'`](../packages/builder/src/call.ts#L43), consent with the full prompt |
| **Configure** (per install: model picks candidate ids, code builds and live-tests the binding) | L1, then L2 for what L1 missed | [`client.generate(prompt, PickSchema`](../packages/configure/src/configure.ts#L194) in [`export async function pickLoop`](../packages/configure/src/configure.ts#L175) | token budget and availability for L1. For L2: setup quota and consent ([`decideConsent(req`](../packages/configure/src/configure.ts#L162)) |
| **Heal** (rebuild a stale binding; old one kept for rollback) | pending locators first (no model), then L1, then L2 | [`export async function heal`](../packages/configure/src/heal.ts#L174) calls [`pickLoop(s`](../packages/configure/src/heal.ts#L89) and [`pickTargets(s`](../packages/configure/src/heal.ts#L145), which reach the configure call above | the same, with quota purpose `heal` |
| **Re-locate** during a run (a button moved) | L0 stored locator, then L1 pick, then L2 pick | [`client.generate(prompt, PickSchema`](../packages/runtime/src/act/resolve-target.ts#L163) in [`export function createLocatorEngine`](../packages/runtime/src/act/resolve-target.ts#L61) | L2: permission, quota, consent with purpose `relocate` ([`decideConsent(req`](../packages/runtime/src/act/resolve-target.ts#L202)) |
| **Re-locate** in the Studio step debugger | L1 or L2, the creator picks | [`client.generate(prompt, PickSchema`](../apps/extension/src/sidepanel/state/studio-debug.ts#L214) | L2: build quota and consent |
| **L0** compiled rules (no model) | L0 | [`deps.rules.apply`](../packages/ai/src/router.ts#L94) | the verifier checks the result. A failure marks the binding stale |
| **L1** AI step (judge, extract, rewrite, summarize, classify) | L1, one retry with the failed checks | [`deps.device.generate`](../packages/ai/src/router.ts#L185), the `agree` second answer at [`deps.device.generate`](../packages/ai/src/router.ts#L191) | [`deps.device.available()`](../packages/ai/src/router.ts#L170), token limit, language |
| **L2** AI step (hard case, too long, unsupported language, device down) | L2 | [`deps.cloud.generate`](../packages/ai/src/router.ts#L150) | `cloud.ai` permission, policy, online, [`deps.cloud.available()`](../packages/ai/src/router.ts#L115), [`deps.quota.allow('run')`](../packages/ai/src/router.ts#L116), consent ([`decideConsent(req`](../packages/ai/src/router.ts#L142)); the ledger stores what was sent ([`info.sentPreview = ledgerPreview`](../packages/ai/src/router.ts#L149)) |

Every model output is checked by code before use ([packages/ai/src/verifier.ts](../packages/ai/src/verifier.ts)). For
configure, heal and re-locate, the model only returns candidate ids. Code builds the locator or rule and tests it on the
live page ([packages/configure/src/build-binding.ts](../packages/configure/src/build-binding.ts),
[packages/configure/src/live-test.ts](../packages/configure/src/live-test.ts)).

## 3. Where the clients are created

| Context | Where |
|---|---|
| Extension: side panel and offscreen runner (all real runs, configure, heal) | [`createFirebaseClients(o.fb.app`](../apps/extension/src/shared/firebase.ts#L80) |
| Extension: background (scheduled) runs in the offscreen document | [`createRunEnv('offscreen'`](../apps/extension/src/offscreen/main.ts#L13) |
| Extension: the run pipeline (router + locator engine), configure and heal | [`createLocatorEngine({`](../apps/extension/src/run/deps.ts#L183), [`createRouter({`](../apps/extension/src/run/deps.ts#L184), [`await heal(binding`](../apps/extension/src/run/deps.ts#L236), [`return configure(recipe`](../apps/extension/src/run/panel.ts#L76) |
| Extension: Studio builder | [`createBuilder({`](../apps/extension/src/sidepanel/state/wiring.ts#L52), with the builder client from [`builder: builderClient`](../apps/extension/src/sidepanel/state/studio-test-wiring.ts#L67) |
| Extension: eval page (`#/eval`, development builds only) | [`createRouter({`](../apps/extension/src/sidepanel/pages/eval/runner.ts#L408), [`createLocatorEngine({`](../apps/extension/src/sidepanel/pages/eval/runner.ts#L420) |
| Web store: Studio fallback runner | [`createFirebaseClients(fb.app`](../apps/web/src/studio/runner.ts#L80) |
| Web: the Once page (`/hybrid.html`, app at `#/app`) | [`new FirebaseAIClient('L1'`](../apps/web/src/hybrid/platform/web.ts#L48), [`new FirebaseAIClient('L2', { app: fb.app, model`](../apps/web/src/hybrid/platform/web.ts#L49), [`const builderCloud`](../apps/web/src/hybrid/platform/web.ts#L50); build and run through [`createBuilder({`](../apps/web/src/hybrid/engine.ts#L54) and [`return createRouter({`](../apps/web/src/hybrid/engine.ts#L147); price configure picks at [`client.generate(prompt, PickSchema)`](../apps/web/src/hybrid/candidates.ts#L540) |
| Extension: the Once app in the side panel (`once.html`) and its background runs (offscreen) | [`createFirebaseClients(fb.app, rcPolicy)`](../apps/extension/src/once/deps.ts#L83), the same hybrid code as the web page |

The Once page also reads Chrome's `LanguageModel` global directly, but only to show Nano's status and to start the
download. It sends no prompts that way. All inference goes through `FirebaseAIClient`.

## 4. App Check

Code: [packages/store-client/src/firebase.ts](../packages/store-client/src/firebase.ts), in
[`export function initOnce`](../packages/store-client/src/firebase.ts#L123). It runs in every extension context and in
the web app, before any AI call.

- A **debug token** alone is enough: [`FIREBASE_APPCHECK_DEBUG_TOKEN = opts`](../packages/store-client/src/firebase.ts#L137),
  then [`initializeAppCheck(app`](../packages/store-client/src/firebase.ts#L142). Extension pages can't load the
  reCAPTCHA script, so without a site key we pass a no-op provider
  ([`new CustomProvider`](../packages/store-client/src/firebase.ts#L141)). In debug mode the SDK never asks that
  provider for a token. The contest rules accept debug tokens.
- With a reCAPTCHA Enterprise site key (hosted web store visitors):
  [`new ReCaptchaEnterpriseProvider`](../packages/store-client/src/firebase.ts#L140).
- The debug token is read only in development builds
  ([`VITE_APPCHECK_DEBUG: (import.meta`](../packages/store-client/src/firebase.ts#L88)), so production bundles never contain
  it. `pnpm release` also scans the zip for it.
- Enforcing App Check for Firebase AI Logic is a console switch. See the TODO in [SUBMISSION.md](SUBMISSION.md).

**Hybrid testing mode.** With a real web config and `VITE_USE_EMULATORS=1`, `app` is the real project (AI Logic, App
Check, Remote Config). Auth, Firestore, Functions and Storage use a second app on `demo-once` that is connected to the
emulators ([`const dataApp = hybrid`](../packages/store-client/src/firebase.ts#L129),
[`connectFirestoreEmulator(db`](../packages/store-client/src/firebase.ts#L155)). See [LOCAL.md](LOCAL.md).

## 5. Other Firebase products

| Product | Use | Where |
|---|---|---|
| Authentication | Anonymous sign-in for getting free listings and sending run counts; a Google-linked account to publish or buy. On the auth emulator, Google sign-in is simulated from an email ([`export function signInLocalGoogle`](../packages/store-client/src/auth.ts#L64)), so the same email is the same account in the web page and the extension | [`signInAnonymously(fb.auth)`](../packages/store-client/src/auth.ts#L27), in the Once app [`signInLocalGoogle(fb, mail, name)`](../apps/web/src/hybrid/store/firebase.ts#L20) |
| Firestore | Store reads only. Clients can't write (rules deny it). | [packages/store-client/src/reads.ts](../packages/store-client/src/reads.ts), [firestore.rules](../firestore.rules) |
| Cloud Functions | Every store write: publish, install, receipts, reviews, orders, reports, admin, ranking, re-test | [apps/functions/src/index.ts](../apps/functions/src/index.ts), [packages/store-client/src/callables.ts](../packages/store-client/src/callables.ts) |
| Cloud Functions, from the Once app | The platform loop, all through one store adapter ([apps/web/src/hybrid/store/firebase.ts](../apps/web/src/hybrid/store/firebase.ts)): publish from Create, **Buy · test mode** (a test-mode order and an entitlement; no money moves), installs, and counts-only run receipts | [`publishRecipe(fb, req)`](../apps/web/src/hybrid/store/firebase.ts#L67), [`createTestOrder(fb, { recipeId })`](../apps/web/src/hybrid/store/firebase.ts#L86), [`recordInstall(fb, { recipeId, version })`](../apps/web/src/hybrid/store/firebase.ts#L87), [`reportRun(fb, req)`](../apps/web/src/hybrid/store/firebase.ts#L88) |
| Firestore, from the Once app | **From creators** and the **Creator** tab: published listings, the creator's own listings in every status, and their test-mode orders as seller | [`searchListings(fb, text, opts)`](../apps/web/src/hybrid/store/firebase.ts#L72), [`creatorSummary(fb)`](../apps/web/src/hybrid/store/firebase.ts#L89), which reads both at [`listMyListings(ctx), listMyOrders(ctx, 'seller')`](../packages/store-client/src/creator.ts#L32) |
| Storage | Listing icons (signed upload URL from a function) | [storage.rules](../storage.rules), [apps/functions/src/icons.ts](../apps/functions/src/icons.ts) |
| Remote Config | Models, limits, quotas, kill switch (below) | [`await fetchAndActivate(rc)`](../packages/store-client/src/remote-config.ts#L77) |

## 6. Remote Config keys

The template is [remoteconfig.template.json](../remoteconfig.template.json). The client loads it in
[`export async function loadRemoteConfig`](../packages/store-client/src/remote-config.ts#L70) (at most once an hour).
Local configs skip the network and keep the defaults. The extension uses
[`export async function loadRc`](../apps/extension/src/shared/rc.ts#L22). Values reach code only through `policy()`,
built by [`export function policyFrom`](../packages/ai/src/policy.ts#L48) with the defaults in
[`export const RC_DEFAULTS`](../packages/ai/src/policy.ts#L24). A test keeps those defaults equal to the template.
Models and limits are never hard-coded elsewhere.

| Key | Default | Used for |
|---|---|---|
| `cloud_enabled` | `true` | Kill switch for all L2 calls |
| `cloud_model` | `gemini-3.5-flash-lite` | L2 for AI steps, configure, heal and re-locate |
| `builder_model` | `gemini-3.5-flash` | L2 for the builder (plan, draft, fix, test cases, moderation) |
| `device_token_limit` | `8000` | Estimated prompt tokens allowed on device (Nano's limit is about 9,216) |
| `device_input_chars` | `12000` | Input characters sent to the device |
| `device_languages` | `["en","ja","es","de","fr"]` | Languages routed to Nano. Others go to the cloud. |
| `min_schedule_minutes` | `15` | Minimum schedule interval (validator rule 10) |
| `heal_after_failures` | `1` | Failures before a binding is marked stale |
| `approval_ttl_hours` | `12` | How long a paused unattended commit waits for approval |
| `quota_user_daily_cloud` | `20` | L2 run calls per user per day |
| `quota_setup_per_install` | `3` | L2 configure calls per install |
| `quota_heal_per_install_week` | `3` | L2 heal calls per install per ISO week |
| `quota_creator_daily_build` | `300` | Builder calls per creator per day |
| `quota_trusted_creator_daily_build` | `1000` | Builder calls per trusted creator per day |
| `publish_min_pass_rate` | `0.6` | Minimum test pass rate to publish |
| `seller_min_verified_runs` | `5` | Verified runs on a free listing before selling |
| `kill_switch_recipes` | `[]` | Recipe ids that must not run |
| `featured_recipes` | (list of ids) | Store home shelf |
| `commit_words` | (word list) | Words that make an act target a commit (always confirmed) |

The model names were checked on the Gemini Developer API on 28 Nov 2026 (see the template's descriptions). Change them
in Remote Config, not in code.

## 7. Server-side Gemini (not Firebase AI Logic)

Two functions call Gemini on the server: listing moderation at publish (including every publish from the Once app's
Create tab, whose dialog says that the store's policy check reads the title, description and recipe), and the weekly
re-test. They use
[`import { GoogleGenAI }`](../apps/functions/src/lib/gemini.ts#L4) with a `GEMINI_API_KEY` secret, and they never ship
that key to clients. Locally there is no key, so [`export function geminiFromEnv`](../apps/functions/src/lib/gemini.ts#L88)
returns nothing, and a deterministic keyword policy decides instead
([`export function localModeration`](../apps/functions/src/moderation.ts#L97)). Its results are labeled
"local fallback". No user data goes through these functions, only listing text and test cases.

## 8. What is verified and what isn't

These are checked by unit tests with `firebase/ai` mocked
([packages/ai/test/firebase-client.test.ts](../packages/ai/test/firebase-client.test.ts)): the mode for each level, the
structured-output parameters, image parts, timeouts, error mapping, and that no SDK call is made without the Prompt
API.

Checked by hand on the team's Mac in hybrid mode (28–29 Nov 2026): an L2 call (a price setup pick) through Firebase AI
Logic on the Gemini Developer API, with only an App Check debug token, from the Once page. Still open, and marked
`[VERIFY]` in code:

- Gemini Nano (L1) answering through `ONLY_ON_DEVICE` on this machine in a recorded run. It has not been recorded yet.
- Which states `LanguageModel.availability()` returns, and the `responseConstraint` option path.
- Whether the on-device path honors the `AbortSignal`. We also stop waiting ourselves, so a timeout works either way.
- Hybrid inference in the extension's offscreen document (spike S4).

Numbers for any of this appear only in committed `eval/results/*.json` files ([eval/results/README.md](../eval/results/README.md)).
