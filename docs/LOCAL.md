# Running Once locally

Everything runs on this machine, and nothing is deployed. Two modes share one set of commands.

| Mode | `.env.local` | AI | Firestore, Auth, Functions, Storage |
|---|---|---|---|
| **Local** | no real Firebase web config (project `demo-once`) | On-device (Nano) when Chrome has the Prompt API. Cloud (L2) reports unavailable with a reason. | Emulators (`demo-once`) |
| **Hybrid** | real web config + `VITE_USE_EMULATORS=1` (+ App Check debug token) | Firebase AI Logic on the real project, **Gemini Developer API free tier**, both on device and in the cloud. App Check and Remote Config also use the real project. | Emulators (`demo-once`) |

In hybrid mode, `initOnce` (packages/store-client/src/firebase.ts) creates two Firebase apps. The real app handles AI
Logic, App Check and Remote Config. A second app on `demo-once` handles the data services, so the panel, the web store,
the functions emulator, the seed script and the rules tests all share one emulator namespace. `fb.hybrid` and
`fb.dataProjectId` report which mode is active. Both modes stay on free tiers: the emulators cost nothing, and the
real project only needs the Spark plan (no card).

## 1. Prerequisites

- macOS. The team's machine is an Apple M2 with 16 GB, macOS 26.5.1. Other machines should work but have not been
  tried.
- Node 20 or later (see `.nvmrc`) and pnpm 9.15.9 (`corepack enable`).
- Java 11 or later for the Firebase emulators. Java 22 is installed here. The first emulator start downloads the
  emulator binaries once.
- Desktop Chrome 139 or later. The hardware Chrome needs for Gemini Nano is set by Chrome
  (https://developer.chrome.com/docs/ai/get-started). The model download is large, so keep at least 10 GB free after it.
- For E2E only: Playwright's Chromium (`pnpm exec playwright install chromium`, once).

## 2. Install

```sh
pnpm i
cp .env.example .env.local        # leave the Firebase values empty for local mode
```

`.env.local` is git-ignored. Never commit it, and never paste its values into issues or docs. `pnpm check:secrets` scans
for them.

## 3. Start the local stack

Use three terminals:

```sh
pnpm emulators            # auth 9099, firestore 8080, functions 5001, storage 9199, hosting 5000, UI 4000
pnpm demo:serve           # demo apps on http://localhost:5174/demo/ (+ /demo-pages/*)
pnpm seed                 # publish the recipes to the local store (needs the emulators)
```

Optional:

```sh
pnpm dev:web              # web store on http://localhost:5173, the Once page on http://localhost:5173/hybrid.html#/app
```

If port 5000 is taken (macOS AirPlay Receiver), run the emulators without hosting:
`firebase emulators:exec --project demo-once --only auth,firestore,functions,storage "pnpm seed"`, or turn the receiver off.

The demo apps are Demo Shop (`/demo/shop`), Demo Mail (`/demo/mail`), Demo Portal (`/demo/portal`) and a control page
(`/demo/control`) that switches between layouts v1 and v2, resets data and toggles "require sign-in". The emulator UI is
at http://localhost:4000.

`pnpm seed` publishes every recipe through the real `publishRecipe` function. If no committed eval file exists, it uses
a test report from the recipe tests with fake models, labeled "fake-AI test report (local)". `pnpm seed --dry-run`
checks the requests without the network.

## 4. Build and load the extension

| Build | Command | What it has |
|---|---|---|
| Development | `pnpm dev:ext` (watches and rebuilds) | Real AI clients, localhost allowed, a fixed extension id, the eval page at `#/eval`, the App Check debug token from `.env.local` |
| Test | `pnpm build:ext:test` | Fake models scripted by the E2E tests (`VITE_FAKE_AI=1`), localhost allowed. Used by `pnpm e2e`. |
| Release | `pnpm build:ext`, then `pnpm release` | Test switches forced off and no debug token. `pnpm release` zips it to `dist-release/` and refuses a bundle that has test flags or a token. |

All three write to `apps/extension/dist`. To load it: open `chrome://extensions`, turn on Developer mode, choose **Load
unpacked** and select `apps/extension/dist`. Then open the side panel from the toolbar icon. `pnpm e2e` rebuilds `dist`
as the test build, so run `pnpm dev:ext` again afterwards.

## 5. Gemini Nano in Chrome

1. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, and relaunch Chrome.
2. Open `chrome://on-device-internals` to see whether the model is ready. If it can be downloaded but isn't yet, use
   **Prepare Nano** on the Once page (`http://localhost:5173/hybrid.html#/app`, after `pnpm dev:web`). Chrome only
   downloads the model after a click.
3. In Once, on-device AI (L1) is used only when Chrome reports the model as `available`. Otherwise the app shows the
   reason: no Prompt API, a model that can still be downloaded, or an unsupported device.

L1 also needs a non-empty Firebase `apiKey`, because the SDK rejects an empty key even on device. The local demo config
has a dummy key, so L1 works in local mode too.

## 6. What works with no Firebase project (local mode)

- The store, search, listings, test checkout, install, library, activity ledger, inbox, reviews after a run and
  reports, all against the emulators.
- Anonymous sign-in, and "Sign in with Google" through the Auth emulator's test accounts.
- Configure with forms only (no model) or with Nano. Runs at L0 (code, rules, locators) and at L1 (Nano), including
  scheduled runs, heal and re-locate on the demo apps.
- The Studio editor, JSON view, test bench and debugger with code steps and Nano.
- Moderation and the weekly re-test use the "local fallback" keyword policy in the functions emulator.

What doesn't work in local mode: anything that needs cloud Gemini (L2). That covers the Studio builder (describe or
record, then build), cloud configure and heal, and hard cases that fail on Nano. These show "cloud AI is not
available", with the reason "Firebase project "demo-once" is a local demo project; add a real Firebase config to
.env.local to use cloud AI". Nothing crashes, and no consent dialog appears for a call that can't happen.

