# Once: High-Level Design (HLD)

Status: v2, 28 Nov 2026 (full scope: store + Studio + watch/transform/act automations). **[SPIKE]** items must be proven on day 1 before anything depends on them (PLAN.md §6). Long-term items beyond the hackathon are in PRODUCT_PLAN.md.

Companions: [LLD.md](LLD.md) (contracts), [TASKS.md](TASKS.md) (implementation plan), [TESTING.md](TESTING.md) (tests).

---

## 1. Goals and non-goals

**Goals**
1. A creator can describe or record an automation; the big model builds it; the creator tests, debugs and iterates with the big model as often as needed; then publishes it to the store.
2. Anyone can find, buy (test mode), install, configure, dry-run and run an automation, with clear permissions and measured quality.
3. Regular runs use the lowest level that works: L0 code → L1 Nano → L2 cloud, verified by code and visible in a ledger.
4. Automations run manually, on a schedule, on page visit, or unattended (act kind), with nothing irreversible happening without approval.
5. Rules and locators break gracefully: Nano re-locates within the run, and heal repairs the binding for later runs.
6. Every quality number shown is measured.

**Non-goals (hackathon; see PRODUCT_PLAN.md)**
- Real money: payouts, tax, KYC, refunds.
- Native Android / iOS / desktop app automation.
- Multi-turn agents, model tool-calling, audio input.
- Fine-tuning. Learning happens only through worked examples, better instructions and bindings.
- Server-enforced cloud budgets (client caps + App Check + AI Logic per-user rate limit for now).

## 2. Constraints that shaped the design

| Constraint | Consequence |
|---|---|
| On-device is single-turn, ~9,216 tokens, no tools | Recipes are pipelines of single-turn steps; models never drive the browser; page outlines are compact |
| No audio/PDF/video on device | Inputs are text and JPEG/PNG only |
| Device languages en/ja/es/de/fr | Others route to L2 if allowed |
| Nano needs capable hardware | Every recipe also runs in cloud-assisted mode; badges show which |
| CI can't run Nano | Fakes for AI, host and tabs; real numbers from the eval page |
| App Check required | Initialized before any AI call in every context |
| MV3 service workers are short-lived and have no DOM | Offscreen document hosts runs; service worker orchestrates tabs, alarms, notifications |
| Synthetic DOM events are untrusted (`isTrusted=false`) | Two tab drivers: `dom` (default) and `cdp` via `chrome.debugger` [SPIKE 6] |
| Clients can't write Remote Config | Policy is read-only on clients; edited in console |
| No third-party brands | Act demos run on our own demo apps |

## 3. System context

```mermaid
flowchart LR
  Creator((Creator)) -->|describe / record / test| Studio
  User((User)) -->|browse / buy / install / run| Store
  subgraph Device["User's computer (Chrome)"]
    Store[Store + Library + Activity]
    Studio[Studio]
    Runner[Runner + Router]
    Nano[(Gemini Nano)]
    Tabs[Web apps and pages<br/>the user approved]
    Store --- Runner
    Studio --- Runner
    Runner -->|L1 ONLY_ON_DEVICE| Nano
    Runner -->|read / act| Tabs
  end
  subgraph FB["Firebase"]
    AIL[AI Logic → Gemini]
    AC[App Check]
    Auth[Auth: Google + anonymous]
    FS[(Firestore)]
    RC[Remote Config]
    CF[Cloud Functions]
    Host[Hosting: web store,<br/>demo apps]
    ST[(Storage: icons)]
  end
  Runner -->|L2 ONLY_IN_CLOUD, consent| AIL
  Studio -->|build, fix, moderate| AIL
  Device --> AC & Auth & RC
  Store -->|read listings| FS
  Device -->|publish, review, buy,<br/>install, receipts| CF --> FS
  Tabs -.demo.- Host
```

## 4. Building blocks

