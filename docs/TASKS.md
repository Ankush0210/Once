# Once: Implementation Plan (tasks, file structure, order)

Status: v1, 28 Nov 2026. Built from [PLAN.md](../PLAN.md), [HLD.md](HLD.md), [LLD.md](LLD.md) and [TESTING.md](TESTING.md). Every task here is in scope; nothing is optional.

---

## 0. How to use this file

- **One task card = one Claude Code session**, in its own git worktree (`git worktree add ../once-<task> -b task/<id>`).
- **Start a session** with: "Do task `<ID>` from docs/TASKS.md. Read CLAUDE.md, the LLD sections listed on the card, and the files it depends on. Write the tests first."
- **Card fields**:
  - **Depends**: tasks that must be merged first. Anything else can run in parallel.
  - **Read**: the LLD/HLD/TESTING sections that hold the contract.
  - **Files**: the files the session may create or change. Touching other files needs a human OK.
  - **Steps**: subtasks; tick them in the PR description.
  - **Done when**: the acceptance tests. They must pass in `pnpm verify`, plus any listed E2E or manual check.
  - **Est**: focused hours for one session.
- **Definition of done for every card**:
  - tests written first and passing;
  - `pnpm verify` green;
  - no `any` in public types;
  - no new dependency without a line in the PR saying why;
  - the human reviewer has signed off on protected paths (CLAUDE.md);
  - merged to `main` with a squash commit `<ID>: <title>`.
- **Contracts freeze**: after A1–A5, A6 (interfaces), B1 (messages) and C3 (store-client types) merge on Sat, changes to LLD §2–§8 or §14 need the engine owner's approval and a note in the PR.

## 1. Repository file structure

The repo root is this folder (`BuildAIHackathon/`). Paths are what the tasks create.

```
.
├── .claude/skills/                 add-step-type, add-recipe, firebase-hybrid, extension-debug, run-eval, submission-check, task-card
├── .github/workflows/ci.yml
├── .env.example                    VITE_* Firebase config, VITE_RECAPTCHA_ENTERPRISE_KEY, VITE_OAUTH_CLIENT_ID, VITE_DEMO_BASE_URL, VITE_FAKE_AI, VITE_ALLOW_LOCALHOST
├── .gitignore  .nvmrc  .prettierrc  eslint.config.js  tsconfig.base.json  vitest.workspace.ts  playwright.config.ts
├── package.json  pnpm-workspace.yaml  pnpm-lock.yaml
├── firebase.json  .firebaserc  firestore.rules  firestore.indexes.json  storage.rules  remoteconfig.template.json
├── LICENSE (Apache-2.0)  NOTICE  README.md  CLAUDE.md  PLAN.md  PRODUCT_PLAN.md
├── docs/
│   ├── HLD.md  LLD.md  TASKS.md  TESTING.md
│   ├── FIREBASE_AI_LOGIC.md        exact files where Firebase AI Logic is imported and called (F7)
│   ├── DEMO_SCRIPT.md              video script and shot list (F9)
│   ├── SUBMISSION.md               Devpost text, testing instructions, disclosures (F8, F10)
│   └── images/                     architecture and ladder diagrams, screenshots
├── packages/
│   ├── spec/                       @once/spec — M1
│   │   └── src/ index.ts errors.ts json.ts outschema.ts recipe.ts targets.ts bindings.ts catalog.ts
│   │            permissions.ts risk.ts template.ts safe-regex.ts validate.ts canonical.ts testcase.ts categories.ts
│   ├── ai/                         @once/ai — M3
│   │   └── src/ index.ts client.ts fake-client.ts firebase-client.ts schema-convert.ts prompt.ts pick-prompt.ts
│   │            tokens.ts lang.ts normalize.ts verifier.ts router.ts policy.ts quota.ts consent.ts
│   ├── runtime/                    @once/runtime — M2
│   │   └── src/ index.ts context.ts runner.ts registry.ts resolve.ts ledger.ts run-state.ts scheduler.ts
│   │            rules.ts outline-html.ts html-text.ts
│   │            steps/ read-page.ts read-selection.ts fetch-page.ts diff.ts compare.ts template.ts regex.ts
│   │                   store.ts notify.ts inbox.ts show.ts make-ics.ts download-csv.ts copy.ts tabs.ts capture.ts
│   │            act/   fingerprint.ts make-locator.ts resolve-target.ts risk-runtime.ts exec.ts sequence.ts
│   │            testing/ fake-host.ts fake-tab-driver.ts dom-snapshots.ts
│   ├── configure/                  @once/configure — M5
│   │   └── src/ index.ts configure.ts heal.ts build-binding.ts live-test.ts prompts.ts
│   ├── builder/                    @once/builder — M4
│   │   └── src/ index.ts plan.ts draft.ts repair.ts from-recording.ts test-cases.ts fix.ts patch.ts moderate.ts
│   │            catalog-table.ts prompts/{plan,draft,recording,tests,fix,moderate}.ts
│   ├── store-client/               @once/store-client — M6
│   │   └── src/ index.ts types.ts firebase.ts auth.ts remote-config.ts listings.ts search.ts versions.ts
│   │            install.ts receipts.ts reviews.ts orders.ts reports.ts publish.ts admin.ts
│   └── ui/                         @once/ui — M7
│       └── src/ tokens.css index.ts components/ Button Card Badge LevelBadge RiskBadge PermissionList StepDiagram
│                Stars Rating Dialog ConfirmDialog ConsentDialog Toast Tabs EmptyState Skeleton ListingCard
│                PriceTag Provenance DiffView JsonEditor Screenshot QuotaMeter (.tsx)
├── apps/
│   ├── extension/                  M8
│   │   ├── manifest.config.ts vite.config.ts sidepanel.html offscreen.html
│   │   └── src/
│   │       ├── shared/   messages.ts keys.ts storage.ts idb.ts env.ts firebase.ts auth.ts rc.ts
│   │       │             quota-store.ts consent-store.ts inbox.ts receipts.ts
│   │       ├── sw/       index.ts router.ts offscreen.ts alarms.ts tabs.ts cdp.ts notifications.ts external.ts
│   │       ├── offscreen/ main.ts run-queue.ts
│   │       ├── content/  index.ts handles.ts outline.ts query.ts fingerprint.ts act.ts wait.ts highlight.ts recorder.ts
│   │       ├── drivers/  dom-driver.ts cdp-driver.ts ext-host.ts run-window.ts
│   │       ├── run/      deps.ts start-run.ts
│   │       └── sidepanel/ main.tsx App.tsx routes.tsx state/
│   │                      pages/ store/{Home,Search,Listing,Checkout}.tsx install/Install.tsx
│   │                             library/{Library,LibraryDetail}.tsx activity/{Activity,Inbox}.tsx
│   │                             studio/{Drafts,Build,Editor,Json,Tests,Debug,Publish}.tsx
│   │                             dashboard/Dashboard.tsx profile/Profile.tsx settings/Settings.tsx
│   │                             admin/Admin.tsx eval/Eval.tsx
│   ├── web/                        M9  src/ main.tsx routes.tsx pages/{Home,Search,Listing,Profile,Checkout,Install,Studio,Admin}.tsx
│   ├── demo-apps/                  M11 src/ main.tsx layout.ts control/Control.tsx shop/ mail/ portal/ data/
│   └── functions/                  M10
│       └── src/ index.ts lib/{admin,guards,ratelimit,errors,gemini}.ts publish.ts moderation.ts install.ts
│                receipts.ts reviews.ts orders.ts reports.ts admin-actions.ts icons.ts search-index.ts rank.ts
│                retest.ts demo.ts
├── recipes/<id>/                   recipe.json listing.json tests/*.json sources/*.{html,txt,png} README.md
├── eval/                           results/YYYY-MM-DD.json  scripts/eval-table.ts
├── tests/
│   ├── e2e/                        fixtures/{extension.ts,fake-ai.ts,demo.ts}  *.spec.ts
│   ├── security/                   hostile/*.json  hostile.test.ts
│   └── rules/                      firestore.test.ts storage.test.ts
└── scripts/                        seed-store.ts build-release.ts check-secrets.ts check-brands.ts deploy.sh
```