## 7. Hybrid testing mode (free tiers only)

This mode uses a real Firebase project only for Firebase AI Logic, App Check and Remote Config. Everything else stays on
the emulators. The Spark plan is enough, and no card is needed.

1. **Create a project.** In the Firebase console, add a project. Google Analytics is not needed. It stays on the Spark
   plan.
2. **Enable Firebase AI Logic.** Go to *Build → AI Logic → Get started* and choose the **Gemini Developer API**, not
   Vertex AI, which bills from the first call. The console enables the APIs it needs. The Gemini key it creates stays
   on the server side of AI Logic: don't copy it into the app.
3. **Register a web app.** Go to *Project settings → General → Your apps → Add app → Web*. Copy the config values into
   `.env.local`: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
   `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID` and `VITE_FIREBASE_APP_ID`.
4. **App Check debug token.** Under *App Check → Apps*, register the web app. The console asks for a provider: reCAPTCHA
   Enterprise works, and our development builds never load it. Then open the app's menu, choose *Manage debug tokens*,
   add a token, and put it in `VITE_APPCHECK_DEBUG`. Development builds use only the debug token, and production builds
   drop it. [VERIFY the exact console labels; they change.] To enforce App Check for AI Logic, go to *App Check → APIs →
   Firebase AI Logic → Enforce*. Do this only after a call with the token works.
5. **Keep the data on the emulators.** Keep `VITE_USE_EMULATORS=1` in `.env.local`.
6. **Restart the dev builds.** Vite reads `.env.local` only at start, so restart `pnpm dev:ext` and `pnpm dev:web`, and
   reload the extension in `chrome://extensions`.

Remote Config: nothing needs to be published. The defaults in `remoteconfig.template.json` are built in, and an empty
real template keeps them. To try a change, such as `quota_user_daily_cloud` = 1, add that key in the console.

### Free tiers only

- **Firebase AI Logic:** pick the **Gemini Developer API** when you enable it, not Vertex AI. The free tier has daily rate limits, so a large eval run may need spreading out.
- **App Check:** create a debug token under *App Check → Apps → Manage debug tokens* and put it in `VITE_APPCHECK_DEBUG`. No reCAPTCHA key is needed for extension pages.
- **Firestore, Auth, Functions, Storage:** emulators only, so they cost $0 and need no Blaze plan for local work.
- **Server-side Gemini in functions:** optional, and only for manual hybrid sessions. Without `GEMINI_API_KEY`, moderation and the weekly retest use a deterministic keyword-policy fallback labeled "local fallback", and the emulator tests expect that label. To try real Gemini by hand, set a Gemini Developer API free-tier key for that one emulator session only: `GEMINI_API_KEY=<your key> pnpm emulators`. Don't export it in your shell or profile. The functions emulator passes the whole shell environment to the functions, so with the key set `pnpm test:functions` fails its "local fallback" checks, and every test or seed publish makes one or two real Gemini calls against the free-tier daily limit.
- **Before tests or seeding:** `pnpm test:rules`, `test:functions` and `test:store-client` start their own emulators without the key, and so does `pnpm e2e`. But `pnpm e2e` reuses running emulators, so stop any emulator session that has the key first. For anything else, `unset GEMINI_API_KEY`, or prefix the command, as in `env -u GEMINI_API_KEY pnpm test:functions`.
- **Safety net:** before anything leaves the emulators, set a budget alert. The app's own quotas (Remote Config `quota_*`) cap cloud calls per user, install and creator.