| Id | Module | Path | Track | Responsibility |
|---|---|---|---|---|
| M1 | Spec | `packages/spec` | A | Recipe, target, binding, rule and locator types (Zod); output-schema format; step catalog; permissions; risk classes; validator; canonical hash |
| M2 | Runtime | `packages/runtime` | A | Runner, step registry, data code steps, act steps, template resolution, rule engine, locator engine, page outline, ledger, scheduler logic, run state (pause/resume) |
| M3 | AI | `packages/ai` | A | `AIClient` (Firebase, Fake), router, verifier, prompt builder, schema converters, token and language estimates |
| M4 | Builder | `packages/builder` | D | Plan, draft, repair, record-to-recipe, test-case generation, fix-this, moderation prompts (all L2) |
| M5 | Configure | `packages/configure` | D | Configure, re-locate and heal: outline → model picks → code builds binding → live test; Nano first, cloud second |
| M6 | Store client | `packages/store-client` | C | Typed client for Firestore reads and callable functions; auth helpers; Remote Config access |
| M7 | UI kit | `packages/ui` | E | Shared React components and tokens |
| M8 | Extension | `apps/extension` | B (shell), D/E (pages) | MV3: side panel home `once.html` (the Once app: Store with From creators, My automations, Activity, Create with publish, Creator), `sidepanel.html` as **Advanced** (Studio, Library, Inbox, Settings and the classic store pages), service worker, offscreen, content scripts, tab drivers, storage |
| M9 | Web store | `apps/web` | E | The Once app page (`hybrid.html#/app`, the same app as `once.html`), hosted store pages, creator profiles, checkout page (test mode), Studio fallback runner |
| M10 | Backend | `apps/functions`, rules, RC template | C | Publish, install, receipts, reviews, orders/entitlements, reports, moderation, ranking, re-test, search index, quotas, demo page |
| M11 | Demo apps | `apps/demo-apps` | F | Demo Shop, Demo Mail, Demo Portal with two layouts each; reset and layout controls |
| M12 | Eval and tests | `eval/`, `tests/` | F / all | Eval page and results, E2E, hostile corpus, rules tests |

Dependency direction: `spec` ← `ai` ← `runtime` ← `configure` ← `builder`; `store-client` depends on `spec`; apps depend on packages. Only `packages/ai/src/firebase-client.ts` imports `firebase/ai`.

## 5. Key flows

### 5.1 Build (creator; iterative, L2 many times)

```mermaid
sequenceDiagram
  actor C as Creator
  participant S as Studio
  participant R as Recorder (content script)
  participant B as Builder (M4)
  participant G as Gemini cloud
  participant V as Validator
  participant T as Test bench
  alt Describe
    C->>S: "every morning, check my results page and tell me if it's posted"
  else Record
    C->>S: Record
    S->>R: start in tab
    C->>R: does the task once
    R-->>S: event log + element fingerprints (no passwords)
  end
  S->>B: plan / draft (description or recording)
  B->>G: plan → draft (structured output)
  B->>V: validate → repair loop (≤2)
  B-->>S: recipe in editor
  loop until happy (creator quota)
    C->>S: edit / Run tests / Debug step-by-step
    S->>T: run cases (dry run for act)
    T-->>S: per-step level, asserts, screenshots
    C->>S: Fix this
    S->>B: fix(failing case)
    B->>G: propose diff
  end
  C->>S: Publish (listing details, price)
```

### 5.2 Publish

Studio → `publishRecipe` callable with recipe, listing details and test report → function re-validates, runs the hostile scan and the minimal-permissions check, checks the test report, runs moderation (Gemini, server side), runs the near-duplicate check, computes the canonical hash, stamps a server timestamp, writes `listings/{id}` and `versions/{v}` in a transaction → returns id, version, hash.

### 5.3 Buy, install, configure, dry run

```mermaid
sequenceDiagram
  actor U as User
  participant L as Listing page
  participant F as Functions
  participant X as Extension
  participant K as Configure (M5)
  participant N as Nano
  participant G as Gemini cloud
  U->>L: Buy (test mode)
  L->>F: createTestOrder → entitlement
  U->>L: Install
  L->>X: install(recipeId, version)
  X->>F: getVersion (rules check entitlement) + recordInstall
  X->>U: permission prompt (plain words) → chrome.permissions.request
  X->>U: inputs form
  X->>K: configure(setup bindings)
  K->>K: open/fetch page → outline (candidates)
  K->>N: pick candidates (L1, if outline fits)
  K->>K: build binding → live test
  alt Nano binding fails test
    K->>U: consent (shows outline excerpt to be sent)
    K->>G: pick candidates (L2)
    K->>K: build binding → live test
  end
  K-->>X: bindings saved locally
  X->>U: dry run (highlights each step, commits skipped)
  U->>X: Enable
```

### 5.3a Platform flow in the Once app