Each package has `package.json` (name `@once/<pkg>`, `"type": "module"`), `tsconfig.json` extending the base, `src/`, and `test/` with `*.test.ts` next to the module names.

## 2. Tooling and conventions

- **Versions**: Node 20 LTS target (local Node 26 is fine for tooling; functions runtime Node 20/22 [VERIFY]). pnpm 9. Use the latest stable TypeScript 5, Vite, React 18+, Zod, Vitest, Playwright, happy-dom, firebase (≥ 12.5), firebase-admin, firebase-functions (v2 API), firebase-tools, and @firebase/rules-unit-testing at scaffold time. The lockfile is committed.
- **Root scripts** (`package.json`):

| Script | Does |
|---|---|
| `verify` | `typecheck && lint && test && check:secrets && check:brands` |
| `typecheck` / `lint` / `test` | `tsc -b` / eslint / `vitest run` (all packages) |
| `test:rules` | `firebase emulators:exec --only firestore,storage "vitest run tests/rules"` |
| `test:functions` | `firebase emulators:exec --only firestore,functions,auth "vitest run apps/functions"` |
| `e2e` | build extension with `VITE_FAKE_AI=1 VITE_ALLOW_LOCALHOST=1`, start demo apps, run Playwright |
| `build`, `build:ext`, `build:web`, `build:demo`, `build:functions` | builds |
| `dev:ext` / `dev:web` / `demo:serve` | watch builds / local servers |
| `emulators` | `firebase emulators:start` |
| `eval:table` | update the README eval table from the newest `eval/results/*.json` |
| `seed` | `tsx scripts/seed-store.ts` (emulator or prod with `--prod`) |
| `release` | `tsx scripts/build-release.ts` (zip `apps/extension/dist`) |
| `deploy` | `scripts/deploy.sh` (hosting, functions, rules, indexes, storage) |
| `check:secrets` / `check:brands` | scans for keys/tokens and for third-party brand names (list in the script) |

- **Imports**: packages import each other through workspace names only (`@once/spec`). Apps never import `firebase/ai`.
- **Branches**: `task/<ID>`. **Commits**: `<ID>: <imperative summary>`.
- **Env**: `.env.local` (git-ignored) holds the Firebase web config and the App Check debug token. Functions secrets (`GEMINI_API_KEY`, `DEMO_KEY`) live in Secret Manager.

## 3. Order and dependencies

```mermaid
flowchart LR
  S1 & S2 --> S3 --> S7
  S7 --> S4 & S5 & S6
  S7 --> A1 --> A2 & A3 --> A4 --> A5
  A1 --> A6 --> A7 --> A8
  A6 --> A9
  A3 --> A10 --> A11
  A11 --> A12 & A13 & A16
  A16 --> A14 --> A15
  B4 --> A14
  S7 --> B1 --> B2 & B3 & B4
  B3 & B4 --> B5 --> B6
  B2 & B5 --> B7 --> B8
  B7 --> B9
  S5 --> B10
  S7 --> C1 --> C2
  C1 --> C3 --> C4 --> C5
  C3 --> C6 & C7 & C8 & C9 & C10 & C12 & C13
  C10 --> C11
  C13 --> C14
  A8 & A15 --> D4 --> D5
  A6 --> D1 --> D2 & D3
  S7 --> E1
  E1 --> D6 & E2
  D6 --> D7 & D8 & D9 --> D10 --> D11 & D12 --> D13 --> D14
  E2 --> E3 & E4 --> E5 & E6 & E10
  E6 --> E7 --> E8 & E9
  E4 --> E11 --> E12
  S7 --> F1
  A5 & F1 --> F2 & F3 --> F4 --> F5 --> F6
  B1 & F1 --> T1 --> T2 & T3
  F6 --> F7 --> F8
  I1 --> I2 --> I3 --> I4
  F9 --> I3
```

| Window (IST) | Parallel sessions | Tasks |
|---|---|---|
| Sat 28, now → 6 PM | humans + 2 | S1, S2, S3 (humans) · S7 · then S4, S5, S6 |
| Sat 28, 6 PM → midnight | 5 | A1→A5 · A6→A7 · B1→B2 · C1→C3 · E1 · F1 |
| Sun 29, 8 AM → 2 PM | 6–7 | A8, A9, A10→A11, A12, A13 · B3, B4→B5, B10 · C4, C6, C7, C8 · D1 · E2, E3 · T1 |
| Sun 29, 2 PM → 8 PM | 6–7 | A16→A14→A15 · B6, B7→B8, B9 · C5, C9, C10, C12, C13 · D2, D3, D4→D5, D6→D9 · E4→E6 · F2 |
| Sun 29, 8 PM → 1 AM | 6 | D10→D13 · E7→E11 · C11, C14 · F3 · T2, T3 · **I1** · F4 (first real eval) |
| Mon 30, 8 AM → 1 PM | 5 | **I2** · D14, E12 · F5 · fixes from I2 |
| Mon 30, 1 PM → 7 PM | 4 | F6, F7, F8 · polish from bug list |
| Mon 30, 7 PM → 10:30 PM | 2 + humans | F9 (record), F10 · **code freeze 10:30 PM** |
| Mon 30, 10:30 PM → Tue 12:30 AM | humans | **I3**, **I4** — submit |

## 4. Task cards

### Track S: Setup and spikes

#### S1 · Nano go/no-go on this Mac (human)
**Depends:** – · **Est:** 0.5 h · **Read:** PLAN §6
- [ ] Update Chrome to ≥ 139. Enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` (and `#optimization-guide-on-device-model` if shown) and relaunch.
- [ ] Free disk to ≥ 32 GB (so ≥ 10 GB remain after the model), or move the Chrome profile to an APFS SSD (HLD §11).
- [ ] In DevTools on any https page: `await LanguageModel.availability()`. If it reports `downloadable`, trigger `await LanguageModel.create()` and wait.
- [ ] Check `chrome://on-device-internals` shows the model ready, and note its size and version in `docs/SUBMISSION.md` (draft).
**Done when:** a prompt returns text on device with Wi-Fi off. If not, stop and escalate: eval and video need a capable machine.

#### S2 · Tooling (human)
**Depends:** – · **Est:** 0.5 h
- [ ] `corepack enable && corepack prepare pnpm@latest --activate` (or `npm i -g pnpm`).
- [ ] `npm i -g firebase-tools` → `firebase login`.
- [ ] `java -version` ≥ 11 (for emulators). Install `gh` and run `gh auth login` for the release.
- [ ] Optional: `claude plugin marketplace add firebase/agent-skills && claude plugin install firebase@firebase`.
**Done when:** `pnpm -v`, `firebase --version`, `java -version` and `gh --version` all print versions.