## 8. Check that cloud AI (L2) works

1. Run `pnpm dev:web` and open `http://localhost:5173/hybrid.html#/app`. The **Cloud AI** status pill should say
   *Configured*, and the **Nano** pill shows the device state. Open the pills for the reasons and model names.
2. Build an automation there with the cloud. The send preview shows exactly what goes to the cloud, and the activity
   list shows an L2 entry with what was sent.
3. In the extension (development build), open the Studio, describe a task and build it. A consent dialog shows the full
   prompt before the call. After it, Activity's "left this device" view shows the same text.
4. The eval page (`#/eval`) records whether the device and the cloud were available, and shows it with the results.

If it fails:

| Message | Cause |
|---|---|
| `... is a local demo project; add a real Firebase config ...` | `.env.local` still has `demo-once`, or the dev build was not restarted |
| `the Firebase config has no apiKey ...` | `VITE_FIREBASE_API_KEY` is empty |
| `L2 call failed: ... 403 ...` or an App Check error | the debug token is missing or not registered, or this is a release build (no token) while App Check is enforced |
| `QUOTA_REACHED` with "L2 call failed" | the free tier's rate limit (HTTP 429). Wait, or spread the run out. Our own quota messages say "daily cloud AI limit reached". |
| `L2 call failed: ... model ... not found` | the model in `cloud_model` or `builder_model` isn't offered to the project. Set another one in Remote Config. |

## 9. Tests

Checks (in a shell without `GEMINI_API_KEY`): `pnpm verify` (it also runs the `scripts/` and `docs/` tests), `pnpm test:rules`, `pnpm test:functions`, `pnpm test:store-client`, then the builds (`pnpm build:ext`, `build:ext:test`, `build:web`, `build:demo`, `build:functions`), `pnpm release` (refuses test flags and the App Check debug token in the bundle) and `pnpm e2e`.

- `pnpm verify` doesn't need the emulators. The rules, functions and store-client suites start their own emulators
  with `firebase emulators:exec`. Stop a running `pnpm emulators` first if its ports are taken.
- `pnpm e2e` builds the test extension and the demo apps, starts or reuses the emulators and the demo server, seeds the
  store, and runs Playwright with one worker. Pick one spec with `pnpm exec playwright test --grep E2E-09`. Set
  `E2E_HEADED=1` to watch, `E2E_SKIP_BUILD=1` to reuse `apps/extension/dist`, and `E2E_NO_EMULATORS=1` to skip the specs
  that need the store.
- None of these use a real model. Unit tests use `FakeAIClient`, and E2E scripts the fake through
  `chrome.storage.local.__fakeAiScript`.

## 10. Real-model eval

Gemini Nano can't run in CI, so real numbers come from the eval page in a development build, on this Mac, in hybrid
mode for the cloud parts. The steps, the file format and the rules are in
[eval/results/README.md](../eval/results/README.md). In short: run `pnpm demo:serve` and `pnpm dev:ext`, open
`#/eval`, run it, save the downloaded file to `eval/results/`, then run `pnpm eval:table`. Never edit a number by hand.

## First run of the extension

On the first run, the service worker pre-installs the starter pack (recipes 1–6) **turned off**. Manual recipes can run
right away. A scheduled or page-visit recipe asks for its settings (and the site permission) before it can be turned
on. Uninstalling a starter recipe sticks.

## What was and wasn't verified on this machine

As of 29 Nov 2026, on the team's Mac:

- **Verified:** the auth, Firestore and Storage emulators start, and the rules tests pass against them. The functions
  emulator tests pass (run once on other ports, because another session held the default ones). The demo apps serve
  both layouts. In hybrid mode, a cloud (L2) call went through Firebase AI Logic on the Gemini Developer API with only
  an App Check debug token, from the Once page. It was a price setup pick, logged to the git-ignored
  `.build/hybrid-runs.json`. The real SDK in Node reports L2 unavailable for `demo-once` without crashing.
- **Not verified yet:** a recorded Gemini Nano (L1) answer on this machine. Hybrid inference inside the extension's
  offscreen document. Google sign-in through `chrome.identity` with a real project. The hosting emulator on port 5000
  while AirPlay Receiver is on. The full E2E suite green in one run. The CI workflow, which has never run. These are the
  `[VERIFY]` and spike items in CLAUDE.md and [FIREBASE_AI_LOGIC.md](FIREBASE_AI_LOGIC.md).