The Once app (`apps/web/src/hybrid/`, served as `hybrid.html#/app` and as the extension's `once.html`) runs the whole
creator → buyer → creator loop. It reaches the store only through `@once/store-client` reads and callables; every write
is a Cloud Function (ADR-5). Money is test mode only: no card fields, no real payment, and no platform fee is defined,
so the Creator tab shows gross test-mode sales with a note that real payouts come later (PRODUCT_PLAN Phase 2).

```mermaid
sequenceDiagram
  actor C as Creator
  actor B as Buyer
  participant A as Once app
  participant N as Nano
  participant G as Gemini cloud
  participant F as Functions
  participant D as Firestore (read-only to clients)
  C->>A: Create: describe the task
  A->>G: build (consent: only the description is sent)
  A->>N: Try it on Nano (sample inputs) → test report (counts, levels, check names; no inputs or outputs)
  C->>A: Publish to the store (title, description, category, price: free or a fee)
  A->>F: publishRecipe (Google sign-in; price > 0 needs sellerEligible)
  F->>F: validate, hostile scan, permissions, test report gate, moderation (server Gemini or local fallback), duplicate check
  F->>D: listings/{id} + versions/{v}
  B->>A: Store → From creators (searchListings / getListing)
  alt paid
    B->>A: Buy · test mode
    A->>F: createTestOrder → order (mode test) + entitlement
  end
  A->>D: getVersion (rules check the entitlement)
  A->>F: recordInstall
  A->>A: install into My automations; setup once if it reads a page (L1, then L2 with consent)
  loop every run
    A->>A: L0 code / L1 Nano / L2 cloud with consent
    A->>F: reportRun (counts only)
  end
  C->>A: Creator tab
  A->>D: my listings (stats.installs, runs7d, rating) + orders where sellerUid == me
```

Where a store recipe runs is decided in code from the recipe (`store/placement.ts`): text transforms run on the page;
watches, act recipes, and recipes that need tabs, images or saved state open the extension's install screen, which
has the permissions, schedules and confirmations for them. On the emulators the seed grants selling to the invented
demo creator accounts only; elsewhere `sellerEligible` comes from `rankListings` (§14.3 of LLD).

### 5.4 Manual act run

```mermaid
sequenceDiagram
  actor U as User
  participant P as Side panel
  participant RN as Runner (offscreen)
  participant SW as Service worker
  participant TD as Tab driver + content script
  participant LC as Locator engine
  participant N as Nano
  U->>P: Run "Reorder my usual items"
  P->>RN: RUN(foreground)
  RN->>SW: act.open(shop URL) → run tab
  loop each act step
    RN->>TD: snapshot candidates for target
    RN->>LC: resolve(target, binding)
    alt L0 locator matches fingerprint
      LC-->>RN: element (L0)
    else
      LC->>N: pick from outline (L1)
      LC-->>RN: element (L1), binding stale
    end
    alt risk = commit
      RN->>P: confirm "Place order" (highlighted)
      U->>P: Confirm
    end
    RN->>TD: perform action (dom or cdp driver)
    RN->>TD: wait / assert
  end
  RN-->>P: result + ledger + screenshots
  opt binding stale
    RN->>RN: queue heal
  end
```

### 5.5 Scheduled runs

- **Watch** (no tab): alarm → service worker → offscreen runner → fetch + diff (L0). Unchanged: stop with no model call. Changed: rules (L0) or Nano (L1) → notify or inbox.
- **Act, unattended**: alarm → service worker opens a background tab in the minimized "Once runs" window → runner drives it. `read` and `interact` steps run. A `commit` step persists the run state, adds an inbox approval and pauses. Approve resumes in the same tab (≤ 12 h); otherwise the run aborts and the tab closes.
- If Nano is unavailable in the offscreen document [SPIKE 2], the runner stops before the first L1 step and stores a pending item; the side panel completes it when opened.

### 5.6 Heal

Triggered when an L0 rule or locator failed but the run succeeded at L1/L2. Once the stale count reaches `heal_after_failures` (default 1), the configure flow runs again for that binding. With "always allow" consent it runs in the background, otherwise it waits as an inbox item ("Repair X? It will send this outline to cloud AI"). The new binding must pass the live test, and the old binding is kept for rollback.

## 6. Routing policy

### 6.1 AI steps

```mermaid
flowchart TD
  S[AI step] --> K{Kill switch?}
  K -- yes --> X[Stop: disabled]
  K -- no --> B{Valid binding<br/>for this step?}
  B -- yes --> L0[Apply rules L0] --> V0{Verify}
  V0 -- pass --> OK0[Done: L0]
  V0 -- fail --> ST[Mark binding stale] --> M
  B -- no --> M{route mode}
  M -- cloud_only --> CA
  M -- cloud_first & cloud allowed --> CA
  M -- other --> D{Device available,<br/>fits limit, language ok?}
  D -- no --> CA
  D -- yes --> R1[Nano] --> V1{Verify}
  V1 -- pass --> OK1[Done: L1]
  V1 -- fail --> R2[Nano retry with failures] --> V2{Verify}
  V2 -- pass --> OK1
  V2 -- fail --> LO{local_only?}
  LO -- yes --> F[Stop: failed checks]
  LO -- no --> CA{Cloud allowed?<br/>online, consent, quota}
  CA -- no --> Q{Offline?}
  Q -- yes --> QU[Queue]
  Q -- no --> F
  CA -- yes --> C1[Cloud] --> V3{Verify}
  V3 -- pass --> OK2[Done: L2]
  V3 -- fail --> F
```

### 6.2 Act targets (locating an element)

```mermaid
flowchart TD
  T[Target] --> L0{Binding locator → exactly 1 visible element<br/>and fingerprint score ≥ 0.8?}
  L0 -- yes --> E0[Element: L0]
  L0 -- no --> O[Build outline of interactive candidates]
  O --> N{Device available and outline fits?}
  N -- yes --> P1[Nano picks candidate id] --> C1{Fingerprint score ≥ 0.6<br/>and role compatible?}
  C1 -- yes --> E1[Element: L1, binding stale]
  C1 -- no --> CL
  N -- no --> CL{Cloud allowed?}
  CL -- yes --> P2[Cloud picks candidate id] --> C2{Role compatible?}
  C2 -- yes --> E2[Element: L2, binding stale]
  C2 -- no --> F[Stop: target not found + screenshot]
  CL -- no --> F
  E0 & E1 & E2 --> R{Risk = commit?<br/>declared or detected}
  R -- yes --> CF[Confirm / approval] --> A[Act]
  R -- no --> A
```

Exact cases and thresholds are in LLD §5–§7.

## 7. Data: what lives where

| Data | Where | Leaves the device? |
|---|---|---|
| Installed recipes, inputs, schedules, bindings | `chrome.storage.local` | No |
| Snapshots, screenshots, run state | `chrome.storage.local` / IndexedDB | No |
| Ledger (last 1,000 entries), inbox | `chrome.storage.local` | No |
| Consent choices, quota counters | `chrome.storage.local` | No |
| Step input on L2 escalation | Gemini via AI Logic | **Only with consent**, preview stored in the ledger |
| Page outline for L2 configure/re-locate/heal | Gemini via AI Logic | **Only with consent**; outline only (text ≤ 80 chars per candidate), never full HTML or form values |
| Creator descriptions, recordings, test cases | Gemini via AI Logic (build) | Yes; recordings never include password or card fields |
| Listings, versions, reviews, profiles | Firestore | Yes, public by design |
| Orders, entitlements | Firestore | Yes, test mode, owner-readable only |
| Run receipts | Firestore via `reportRun` | Counts only, no content |

## 8. Security model

Trust boundaries: (1) recipe JSON from the store is untrusted; (2) page content is untrusted (prompt injection); (3) model output is untrusted; (4) the client is untrusted to the backend.

| Threat | Control |
|---|---|
| Malicious recipe runs code | Recipes are data; fixed step registry; validator on publish, install and run |
| Recipe over-reaches | Declared permissions only; per-host optional permissions; site lock for act steps |
| Irreversible action without intent | Risk classes; run-time commit detection (accessible name/text word list, form submit, payment fields); confirm or approval; dry run by default |
| Prompt injection steers actions | Models never choose actions, only candidate ids for a named target; fingerprint and role checks; commit confirmation |
| Credential theft | No typing into password/card fields; recorder masks them; no credential storage |
| Data exfiltration | Fetch only to declared hosts (GET); act steps only on declared sites; no step posts page data to arbitrary URLs |
| Cloud cost abuse | App Check, auth, quotas (creator, user, install), AI Logic per-user rate limit [VERIFY] |
| Tampered store entry | Only functions write listings; content hash checked on install |
| Paid recipe read without buying | Firestore rules require an entitlement to read paid versions |
| Review spam | Verified-run gate; one review per user per recipe; rate limits |
| Bad recipe in the wild | Kill switch; reports; unpublish; receipt-based flags |

## 9. Non-functional targets

| Area | Target | How we check |
|---|---|---|
| Correctness | Every AI output passes its verifier and every act target passes its fingerprint check, or the run stops and says why | Ledger, E2E |
| Safety | Zero commit actions without confirmation, in all tests | E2E + security suite |
| No-model share | Report the measured value; don't promise one | `eval/results` |
| Latency | L0 step < 200 ms; L1 step < ~5 s typical; act step incl. wait < 10 s; manual run < 60 s | Ledger `ms` |
| Background cost | An unchanged page makes zero AI calls | Scheduler tests |
| Availability | Works without Nano (cloud-assisted) and without network (L0/L1, L2 queued) | Manual QA |
| Accessibility | Keyboard-operable UI, labels, AA contrast, level badges use text plus icon, not color alone | Manual + axe checks in E2E |

## 10. Risks and fallbacks

| Risk | Detect | Fallback |
|---|---|---|
| [SPIKE 1] Hybrid fails in side panel | S4 | Studio and runner UI in `apps/web` |
| [SPIKE 2] Hybrid fails in offscreen | S4 | Pending L1 steps finished in side panel |
| [SPIKE 3] reCAPTCHA in extension | S5 | Debug provider (allowed) |
| [SPIKE 5] Google sign-in in extension | S5 | Sign in on web store; hand off session |
| [SPIKE 6] Synthetic events ignored | S6 | `cdp` driver via `chrome.debugger` |
| Nano weak on a step | Eval | `cloud_first`, honest badge, Fix this |
| SDK API differs from docs | Typecheck | Change `firebase-client.ts` only |
| Disk below 10 GB after download | `chrome://on-device-internals` | Free space or Chrome profile on SSD (§11) |

## 11. Deployment and environments

- **Extension**: `pnpm build:ext` → `apps/extension/dist` → load unpacked; zipped in a GitHub release.
- **Hosting**: `apps/web` at `/`, `apps/demo-apps` at `/demo/*`.
- **Functions**: Node 20+ runtime [VERIFY]; `firebase deploy --only functions,firestore,storage,hosting`.
- **Environments**: local emulators for tests; one `prod` project. Firebase web config is public; the App Check debug token lives in `.env.local` only.
- **Chrome profile on SSD** (if disk is tight): format APFS, then `open -na "Google Chrome" --args --user-data-dir="/Volumes/<SSD>/chrome-nano"` (untested; Chrome checks free space on the profile's volume).
- **CI** (GitHub Actions): install, typecheck, lint, unit, rules tests (emulator), E2E (fake AI build, headed Chromium under xvfb), secret and brand scans. No Nano in CI.

## 12. Decision records (ADRs)

1. **ADR-1 Recipes are data.** JSON validated by Zod and rules; no user code ever runs.
2. **ADR-2 The model never acts.** AI steps return JSON. For act steps, models pick candidate ids for a named target; code acts.
3. **ADR-3 Explicit routing.** The router calls `ONLY_ON_DEVICE` or `ONLY_IN_CLOUD` itself, so the ledger always knows the level and reason.
4. **ADR-4 Verify with code, not model confidence.** Schema, grounding, enums, lengths, asserts, fingerprints.
5. **ADR-5 Only functions write store data.** Rules deny client writes to listings, reviews, orders and entitlements.
6. **ADR-6 "Who was first" = server timestamp + canonical hash**, with near-duplicate detection. It proves first publication on this platform.
7. **ADR-7 Nothing irreversible without approval.** Commit steps always confirm; unattended runs pause for inbox approval.
8. **ADR-8 Offscreen hosts runs; the service worker orchestrates.** Tabs, alarms and notifications stay in the service worker.
9. **ADR-9 Ladder everywhere.** Steps, configuration, re-locating and healing all try L0 → L1 → L2.
10. **ADR-10 Candidates, not selectors.** Code generates candidate elements and stable locators; models choose among them. This keeps prompts small enough for Nano and outputs safe.
11. **ADR-11 Creators iterate with L2 freely within a quota.** Build-time cost is accepted; run-time cost is what we minimize.
12. **ADR-12 Our own demo apps.** All act demos and tests run on Demo Shop, Mail and Portal (no brands, controllable layouts).