#### S3 · Firebase project (human)
**Depends:** S2 · **Est:** 1 h · **Read:** LLD §11.6, §14.5
- [ ] Create the project (Blaze not required for the AI Logic free tier [VERIFY]; Functions need Blaze [VERIFY], so enable it with a budget alert of $5).
- [ ] AI Logic: enable the **Gemini Developer API** backend. Set the per-user rate limit [VERIFY console].
- [ ] App Check: register the web app with reCAPTCHA Enterprise, create a debug token for local use, and enforce for AI Logic.
- [ ] Auth: enable Anonymous and Google. Add the OAuth client for the Chrome extension (Chrome App type, extension id from S7's key) [VERIFY].
- [ ] Enable Firestore (production mode), Storage, Hosting, Functions and Remote Config.
- [ ] Secret Manager: `GEMINI_API_KEY` (for server-side moderation/retest) and `DEMO_KEY`.
- [ ] Put the web config in `.env.local` and the project id in `.firebaserc`.
**Done when:** `firebase projects:list` shows the project and `.env.local` is filled (not committed).

#### S7 · Repo scaffold and CI
**Depends:** S2 · **Est:** 2 h · **Read:** §1–§2, CLAUDE.md
**Files:** root config files, `packages/*/package.json|tsconfig.json|src/index.ts`, `apps/*` skeletons, `.github/workflows/ci.yml`, `LICENSE`, `NOTICE`, `scripts/check-*.ts`
- [ ] `git init`; `.gitignore` (node_modules, dist, .env*, !.env.example, *.pem, firebase-debug.log, .firebase, coverage, playwright-report).
- [ ] pnpm workspace with every package and app from §1, each building to `dist`. TS project references and `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`).
- [ ] ESLint (typescript-eslint, react-hooks, import order; `no-restricted-imports` blocks `firebase/ai` everywhere except `packages/ai/src/firebase-client.ts`), Prettier.
- [ ] Vitest workspace and a Playwright config (projects: `e2e-ext`).
- [ ] Generate an extension key pair, put the public key in `manifest.config.ts` for a stable extension id, and store the private key outside the repo.
- [ ] `check-secrets.ts`: regexes for API keys, private keys, debug tokens, `.env` contents. `check-brands.ts`: denylist of third-party brand names (maintained in the script) across `recipes/`, `apps/demo-apps/`, `apps/*/src`, `docs/`.
- [ ] CI: install → `verify` → `test:rules` → `test:functions` → `e2e` (xvfb) → upload the Playwright report.
- [ ] Apache-2.0 `LICENSE` + `NOTICE`; README stub with headings per judging criterion.
- [ ] Create worktree helper notes in CLAUDE.md (already listed).
**Done when:** a fresh clone runs `pnpm i && pnpm verify` green, and CI is green on `main`.

#### S4 · Spike: hybrid inference in side panel and offscreen
**Depends:** S1, S3, S7 · **Est:** 2 h · **Read:** LLD §9.1, §11.2
**Files:** `spikes/hybrid/` (throwaway extension; deleted after; findings go in LLD [VERIFY] notes)
- [ ] Minimal MV3 extension: side panel page and offscreen document, each running `initializeApp` → App Check (debug) → `getAI` → `getGenerativeModel({ mode: ONLY_ON_DEVICE })` → `generateContent("Say hi")`. Same with `ONLY_IN_CLOUD`.
- [ ] Structured output on both levels with a small schema. Record the exact option names that compiled.
- [ ] Measure first-call and warm latency per context.
**Done when:** findings are written into LLD §9.1/§11.2 (replace [VERIFY] with facts), and the fallback decision (PLAN §6) is recorded in a PR comment.

#### S5 · Spike: App Check reCAPTCHA and Google sign-in in the extension
**Depends:** S3, S7 · **Est:** 1.5 h · **Read:** LLD §11.6
- [ ] reCAPTCHA Enterprise provider in the side panel and in offscreen; note CSP changes needed.
- [ ] `chrome.identity.getAuthToken` → `GoogleAuthProvider.credential` → `linkWithCredential` on an anonymous user.
- [ ] Fallback path: web store sign-in → `externally_connectable` message with a custom token (only if direct fails).
**Done when:** a working path for each is recorded in LLD §11.6, and the manifest changes are listed for B1.

#### S6 · Spike: alarms minimum, synthetic events, CDP driver
**Depends:** S7 · **Est:** 1.5 h · **Read:** LLD §7.4, §11.5
- [ ] Create an alarm with `periodInMinutes: 1` and `when: now+30s`; record the actual minimum honored.
- [ ] On a local test page with React-controlled inputs: dom driver typing (native value setter + `input` event) and `click()`. Confirm React state updates.
- [ ] `chrome.debugger.attach` → `Input.dispatchMouseEvent` and `Input.insertText`. Record the banner behavior and the detach handling.
- [ ] `chrome.tabs.captureVisibleTab` on a minimized-window tab vs a visible tab; `Page.captureScreenshot` via CDP for background tabs.
**Done when:** findings are in LLD §7.4/§11.5, and the default driver and screenshot method per mode are decided.

### Track A: Engine

#### A1 · Spec: core types and Zod schemas
**Depends:** S7 · **Est:** 2.5 h · **Read:** LLD §1, §2.1–§2.4
**Files:** `packages/spec/src/{errors,json,outschema,recipe,targets,bindings,testcase,categories,index}.ts`, `test/schemas.test.ts`
- [ ] `Result`, `OnceError`, `ErrorCode`, `Level`, `Json`.
- [ ] Zod schemas: `OutSchema` (recursive, depth/size refinements), `Trigger` (exactly-one refinement), `InputDef`, `TargetDef`, `Role`, `Locator`, `Fingerprint`, `Rule`, `BindingDef`, `Binding`, `CodeStep`, `AIStep`, `ActStep` (incl. `act.sequence`), `Recipe`, `TestCase`, `TestReport`, `CaseResult`.
- [ ] Export TS types via `z.infer`.
- [ ] Fixtures: `test/fixtures/price-stock-alert.json` and `shop-reorder.json` from LLD §2.5–§2.6.
**Done when:** both LLD examples parse, and ≥ 20 invalid shapes (wrong trigger, depth 5 schema, 41 steps, bad ids) are rejected with paths.

#### A2 · Spec: catalog, permissions, risk
**Depends:** A1 · **Est:** 1.5 h · **Read:** LLD §3.1–§3.3
**Files:** `packages/spec/src/{catalog,permissions,risk}.ts`, tests
- [ ] `CATALOG`: every code/AI/act kind → params schema, output shape, permission(s), SE flag, BG flag, default risk, compilable flag.
- [ ] `PERMISSIONS`: Chrome mapping and plain-words text (EN).
- [ ] `staticRisk(step, recipe)` and `COMMIT_WORDS`; `isSideEffect(step)`.
**Done when:** a table test covers every kind; risk is forced to commit when `target.commit`; the plain-words text exists for every permission.

#### A3 · Spec: templates
**Depends:** A1 · **Est:** 1.5 h · **Read:** LLD §2.3
**Files:** `packages/spec/src/template.ts`, tests
- [ ] Parser for `{{path | filter:arg}}`; `refsOf(template)`; filter validation; truthiness helper.
- [ ] `resolve(template, scope)` (pure; strings vs params semantics; missing → '' / null + warning list).
**Done when:** ≥ 30 cases incl. nested paths, `item`/`index`, unknown filter rejected, and missing refs reported.

#### A4 · Spec: validator and hostile corpus
**Depends:** A2, A3 · **Est:** 3 h · **Read:** LLD §3.4, TESTING §6
**Files:** `packages/spec/src/{validate,safe-regex}.ts`, tests, `tests/security/hostile/*.json`, `tests/security/hostile.test.ts`
- [ ] Implement rules 1–14 with `Issue { rule, path, message }`.
- [ ] `safeRegex(pattern)`: ≤ 200 chars, no backrefs, no nested quantifiers, compiles.
- [ ] At least 2 pass and 2 fail cases per rule.
- [ ] Hostile corpus: ≥ 25 files (TESTING §6), each with an `expectRule` field.
**Done when:** every hostile file is rejected by its expected rule, and the 13 shipped recipe drafts (F2/F3, when present) validate.

#### A5 · Spec: canonical and structure hash
**Depends:** A1 · **Est:** 1 h · **Read:** LLD §3.5
**Files:** `packages/spec/src/canonical.ts`, tests
- [ ] `canonicalJson`, `contentHash` (WebCrypto in browser, `node:crypto` in Node, same output), `structureHash` with normalization.
**Done when:** key order and whitespace don't change the hash; version and author are excluded; a reworded instruction with the same words in a different case keeps the same structure hash.

#### A6 · AI: client interface, fake client, converters, prompts
**Depends:** A1 · **Est:** 2.5 h · **Read:** LLD §9
**Files:** `packages/ai/src/{client,fake-client,schema-convert,prompt,pick-prompt,tokens,lang,policy,quota,consent,index}.ts`, tests
- [ ] `AIClient`, `BuiltPrompt`, `FakeAIClient` (script, match, fail modes, latency, `calls[]`, `setAvailable`).
- [ ] `toJsonSchema`, `toFirebaseSchema` (Firebase's `Schema` builder imported **type-only** via an adapter param, so this file stays SDK-free).
- [ ] `buildPrompt` (all kinds, retry note), `buildPickPrompt` (configure/relocate), `estTokens`, `langOk`.
- [ ] `Policy` defaults from Remote Config keys; `QuotaStore` interface + in-memory implementation; `ConsentRequest` types.
**Done when:** prompt snapshots are stable, converters are tested for every node type, and the fake client's behaviors are tested.

#### A7 · AI: verifier
**Depends:** A6 · **Est:** 2 h · **Read:** LLD §6
**Files:** `packages/ai/src/{verifier,normalize}.ts`, tests
- [ ] Schema check, then the declared checks; field paths with `*`.
- [ ] Number, date and string normalizers.
**Done when:** each check has pass and fail cases; numbers such as `1,234.50`, `1.234,50` and `1 234,50` all ground to 1234.5; dates in all five forms ground.

#### A8 · AI: router
**Depends:** A7, A6 · **Est:** 2.5 h · **Read:** LLD §5
**Files:** `packages/ai/src/router.ts`, `test/router.test.ts`
- [ ] Implement §5.1 including the L0 compile path (rules injected via deps), stale marking, consent per purpose, quota allow/spend, queue.
- [ ] Table test over all 20 cases in §5.3, asserting the level, attempt, error code, call counts, and ledger reason text.
**Done when:** all 20 cases pass, with no real SDK imported.

#### A9 · AI: FirebaseAIClient
**Depends:** A6, S4 · **Est:** 2 h · **Read:** LLD §9.1, S4 findings
**Files:** `packages/ai/src/firebase-client.ts`, `test/firebase-client.test.ts` (mocks `firebase/ai`)
- [ ] Device and cloud models with explicit modes; structured output per level; timeouts via AbortSignal; `available()`.
- [ ] Image input (JPEG/PNG inline) for `ai.extract` with image.
- [ ] Errors map to `ErrorCode`s.
**Done when:** unit tests with a mocked module pass, and a manual check on this Mac runs one device and one cloud call from the S4 spike harness using this client.

#### A10 · Runtime: resolver, registry, data code steps
**Depends:** A3, A2 · **Est:** 3 h · **Read:** LLD §3.1, §4.1
**Files:** `packages/runtime/src/{context,registry,resolve,html-text}.ts`, `steps/*.ts`, `testing/fake-host.ts`, tests
- [ ] `RunContext`, `HostAdapter` types; `FakeHost` (in-memory store, captured notifications/inbox/downloads, scripted confirm).
- [ ] All data code steps in the catalog, including `code.diff` (line diff with `added`/`removed`, first-run behavior), `code.make_ics` (RFC 5545 VEVENT), `code.download_csv` (RFC 4180), and `html-text` (HTML → readable text, ≤ 500 KB).
**Done when:** each step has input → output tests, and `.ics` output passes a parser round-trip test.

#### A11 · Runtime: runner
**Depends:** A10, A8 · **Est:** 3 h · **Read:** LLD §4.2–§4.3
**Files:** `packages/runtime/src/{runner,ledger}.ts`, tests
- [ ] The runner loop with `if`, `forEach`, SE confirm, dry run, background SE block, timeouts, abort, kill switch, ledger entries, and a receipt callback.
- [ ] `LedgerSink` interface and an in-memory sink for tests.
**Done when:** tests cover a skipped step, a declined confirm, dry-run SE ("would do"), a background SE → PERMISSION_DENIED, step and run timeouts, `forEach` collecting outputs, and full ledger fields.

#### A12 · Runtime: rule engine and HTML outline
**Depends:** A11 · **Est:** 2 h · **Read:** LLD §4.5–§4.6
**Files:** `packages/runtime/src/{rules,outline-html}.ts`, tests with HTML fixtures
- [ ] `applyRules` with css/textPattern sources and all parsers.
- [ ] `outlineFromHtml(html, 'fields')` for fetch-based configure (same candidate format as the content script).
**Done when:** product page v1/v2 fixtures extract price and stock with v1 rules, v1 rules fail on v2 with a clear reason, and the outline stays under 4,000 estimated tokens for the fixtures.

#### A13 · Runtime: scheduler logic
**Depends:** A11 · **Est:** 1 h · **Read:** LLD §4.4
**Files:** `packages/runtime/src/scheduler.ts`, tests (fake clock)
- [ ] `nextFireAt` for every/daily/weekly/monthly with a time zone; `dueNow` with catch-up once; concurrency rules as a pure function `canStart(running, kind)`.
**Done when:** a DST boundary, month-end and missed-week cases pass.

#### A16 · Runtime: run state, fake tab driver
**Depends:** A11 · **Est:** 2 h · **Read:** LLD §4.1–§4.2
**Files:** `packages/runtime/src/{run-state}.ts`, `testing/{fake-tab-driver,dom-snapshots}.ts`, tests
- [ ] `RunStateStore` interface + memory implementation; `resumeRun`.
- [ ] `FakeTabDriver` over happy-dom: loads HTML snapshots of demo apps (v1/v2 pages exported by F1, or hand-written until then); implements `outline`, `query`, `fingerprintOf`, `act` (click/type/select with DOM events), `waitFor`, `readText`, `url`, navigation between snapshot pages via link hrefs.
**Done when:** a scripted click → navigation → type sequence works on the snapshots, and pause → resume restores outputs and the step index.

#### A14 · Runtime act: locator engine
**Depends:** A16, A6, B4 (shared fingerprint/make-locator helpers) · **Est:** 2.5 h · **Read:** LLD §7.1
**Files:** `packages/runtime/src/act/resolve-target.ts`, tests
- [ ] `resolveTarget` ladder L0 → L1 → L2 via injected device/cloud clients and the pick prompt; stale marking; `pending` locators.
**Done when:** on v1 every target resolves at L0; on v2, with the fake device scripted to pick correctly, targets resolve at L1 and `pending` holds new locators; a wrong-role pick is rejected; and `none` falls through to L2.

#### A15 · Runtime act: executor
**Depends:** A14 · **Est:** 3 h · **Read:** LLD §3.3, §4.2, §7.4–§7.5
**Files:** `packages/runtime/src/act/{risk-runtime,exec,sequence}.ts`, registry wiring, tests
- [ ] Every act kind; site lock; sign-in detection; run-time commit detection; commit handling per mode (confirm, dry run, pause + inbox); implicit waits; `act.sequence` with `forEach`.
- [ ] Password/card field typing block at run time.
**Done when:** all 14 cases in LLD §7.5 pass against `FakeTabDriver` (case 2 and 3 use scripted fake AI).

### Track B: Extension shell

#### B1 · Extension scaffold, manifest, messages
**Depends:** S7, S5 (manifest notes) · **Est:** 2 h · **Read:** LLD §11.1–§11.3
**Files:** `apps/extension/{manifest.config.ts,vite.config.ts,sidepanel.html,offscreen.html}`, `src/shared/{messages,env}.ts`, entry stubs for sw/offscreen/content/sidepanel
- [ ] Vite + crxjs (or the fallback) building the side panel, service worker, offscreen and content entries; dev watch mode.
- [ ] Zod schemas for every `Msg` and `ContentCall`; typed `send`/`on` helpers with timeouts; a `reqId` correlation helper.
- [ ] Build flags: `VITE_FAKE_AI`, `VITE_ALLOW_LOCALHOST` (test builds only; asserted off in release builds).
**Done when:** `pnpm build:ext` produces a loadable extension, the side panel opens from the action, and message round-trip unit tests pass.

#### B2 · Storage layer
**Depends:** B1 · **Est:** 1.5 h · **Read:** LLD §11.4
**Files:** `src/shared/{keys,storage,idb,consent-store,quota-store,inbox}.ts`, tests (chrome.storage mock)
- [ ] Typed get/set per key, ring buffers (ledger 1,000, inbox 200), IndexedDB screenshot store with LRU 200, a schema version + migration hook.
- [ ] `ConsentStore` and `QuotaStore` implementations of the A6 interfaces.
**Done when:** unit tests cover ring-buffer eviction, quota day/week reset and consent defaults.

#### B3 · Service worker core
**Depends:** B1 · **Est:** 2 h · **Read:** LLD §11.2, HLD §5.5
**Files:** `src/sw/{index,router,offscreen,notifications,tabs}.ts`
- [ ] Message router; `ensureOffscreen()`; notifications with click → open URL or side panel; tab open/close/url; a dedicated minimized run window; cleanup on run end.
**Done when:** E2E-01 (T1) shows SW ↔ offscreen ↔ side panel messages, and a notification click opens the right URL.

#### B4 · Content scripts
**Depends:** B1, A1 · **Est:** 3.5 h · **Read:** LLD §4.6, §7.2–§7.3, §11.3, §11.8
**Files:** `src/content/{index,handles,outline,query,fingerprint,act,wait,highlight,recorder}.ts`, and the shared DOM helpers `packages/runtime/src/act/{fingerprint,make-locator}.ts` + their tests (Track A reviews these two)
- [ ] Shared helpers first: `fingerprintOf(el)`, `accessibleName(el)`, `score(a, b)` with weights and renormalization, `roleCompatible`, `fromDescription`, `makeLocator` priority order with uniqueness checks (LLD §7.2–§7.3). They're pure DOM functions, used by the content script and by `FakeTabDriver`.
- [ ] Injected on demand; handle map with WeakRef; outline (interactive, fields); query by locator; `fingerprintOf`; dom actions (native setter + events; click; select; check; press); `waitFor` (visible/hidden/url/text, DOM stable 300 ms); `readText`; the highlight overlay with a label (shadow DOM, no page CSS bleed).
- [ ] Recorder (start/stop, masking rules, banner).
**Done when:** unit tests run in happy-dom for outline/query/fingerprint/act, and E2E-05 (recorder masks the password) passes.

#### B5 · DOM tab driver and run window
**Depends:** B3, B4 · **Est:** 2 h · **Read:** LLD §4.1 `TabDriver`
**Files:** `src/drivers/{dom-driver,run-window}.ts`
- [ ] Implements `TabDriver` over SW tab APIs + content-script calls; re-injects after navigation; screenshots via `captureVisibleTab` when visible, else CDP if allowed, else null.
**Done when:** E2E-06 (act dry run on Demo Shop v1) passes with all targets at L0.

#### B6 · CDP driver
**Depends:** B5 · **Est:** 1.5 h · **Read:** LLD §7.4, S6 findings
**Files:** `src/sw/cdp.ts`, `src/drivers/cdp-driver.ts`
- [ ] Attach/detach per run; mouse click at the element center (scroll into view first); `insertText`; key events; `Page.captureScreenshot`; detach on run end or error.
**Done when:** E2E-07 runs the same shop flow with `driver: 'cdp'` and passes.

#### B7 · Extension host adapter and run deps
**Depends:** B2, B5, A11 · **Est:** 2 h · **Read:** LLD §4.1
**Files:** `src/drivers/ext-host.ts`, `src/run/{deps,start-run}.ts`, `src/offscreen/{main,run-queue}.ts`
- [ ] Every `HostAdapter` method; `buildRunContext(mode)` wiring router, locator, configurer, ledger sink (storage + `LEDGER_APPENDED` broadcast), run-state store, receipts.
- [ ] Offscreen run queue (concurrency per A13); side panel foreground/debug runs use the same `start-run`.
**Done when:** E2E-02 (manual data recipe end to end with fake AI) passes.

#### B8 · Scheduler wiring
**Depends:** B7, A13 · **Est:** 1.5 h · **Read:** LLD §11.5
**Files:** `src/sw/alarms.ts`
- [ ] Alarms per installed recipe; on alarm → offscreen RUN background; lastRunAt/nextAt; startup catch-up; unattended act runs in the run window; pending L1 items when the device is unavailable in offscreen.
**Done when:** E2E-03 (scheduled watch: unchanged → 0 AI calls; changed → notification) and E2E-10 (unattended act pauses at commit) pass.

#### B9 · Confirm, consent, approval and inbox processing
**Depends:** B7 · **Est:** 2 h · **Read:** LLD §5.1 consent, §4.2 commit handling, PLAN §10
**Files:** `src/shared/inbox.ts` (logic), side-panel hooks `state/dialogs.ts` (UI uses `@once/ui` ConfirmDialog/ConsentDialog)
- [ ] Request/response flows with `reqId`, a timeout (60 s → declined), and a screenshot in confirm.
- [ ] Consent dialog content: purpose, reason, exact preview, remaining quota, "Allow once / Always for this automation / Don't send".
- [ ] Inbox actions: approve/reject → `RESUME`; heal → run heal; sign-in → open site then retry; queued step → retry when online.
**Done when:** E2E-04 (consent preview text equals what the fake cloud client received) and E2E-11 (approve resumes the paused run) pass.

#### B10 · Firebase init, auth, Remote Config in extension
**Depends:** S5, B1, C13 · **Est:** 1.5 h · **Read:** LLD §11.6
**Files:** `src/shared/{firebase,auth,rc}.ts`
- [ ] Init order per LLD; anonymous at first run; Google link; Remote Config with defaults from `remoteconfig.template.json` (shared JSON import); exposes `policy()`.
**Done when:** a manual check shows sign-in links the anonymous uid, and with `VITE_FAKE_AI` the E2E build uses the auth emulator.

### Track C: Store backend

#### C1 · Firebase config files and emulators
**Depends:** S7, S3 · **Est:** 1 h · **Read:** LLD §13, §14.1, §14.5
**Files:** `firebase.json`, `firestore.indexes.json`, `storage.rules`, `remoteconfig.template.json`
- [ ] Hosting: `apps/web/dist` at `/`, `apps/demo-apps/dist` under `/demo/**`, a rewrite `/demo-pages/**` → `demoPage`, SPA rewrites.
- [ ] Emulators: auth, firestore, functions, storage, hosting; ports fixed.
- [ ] Indexes for the queries in §14.4. Remote Config template with every key and default in LLD §14.5.
**Done when:** `pnpm emulators` starts every emulator.

#### C2 · Firestore and Storage rules + tests
**Depends:** C1 · **Est:** 2 h · **Read:** LLD §14.2, TESTING §7
**Files:** `firestore.rules`, `storage.rules`, `tests/rules/*.test.ts`
- [ ] Rules exactly as specified; helper functions.
- [ ] Tests for every case in TESTING §7.
**Done when:** `pnpm test:rules` passes.

#### C3 · Functions scaffold and shared libs; store types
**Depends:** C1, A1 · **Est:** 1.5 h · **Read:** LLD §14.3
**Files:** `apps/functions/src/{index.ts,lib/*}`, `packages/store-client/src/types.ts`
- [ ] v2 callable wrapper: App Check enforcement, auth required, Google-linked check helper, Zod input parsing, rate limiter (Firestore counter docs `ratelimits/{uid}_{fn}_{window}`), typed errors.
- [ ] `lib/gemini.ts`: server-side Gemini client from the secret [VERIFY SDK]; `lib/admin.ts` (Admin SDK init).
- [ ] Shared request/response types in store-client (imported by functions).
**Done when:** a sample callable is tested in the emulator for no App Check, no auth and rate limit exceeded.

#### C4 · publishRecipe
**Depends:** C3, A4, A5 · **Est:** 3 h · **Read:** LLD §14.3, PLAN §8.3
**Files:** `apps/functions/src/publish.ts`, tests
- [ ] Every check in order; transaction; server timestamps; parent lineage; owner checks; version uniqueness; seller eligibility for price > 0; hash check against the test report.
**Done when:** emulator tests cover success, invalid recipe, hostile, unused permission, test report hash mismatch, low pass rate, act without dry-run report, duplicate structure without parent, remix with parent ok, id owned by another, existing version, and paid without eligibility.

#### C5 · Moderation
**Depends:** C4 · **Est:** 1.5 h · **Read:** LLD §10 `moderate`
**Files:** `apps/functions/src/moderation.ts`, tests (mock Gemini)
- [ ] Prompt with a policy list (harmful, deceptive, impersonation, adult, spam, brand use); structured verdict; fail-closed on error with a retry.
**Done when:** mocked tests show allow/deny and a timeout leads to a retry-able error; publish calls moderation.

#### C6 · Installs and run receipts
**Depends:** C3 · **Est:** 1.5 h
**Files:** `apps/functions/src/{install,receipts}.ts`, tests
- [ ] `recordInstall` (entitlement check for paid); `reportRun` (daily doc increments, runMarks upsert, counts only, input schema rejects content fields).
**Done when:** emulator tests pass, including a payload with extra text fields being rejected.

#### C7 · Reviews
**Depends:** C3, C6 · **Est:** 1.5 h
**Files:** `apps/functions/src/reviews.ts`, tests
- [ ] `submitReview` with verified-run gate, upsert, aggregate transaction; `replyReview` owner-only.
**Done when:** tests cover no runMark → denied, anonymous → denied, second review updates (no double count), and a non-owner reply → denied.

#### C8 · Test-mode orders and entitlements
**Depends:** C3 · **Est:** 1 h
**Files:** `apps/functions/src/orders.ts`, tests
- [ ] `createTestOrder` idempotent; writes order and entitlement; `mode: 'test'` enforced.
**Done when:** tests pass, and the rules test shows the paid version becomes readable after purchase.

#### C9 · Reports, admin actions, icon upload
**Depends:** C3 · **Est:** 1.5 h
**Files:** `apps/functions/src/{reports,admin-actions,icons}.ts`, tests
- [ ] As in LLD §14.3; icon PNG ≤ 256 KB, content-type check.
**Done when:** tests pass for admin vs non-admin, and an unpublished listing disappears from public reads.

#### C10 · Search index and ranking
**Depends:** C3 · **Est:** 2 h · **Read:** LLD §14.4
**Files:** `apps/functions/src/{search-index,rank}.ts`, tests
- [ ] `onListingWrite` token builder (shared tokenizer exported from store-client for queries); hourly `rankListings` with the formula; trusted and sellerEligible flags.
**Done when:** unit tests cover the formula with hand-computed values and the tokenizer.

#### C11 · Weekly re-test
**Depends:** C10, A7, A11 · **Est:** 1.5 h
**Files:** `apps/functions/src/retest.ts`, tests
- [ ] For data listings: load test cases stored in the version doc's `testReport.cases` sources (text only), run AI steps with the server Gemini client and the shared verifier, and update `badge.stale`.
**Done when:** the mocked test flips `stale` when the pass rate drops.

#### C12 · Demo page and control
**Depends:** C3 · **Est:** 1.5 h · **Read:** LLD §13
**Files:** `apps/functions/src/demo.ts`, tests
- [ ] `demoPage` server-renders results/product/bill/article for v1/v2 from `demo/state`; `demoControl` guarded.
**Done when:** HTML snapshot tests per page and layout pass, and the control requires the key.

#### C13 · Store client package
**Depends:** C3 · **Est:** 2.5 h · **Read:** LLD §14, §15
**Files:** `packages/store-client/src/*`, tests (emulator)
- [ ] Firebase init helper (shared by extension and web), auth helpers, Remote Config, listings (home shelves, by category, new, trending), search (tokenize + query + client re-rank), versions (with entitlement errors), install, receipts, reviews, orders, reports, publish, admin.
**Done when:** emulator tests for every function pass, and the paid version read fails without entitlement with a typed error.

#### C14 · Seed and deploy scripts
**Depends:** C13, F2 · **Est:** 1.5 h
**Files:** `scripts/{seed-store,deploy.sh}`
- [ ] Seed publishes the 13 recipes through the real `publishRecipe` (no direct writes) from demo creator accounts, with their real test reports from `eval/results`. Labels profiles "Demo creator". Never fabricates reviews; reviews are created only by `reportRun` + `submitReview` after real runs (F6).
- [ ] Deploy script: build → deploy hosting, functions, rules, indexes, storage, remote config.
**Done when:** `pnpm seed` against the emulator produces 13 listings with badges.

### Track D: Studio, builder, configure

#### D1 · Builder: plan, draft, repair
**Depends:** A4, A6 · **Est:** 3 h · **Read:** LLD §10
**Files:** `packages/builder/src/{plan,draft,repair,catalog-table,prompts/plan.ts,prompts/draft.ts,index}.ts`, tests (FakeAIClient)
- [ ] Prompt builders with the catalog table and hard rules; structured output schemas for `Plan` and `Recipe`; up to 2 repair passes; quota spend per call (purpose `build`).
**Done when:** fake-scripted tests cover plan → draft valid, draft invalid → repaired, and still invalid → issues returned; prompt snapshot tests pass.

#### D2 · Builder: from recording
**Depends:** D1, B4 (event types) · **Est:** 2 h
**Files:** `packages/builder/src/{from-recording,prompts/recording.ts}.ts`, tests
- [ ] Pre-processing in code: merge typing events, detect repeated sequences → `forEach` candidate, mark commit by words/submit, drop masked values, collect fingerprints → creator binding.
- [ ] Prompt → recipe; post-validate.
**Done when:** the recorded shop flow (fixture) becomes a recipe with targets, a `list` input, a `forEach`, and a commit target, and validates.

#### D3 · Builder: test cases, fix, moderation preview
**Depends:** D1 · **Est:** 2 h
**Files:** `packages/builder/src/{test-cases,fix,patch,moderate,prompts/tests.ts,prompts/fix.ts,prompts/moderate.ts}.ts`, tests
- [ ] Test case generation per kind; `fix` → JSON Patch (add/replace/remove only, paths limited to steps/targets/examples/instructions); `applyPatch` + re-validate; client-side moderation preview (same prompt as C5).
**Done when:** tests cover a patch outside allowed paths → rejected, and an applied patch → valid recipe.

#### D4 · Configure engine
**Depends:** A8, A12, A15 · **Est:** 3 h · **Read:** LLD §8.1, §9.3
**Files:** `packages/configure/src/{configure,build-binding,live-test,prompts}.ts`, tests
- [ ] The §8.1 algorithm for fields (fetch + `outlineFromHtml`) and targets (tab outline), L1 then L2 with consent and quota, live tests, issues.
- [ ] Records measured L1/L2 calls for setup cost.
**Done when:** with the fake AI, v1 configure succeeds at L1; a wrong Nano pick fails the live test → L2 succeeds; device unavailable → L2; consent declined → issue "use on-device AI each run".

#### D5 · Heal
**Depends:** D4 · **Est:** 1.5 h · **Read:** LLD §8.2
**Files:** `packages/configure/src/heal.ts`, tests
- [ ] Pending-first rebuild without a model, partial reconfigure, rollback, consent purpose `heal`, background policy.
**Done when:** v1 → v2 with pending from L1 heals with 0 model calls; without pending it heals via L1; rollback restores the previous binding.

#### D6 · Studio shell and drafts
**Depends:** E1, B2 · **Est:** 1.5 h · **Read:** LLD §11.7
**Files:** `sidepanel/pages/studio/Drafts.tsx`, studio routes, `state/drafts.ts`
- [ ] Drafts list; new from describe / record / remix (loads a listing version into a draft with `parent`); autosave.
**Done when:** E2E-12 (create draft, reload, still there; remix sets parent) passes.

#### D7 · Studio Build tab and recorder UI
**Depends:** D6, D1, D2, B4 · **Est:** 2 h
**Files:** `pages/studio/Build.tsx`
- [ ] Describe box + "use this page as an example"; Record button (opens/uses current tab, banner, stop) → event list preview → Build; progress and issues; quota meter.
**Done when:** E2E-13 (record on Demo Portal → recipe in editor) passes with the fake AI.

#### D8 · Studio visual editor
**Depends:** D6, A4 · **Est:** 3 h
**Files:** `pages/studio/Editor.tsx`, `@once/ui` `StepDiagram` use
- [ ] Step list (add/remove/reorder/duplicate), per-kind forms generated from catalog params schemas, target editor (description, role, commit, binding), inputs/trigger/setup editors, inline validator issues by path, and level/risk badges per step.
**Done when:** E2E-14 (edit a step, see a validation issue, fix it) passes, and every catalog kind renders a form (unit test).

#### D9 · Studio JSON view
**Depends:** D6 · **Est:** 1 h
**Files:** `pages/studio/Json.tsx`, `@once/ui` `JsonEditor`
- [ ] Two-way sync with the editor; live validation markers; format; copy.
**Done when:** an invalid JSON edit shows issues and doesn't overwrite the last valid recipe.

#### D10 · Studio test bench
**Depends:** D8, D3, D4, A15 · **Est:** 3 h · **Read:** LLD §12
**Files:** `pages/studio/Tests.tsx`, `state/test-runner.ts`
- [ ] Case list (generate, add, edit, delete); Run all / Run one; dry run enforced for act; layout v1/v2 and "device unavailable" toggles for robustness; configure test; report table (pass, levels per step, failed checks, ms, screenshot link); a `TestReport` with `contentHash` saved to the draft.
**Done when:** E2E-15 (run 10 cases incl. a v2 layout case, report shows L0/L1 levels) passes.

#### D11 · Studio debugger
**Depends:** D10, B5, B9 · **Est:** 2.5 h · **Read:** LLD §11.9
**Files:** `pages/studio/Debug.tsx`, `state/debug.ts`
- [ ] Breakpoints, Step/Continue/Pause/Stop, highlight, per-step panel, failure pause with re-locate (Nano/cloud), edit target, retry, skip; dry-run toggle with warning; driver switch.
**Done when:** E2E-16 (step through the shop flow; break on addToCart; re-locate on v2) passes.

#### D12 · Studio Fix this
**Depends:** D10, D3 · **Est:** 1.5 h
**Files:** `@once/ui` `DiffView`, `pages/studio/Tests.tsx` action
- [ ] On a failing case: call `fix`, show the diff with the explanation, Accept/Reject, re-run that case.
**Done when:** the fake-scripted fix makes the failing case pass in E2E-15b.

#### D13 · Studio Publish flow
**Depends:** D10, C13, C4 · **Est:** 2 h
**Files:** `pages/studio/Publish.tsx`
- [ ] Listing details form (title, description, category, tags, price; price disabled unless seller-eligible with a reason shown), icon upload, changelog, gate pre-checks client-side, publish call, gate errors mapped to fixes, success → listing page.
**Done when:** E2E-17 (publish in the emulator; listing visible in store search) passes.

#### D14 · Creator dashboard
**Depends:** D13, C6, C10 · **Est:** 1.5 h
**Files:** `pages/dashboard/Dashboard.tsx`
- [ ] Per listing: installs, active users, runs, success, L0/L1/L2 share chart, failure rate per step (from receipts), heal events, reviews with reply, build quota used, test-mode revenue.
**Done when:** it renders seeded data in the emulator, and E2E-18 checks the numbers match the seeded daily docs.

### Track E: Store UI

#### E1 · UI kit
**Depends:** S7 · **Est:** 3 h · **Read:** HLD §9 accessibility
**Files:** `packages/ui/src/**`
- [ ] Design tokens (light and dark, AA contrast); components listed in §1; `LevelBadge` (text + icon: "No model", "On device", "Cloud"), `RiskBadge` (Read/Acts/Asks first); `StepDiagram` (SVG, levels and risk per step); `ConsentDialog`/`ConfirmDialog` (focus trap, Esc, labelled); `QuotaMeter`.
- [ ] A component gallery page (`/ui` in web dev) for review.
**Done when:** axe checks on the gallery have 0 serious issues, and keyboard-only operation works for Dialog, Tabs and JsonEditor.

#### E2 · Store home
**Depends:** E1, C13 · **Est:** 2 h
**Files:** `pages/store/Home.tsx` (extension), shared view in `@once/ui` used by web
- [ ] Shelves: featured, categories (Watch/Transform/Act + topical), new, trending, "no model most days"; skeletons; empty state.
**Done when:** E2E-19 (home shows seeded shelves) passes.

#### E3 · Search
**Depends:** E2 · **Est:** 1.5 h
**Files:** `pages/store/Search.tsx`
- [ ] Query box, filters (kind, trigger, price, permissions, no-model share), results grid, URL-synced state.
**Done when:** E2E-19b (search "price" finds the price alert; filter "free" works) passes.

#### E4 · Listing page
**Depends:** E2 · **Est:** 2.5 h
**Files:** `pages/store/Listing.tsx`
- [ ] Every section in PLAN §8.1 incl. StepDiagram, sites, permissions in plain words, setup cost, badge with date and model (stale badge marked), versions/changelog, provenance (hash short + first published), lineage, reviews list, Install/Buy/Remix/Report buttons.
**Done when:** E2E-20 (all sections render for `shop-reorder`; Remix opens Studio with parent) passes.

#### E5 · Checkout (test mode)
**Depends:** E4, C8 · **Est:** 1 h
**Files:** `pages/store/Checkout.tsx`
- [ ] Summary, a clear "Test mode, no charge" label, sign-in requirement, confirm → `createTestOrder` → back to listing with "Owned".
**Done when:** E2E-21 (buy → install allowed; before buying, the paid version read is denied) passes.

#### E6 · Install and update flow
**Depends:** E4, B7, D4 · **Est:** 3 h · **Read:** HLD §5.3
**Files:** `pages/install/Install.tsx`, `state/install.ts`
- [ ] Steps: permissions (plain words, `chrome.permissions.request` for hosts and optional APIs) → inputs form (from InputDefs) → configure (progress per binding, level, consent when L2, issues with "skip, use on-device AI each run") → dry run (highlights; summary) → enable (schedule, unattended toggle for act with warning) → done.
- [ ] Updates: compare versions, permission diff screen, re-approve when needed, re-test bindings.
**Done when:** E2E-08 (install `price-stock-alert`, configure at L1 with fake AI) and E2E-09 (install `shop-reorder` → configure → dry run) pass, plus an update with an added permission shows the diff.

#### E7 · Library
**Depends:** E6 · **Est:** 2 h
**Files:** `pages/library/{Library,LibraryDetail}.tsx`
- [ ] List with status (enabled, next run, last result level); detail: inputs edit, schedule, consent per purpose, unattended, driver, re-configure, dry run, run now, uninstall (removes alarms, bindings, snapshots, permissions).
**Done when:** E2E-22 (toggle, run now, uninstall cleans storage) passes.

#### E8 · Activity
**Depends:** E7, B2 · **Est:** 1.5 h
**Files:** `pages/activity/Activity.tsx`
- [ ] Runs grouped, per-step level/risk/located element/reason, screenshots, "left this device" filter showing the exact previews.
**Done when:** E2E-04 checks that the preview shown equals what was sent.

#### E9 · Inbox UI
**Depends:** E7, B9 · **Est:** 1 h
**Files:** `pages/activity/Inbox.tsx`
- [ ] Item types with actions; badge count on the action icon.
**Done when:** E2E-11 (approve unattended commit) passes through the UI.

#### E10 · Reviews UI
**Depends:** E4, C7 · **Est:** 1 h
- [ ] Write/edit (only when a verified run exists, else an explanation), stars, creator reply.
**Done when:** E2E-23 (review blocked before a run, allowed after one run) passes.

#### E11 · Profile, settings, admin
**Depends:** E4, C9 · **Est:** 2 h
**Files:** `pages/{profile,settings,admin}/*`
- [ ] Profile (listings, installs, trusted badge); Settings (account sign-in, quota usage, export data JSON, clear data); Admin (reports queue, unpublish/restore/ban).
**Done when:** E2E-24 (admin unpublish removes the listing from search) passes.

#### E12 · Web store app
**Depends:** E11, C13 · **Est:** 2 h · **Read:** LLD §15
**Files:** `apps/web/**`
- [ ] Routes from LLD §15 reusing `@once/ui` page views; install deep link via `externally_connectable` or "Get the extension"; Studio fallback (same packages, foreground runs only); deploy to Hosting.
**Done when:** the web store is browsable on Hosting with seeded listings; Lighthouse accessibility ≥ 90 on home and listing.

### Track F: Content, eval, story

#### F1 · Demo apps
**Depends:** S7 · **Est:** 3 h · **Read:** LLD §13
**Files:** `apps/demo-apps/**`
- [ ] Demo Shop, Demo Mail and Demo Portal with invented data, v1/v2 layouts per LLD §13, a control page (layout, reset, require sign-in), and a deterministic state in localStorage.
- [ ] Export HTML snapshots of key pages (v1/v2) to `packages/runtime/src/testing/dom-snapshots` for `FakeTabDriver`.
**Done when:** `pnpm demo:serve` runs all three apps, the layout switch works, and the brand scan passes.

#### F2 · Recipes 1–7
**Depends:** A4, A5, F1, C12 · **Est:** 3 h · **Read:** PLAN §9, add-recipe skill
**Files:** `recipes/{page-watcher,price-stock-alert,morning-digest,article-30s,bill-to-calendar,polite-reply,receipt-to-expense}/**`
- [ ] `recipe.json`, `listing.json` (title, description, category, tags, price 0 except one paid example), ≥ 10 tests each with expected values, sources (demo pages, invented text, receipt PNGs made by us), README.
**Done when:** all validate, and the fake-AI integration run passes for each (TESTING §9).

#### F3 · Recipes 8–13
**Depends:** F2, A15 · **Est:** 3 h
**Files:** `recipes/{page-to-notes,weekly-tab-tidy,form-helper,shop-reorder,mail-to-ticket,portal-statement}/**`
- [ ] Same as F2; act recipes with targets, setup, act tests incl. v2 layout cases and a commit assert (dry run).
**Done when:** all validate, and act tests pass on `FakeTabDriver` and in E2E (dry run).

#### F4 · Eval page and first real eval
**Depends:** F2, A9, B7 · **Est:** 2.5 h · **Read:** LLD §12, TESTING §12
**Files:** `pages/eval/Eval.tsx`, `eval/scripts/eval-table.ts`, `eval/results/<date>.json`
- [ ] Runs every test case per LLD §12, downloads the results JSON; the script updates the README table.
- [ ] Run on this Mac with real Nano and cloud; commit the results.
**Done when:** the results file is committed and `pnpm eval:table` updates the README.

#### F5 · Second eval and quality pass
**Depends:** F4, I1 · **Est:** 2 h
- [ ] Fix the worst-performing prompts and examples, re-run, and commit new results; mark any recipe whose badge is weak honestly.
**Done when:** the new results are committed, with a short changelog in `eval/results/README.md`.

#### F6 · Seed the store with real data
**Depends:** F5, C14 · **Est:** 1.5 h
- [ ] `pnpm seed --prod` with the real test reports. Run each starter recipe for real from 2–3 of our own accounts so receipts and runMarks are real; write honest reviews from those accounts, labeled as team members in the profile.
**Done when:** production shows 13 listings with real badges, and no fabricated numbers anywhere.

#### F7 · README and Firebase AI Logic doc
**Depends:** F5 · **Est:** 2 h
**Files:** `README.md`, `docs/FIREBASE_AI_LOGIC.md`, `docs/images/*`
- [ ] README: pitch, 60-second overview, one section per judging criterion with evidence and file links, the eval table, architecture and ladder diagrams, how to run, testing instructions, limits, license, AI-assistance disclosure.
- [ ] FIREBASE_AI_LOGIC.md: every import and call site (build, configure, heal, re-locate, L1, L2) with paths and line references, the modes used, App Check, Remote Config keys.
**Done when:** a reviewer can find each call site from the doc in under a minute.

#### F8 · Devpost text and screenshots
**Depends:** F7 · **Est:** 1 h
**Files:** `docs/SUBMISSION.md`, `docs/images/screens/*`
- [ ] Description (Firebase AI Logic usage, features, value), testing instructions (web store URL, demo apps URL, extension zip, Chrome flag steps, cloud-assisted path), and 6–8 screenshots without third-party brands.
**Done when:** the text fits Devpost fields and the brand scan passes on docs.

#### F9 · Demo video
**Depends:** I2 (feature complete) · **Est:** 3 h (humans) · **Read:** PLAN §12
**Files:** `docs/DEMO_SCRIPT.md`
- [ ] Script with timings and on-screen captions; record on this Mac with real Nano; voice-over in English; subtitles; < 3:00; upload public to YouTube; link in SUBMISSION.md.
**Done when:** the video is public, < 3:00, and checked against the script (each claim shown on screen, numbers from committed eval).

#### F10 · Disclosures
**Depends:** F7 · **Est:** 0.5 h
- [ ] A SUBMISSION.md section: AI coding assistants used (Claude Code), pre-existing code (none, or list), what was built in the period (by date, from git log).
**Done when:** it's written and matches `git log --since=2026-11-26`.

### Track T: Test harnesses

#### T1 · E2E harness
**Depends:** B1, F1 · **Est:** 2 h · **Read:** TESTING §10
**Files:** `tests/e2e/fixtures/{extension,fake-ai,demo}.ts`, `playwright.config.ts`
- [ ] Playwright persistent context loading the test build; side panel page handle; service worker handle; fake AI script injection (`chrome.storage.local` key `__fakeAiScript` read by `FakeAIClient` in test builds); Firebase emulators started; demo apps served on localhost.
**Done when:** a smoke spec opens the side panel and lists the starter pack.

#### T2 · Security suite in E2E
**Depends:** T1, A15 · **Est:** 1.5 h · **Read:** TESTING §6, §10
- [ ] E2E-25..E2E-28: background commit attempt, site-lock navigation, password typing, prompt injection on a demo page.
**Done when:** all pass in CI.

#### T3 · Accessibility checks
**Depends:** T1, E1 · **Est:** 1 h
- [ ] `@axe-core/playwright` on Home, Listing, Install, Library, Activity, Studio Editor, Tests, Debug; keyboard-only path for install.
**Done when:** 0 serious/critical issues in CI.

### Track I: Integration and release

#### I1 · First integration (Sun evening)
**Depends:** B8, B9, D4, E6, F2 · **Est:** 2 h (both humans + 1 session)
- [ ] On this Mac with real Nano: install the price alert → configure → scheduled run (no model) → layout switch → L1 → heal; install `shop-reorder` → configure → dry run → run with confirm; Studio record → build → test → publish (emulator or prod).
- [ ] File bugs as task cards `BUG-<n>` in this file (§5).
**Done when:** the checkpoint "Sun 11 PM" in PLAN §15 is met, or bug cards exist for every gap.

#### I2 · Integration pass and full E2E (Mon morning)
**Depends:** I1, all A–E · **Est:** 3 h
- [ ] Fix the BUG cards; the full E2E suite green; manual QA checklist (TESTING §13) done on this Mac and on a machine without Nano (cloud-assisted path).
**Done when:** CI is green on `main`, and the QA checklist is ticked in `docs/TESTING.md` (copy the list into the PR).

#### I3 · Release
**Depends:** I2, F7, F9 · **Est:** 1 h
- [ ] `pnpm build` with release flags (assert `VITE_FAKE_AI` and `VITE_ALLOW_LOCALHOST` are off) → `pnpm deploy` → `pnpm release` → GitHub release with the zip → repo public → license visible → README links work.
**Done when:** a fresh Chrome profile installs from the zip, signs in, browses the store and runs the polite reply.

#### I4 · Submission
**Depends:** I3, F8, F10 · **Est:** 0.5 h
- [ ] Run the `submission-check` skill and fix anything failing; submit on Devpost; screenshot the confirmation.
**Done when:** submitted before 30 Nov 11:00 AM PT.

## 5. Bug cards (added during integration)

Format: `#### BUG-<n> · <title>` · Found in: I1/I2/manual · Severity: blocker/major/minor · Owner track · Steps to reproduce · Expected · Done when (test that now passes).
