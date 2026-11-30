# PLAN: "Once" (working name): the store for automations, where you can also build them

Hackathon: #BuildHybridAI 2026 (Google / Firebase AI Logic, on Devpost)
Deadline: **30 Nov 2026, 2:00 PM Pacific** (= 1 Dec, 3:30 AM IST). Code freeze **30 Nov 9:00 AM PT (10:30 PM IST)**. Submit by **30 Nov 11:00 AM PT (1 Dec 12:30 AM IST)**, leaving 3 hours of buffer.
First written 26 Nov 2026. Rebuilt and re-scoped 28 Nov 2026. Remaining time: **about 2.5 days**.

**Scope decision (28 Nov, by the team):** no scope cuts. The entry is the complete product:
- a store to browse, buy, install and update automations,
- a Studio to record, build, test, debug, publish and remix them,
- automations that read and watch pages, and automations that **open a web app and do a task in it**.

We get there by running several Claude Code sessions in parallel (§14), not by dropping features.

| Document | What it is |
|---|---|
| **PLAN.md** (this) | What we build and why, scope, schedule, risks |
| [docs/HLD.md](docs/HLD.md) | System design: components, flows, routing, security, decisions |
| [docs/LLD.md](docs/LLD.md) | Build contract: schemas, interfaces, algorithms, storage, functions |
| [docs/TASKS.md](docs/TASKS.md) | **Implementation plan**: file tree, every task and subtask, dependencies, acceptance tests |
| [docs/TESTING.md](docs/TESTING.md) | Test strategy, suites, E2E scenarios, real-model eval, quality gates |
| [PRODUCT_PLAN.md](PRODUCT_PLAN.md) | After the hackathon: real payouts, more platforms, scale |

---

## 1. The idea

**A person makes an automation with the big cloud model's help. The big model configures it once for each user. After that, it runs regularly on the small on-device model, or with no model at all.**

- **Store**: browse, search, buy, install with one tap, get updates, read reviews from people who actually ran it.
- **Studio** (the crux). The creator describes the automation in plain words, or **shows it once by recording**. Cloud Gemini turns it into a *recipe*. The creator then tests and debugs it step by step, uses the big model as often as needed while iterating, and publishes. Or they remix someone else's recipe.
- **Runtime**: regular runs use plain code wherever possible, Gemini Nano on the device for judgment and for finding elements that moved, and the cloud only when something is hard or broken.

Pitch line: **"The big model builds it. The small model runs it. Most runs need no model at all."**

## 2. The execution ladder (core of the hybrid design)

Every step of every run uses the lowest level that works. The ledger shows which one was used.

| Level | What runs | Used for | Cost |
|---|---|---|---|
| **L0: No model** | Plain code with rules and locators the big model set up: CSS / role+name locators, number/price/date parsing, safe regex, comparisons, diffs, clicks and typing | Regular runs, wherever a rule or locator exists and passes its check | Free, instant, offline |
| **L1: Small model** | Gemini Nano on device (`ONLY_ON_DEVICE`) | Judgment (is this change meaningful? rewrite politely), and **re-locating** a field or button when an L0 rule or locator fails | Free, offline |
| **L2: Big model** | Cloud Gemini via Firebase AI Logic (`ONLY_IN_CLOUD`) | **Build** (creator, many times), **Configure** (per install), **Heal** (fix broken rules or locators), and hard cases that fail L1, always with consent and under quotas | Paid, shared across all runs |

### 2.1 Lifecycle

1. **Build (creator + big model, as many times as needed).**
   - The creator describes the automation, or records it.
   - The big model drafts the recipe. It prefers code steps, marks *compilable* AI steps (read the price) and *judgment* steps (is this meaningful?), defines **targets** for action steps (the "Search" box, the "Add to cart" button), and declares a `setup` section for anything each user must configure.
   - The creator tests, debugs and asks the big model to fix things, over and over. Creators have their own build quota (§2.2).
2. **Configure (per install, for the buyer, with no seller involvement).**
   - The buyer fills the inputs.
   - The extension opens or fetches the buyer's pages and builds a compact **page outline** of candidate elements.
   - A model only **picks candidate ids**. Code turns the picks into rules and locators (a *binding*) and tests them on the live page before saving.
   - Configuration also uses the lowest level that works: **form only** (no model) → **Nano** (if the outline fits) → **big model** (if Nano's binding fails its test, or the page is too large).
   - The buyer sees what will be sent and agrees once. They then do a **dry run** that highlights every step without committing anything.
3. **Run (small model or no model, every time).** Code steps, rules and locators run at L0. Judgment steps run at L1. Every output and every located element is verified by code.
4. **Heal (when a site changes).** When a rule or locator stops matching, Nano re-locates it from the outline for this run, so the run still finishes. The binding is marked stale, and the configure flow runs again (Nano first, then the big model with consent), so later runs return to L0.

### 2.2 Who pays for cloud calls

Every quota below is set in Remote Config.

- **Creators building and testing** use a creator build quota: 300 cloud calls per creator per day during the hackathon, and more for Trusted Creators. The store pays.
- **Buyers' setup and heals**: the store pays, capped at 3 setup calls per install and 3 heal calls per install per week.
- **Hard cases during runs**: up to 20 cloud calls per user per day overall.
- **Paid listings**: the price covers the cloud calls their buyers use. **Free listings**: they use the per-user free quota.
- **Listing transparency**: each listing shows its measured setup cost, e.g. "Setup uses cloud AI about 2 times".
- **Hackathon**: everything runs on the Firebase AI Logic free tier, and no real money moves.
- **Honest limit**: a modified client can bypass client-side caps. App Check, auth and Firebase AI Logic's per-user rate limit [VERIFY setting] are the server-side protection. Strict server-enforced budgets are in PRODUCT_PLAN.md.

## 3. Kinds of automation (generic, with honest limits)

| Kind | Example | How it runs |
|---|---|---|
| **Watch** | Tell me when my result is posted; price drops below X | Scheduled fetch + diff (L0), compiled rules (L0), Nano judgment (L1) |
| **Transform** | Bill to calendar; polite reply; page to notes; receipt photo to expense row | Read the page or selection, then Nano extract/rewrite/summarize (L1) and code output (L0) |
| **Act ("open app X, do task Y")** | Reorder my usual items in the shop; file a support ticket from this email; download this month's statement | Open a tab, then click/type/select/read with L0 locators, Nano re-locates (L1), the cloud re-locates (L2). Commit steps (buy, send, submit, delete) always ask first |

**Act** automations run in the user's own browser session, on sites they have already signed into. Once never stores passwords and never types into password fields. If a site needs sign-in, the run pauses and asks the user to sign in.

Not covered (Nano limits, §6): multi-turn agents, model tool calling, audio, PDF/video on device, inputs over about 9k tokens per call. "Apps" means **web apps in Chrome** in this entry. Native Android/iOS/desktop apps are in PRODUCT_PLAN.md.

## 4. Hackathon scope: how every part maps to what's judged

The hackathon asks for a **Gen AI app using Firebase AI Logic hybrid inference** on Web/Chrome, Android or iOS, judged on four equal criteria (1–5 each) after a pass/fail baseline.

| Criterion | What we show | Where |
|---|---|---|
| **Technical implementation**, incl. how well hybrid inference is used | L0/L1/L2 ladder; explicit per-call routing; code verifiers; per-install configure and self-heal; models pick candidates while code writes selectors; Nano re-locating moved buttons in act automations; background runs on device; App Check, Remote Config, Firestore, Auth, Functions | §2, HLD §6, LLD §5–§8 |
| **Design** (complete product, not a proof of concept) | Full store + Studio: home, search, listing, checkout (test mode), install/configure/dry run/update, library, activity ledger, recorder, editor, step debugger, test bench, creator dashboard and profile, accessible UI | §8 |
| **Potential impact** | Anyone can build or use automations with no AI bill; one creator serves thousands for free; offline and scheduled; works on the web apps people already use | §1, §12 |
| **Quality of the idea** | "Big model builds, small model runs"; a store you can build in; self-healing automations; measured badges; provenance for who was first | §2, §8.3 |

Contest rules checklist (official rules, read 26 Nov):
- [ ] Firebase AI Logic imported and **called at runtime** (build, configure, heal, L1, L2), not just mentioned.
- [ ] Supported Firebase products: App Check, Remote Config, Firestore, Authentication (plus Functions, Hosting, Storage).
- [ ] Platform: **Web/Chrome** (Chrome extension + web store). We compete for Grand and **Best Web/Chrome**.
- [ ] **App Check enabled** (debug token accepted).
- [ ] **Public repo**, license visible on the repo page (**Apache-2.0**).
- [ ] **Demo video under 3 minutes**, public on YouTube, English. Only the first 3 minutes are judged.
- [ ] Text description: Firebase AI Logic usage, features, value.
- [ ] Testing access: web store URL + extension zip. No real keys or personal data.
- [ ] Disclose pre-existing code and AI-assistant use; summarize what was built in the period.
- [ ] **No third-party logos or trademarks** anywhere (UI, fixtures, demo apps, video, checkout). Act automations in the demo run on **our own demo apps**.
- [ ] All team members on Devpost. No edits after submission.

Judging may include automated AI analysis, so the README has one section per criterion with evidence and file paths.

Prizes: Grand $10,000; 1st runner-up $7,000; 2nd runner-up $4,000; Best iOS / Android / Web-Chrome $3,000 each.

## 5. Why this idea (decision record)

- Plain chatbots, summarizers and "AI mini-app builders" are what most teams will build. Rejected as too obvious.
- Privacy-first ideas were rejected: most users don't choose products for privacy.
- We lean on **zero cost per run, instant, offline, always-on background runs**.
- A chatbot does a task once and you re-prompt every time. Once turns a task into a reusable, shareable, scheduled tool.
- Zapier/Make charge per run and per AI call, and mostly connect APIs. Once works on the web apps people already use, and regular runs cost nothing.
- Browser AI agents call a big model for every click on every run. Once calls the big model when building and configuring, then replays with code and Nano.
- A store alone is a catalog. A store you can **build in** creates its own supply.

## 6. Verified technical limits (Firebase and Chrome docs, Nov 2026)

- Firebase JS SDK **12.5+**, desktop **Chrome 139+**. Enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`.
- Modes: `ONLY_ON_DEVICE`, `PREFER_ON_DEVICE`, `PREFER_IN_CLOUD`, `ONLY_IN_CLOUD`.
- On device: **single-turn only**, no chat, no tool calling, no token counting, no Live API, about **9,216 tokens** per call.
- On-device input: text and inline **JPEG/PNG**. **No audio, PDF or video.**
- Structured JSON output works on device.
- On-device languages: **en, ja, es, de, fr**; others go to cloud.
- Chrome hardware: macOS 13+ / Windows 10–11 / Linux / ChromeOS Plus; GPU **>4 GB VRAM** or **16 GB RAM + 4 cores**; **22 GB free** on the Chrome-profile volume (model removed below 10 GB free); unmetered network for the first download.
- App Check enforcement for AI Logic required (from 2 Nov 2026). Clients can't write Remote Config.

**Unverified, test first [SPIKE]** (tasks S4–S6 in TASKS.md):
1. Hybrid inference in an extension side panel.
2. Hybrid inference in an offscreen document (background runs).
3. reCAPTCHA Enterprise App Check in an extension page.
4. Chrome's current minimum `chrome.alarms` interval.
5. Google sign-in from an extension page (`chrome.identity` + `signInWithCredential`).
6. Synthetic DOM events (`click()`, `input`/`change` events) driving our demo apps reliably, and the `chrome.debugger` driver for sites that ignore untrusted events.

Spike fallbacks change *where* or *how* code runs, not what ships:

| Spike that fails | Fallback |
|---|---|
| (1) Hybrid inference in the side panel | Studio and the runner UI run in the hosted web app, with the same packages |
| (2) Hybrid inference in the offscreen document | Background L0 steps still run; L1 steps finish when the side panel next opens |
| (3) reCAPTCHA App Check in an extension page | Debug provider, which the rules accept |
| (5) Google sign-in from an extension page | Sign in on the web store and hand the session to the extension |
| (6) Synthetic DOM events | The `chrome.debugger` driver is used for that recipe |

**Dev machine (checked 28 Nov):** Apple M2, 16 GB RAM, 8 cores, macOS 26.5.1, 34 GB free.
- It meets Chrome's requirements on paper.
- Disk is tight: the model download plus Chrome's 10 GB free-space floor eats most of it. Free up space or move the Chrome profile to an APFS SSD (HLD §11).
- Node v26 is installed. pnpm and the Firebase CLI are not installed yet.

## 7. Recipe, routing, verification (summary; contract in LLD)

A recipe is **data, never code**. It is JSON with:
- `trigger`,
- `permissions`,
- `inputs`,
- `targets`: named elements for act steps, each with a plain-words description,
- `setup`: bindings configured per install,
- `steps`.

AI steps carry an instruction, output schema, up to 3 worked examples, a route mode, verifier checks, and an optional `compile` link to a binding. Act steps carry a target, an action, and a risk class (`read`, `interact`, `commit`).

**Per AI step at run time:**
1. **L0**: apply the binding's rules, then verify. If it passes, the step is done.
2. **L1**: run Nano, then verify. On a fail, retry once with the failure reason, then verify again.
3. **L2**: only if allowed (online, consent, under quota, not `local_only`), then verify.
4. Otherwise stop and say why, or queue the step when offline.

**Per act step at run time:**
1. **L0**: the binding's locator must resolve to exactly one visible element whose fingerprint (role, accessible name, nearby label) still matches.
2. **L1**: Nano picks the matching element from the page outline, using the target's description. Code checks the fingerprint similarity.
3. **L2**: the cloud picks, with consent.
4. Then the action runs. If it's a **commit**, the user confirms first.

If L0 failed but L1 or L2 passed, the binding is marked stale and a heal is queued.

**Hard rules always win:**
- Kill switch: the step does not run.
- Offline: no L2; cloud-worthy steps are queued.
- Nano unavailable: L2 if allowed.
- Input too large, or language unsupported on device: L2 if allowed.
- Quota reached: no L2, with a visible "reduced quality" note.
- A commit step never runs without the user's confirmation.

The ledger records every step: level, reason, latency, located element, screenshot on failure, whether anything left the device (with an exact preview), and failed checks.

## 8. Store and Studio features (all in scope)

### 8.1 Store (for everyone)

**Browsing and listings**
- **Home**: featured (Remote Config), categories (Watch, Transform, Act), New, Trending (verified runs in the last 7 days), "Runs with no model most days".
- **Search** by title, description, tags and category. Filters: kind, trigger, sites used, permissions, price, and no-model / on-device share.
- **Listing page**:
  - title, icon, description,
  - an auto-drawn step diagram with each step's level and risk class,
  - the sites it acts on, trigger, and permissions in plain words,
  - setup cost and a measured badge (L0/L1/L2 share and pass rate, with date and model),
  - versions and changelog, creator, installs, verified reviews,
  - remix lineage and provenance (first-published time + content hash),
  - price.

**Buying, installing and running**
- **Buy** (paid listings): test-mode checkout, then an entitlement.
- **Install**: one tap → permission prompt → inputs → **Configure** (§2.1) → **dry run** → ready.
- **Updates**: a **permission diff** is shown. More permissions means re-approval, otherwise it auto-updates. Bindings are re-tested after an update.
- **Library**: installed automations, enable/disable, schedules, inputs, cloud consent, "run unattended" toggle (act only), re-configure, dry run, run now.
- **Activity**: ledger by run, with step screenshots for act runs, a "what left this device" filter, and an inbox of approvals (commit steps from unattended runs, heal requests, sign-in needed).

**Trust**
- **Reviews**: only from signed-in users with at least one **verified run** of that recipe. One per user per recipe; creators can reply.
- **Report a listing**: broken, misleading, unsafe, or copied.

### 8.2 Studio (for creators: the crux)

**Making a recipe**
- **Describe → build**: plain words, optionally "use this page as an example". The big model plans and drafts: code steps first, then compilable AI steps with `setup` bindings, then judgment steps.
- **Record → build** (act automations): press Record, then do the task once in a tab.
  - The recorder captures clicks, typing, selects and navigation, with element fingerprints.
  - Typed values become suggested inputs. Password fields are never recorded.
  - The big model turns the recording into a recipe. It names targets, writes their descriptions, adds waits and asserts, and marks commit steps.
- The validator runs on every draft, with automatic repair passes.

**Editing**
- **Visual editor**: steps with add, remove and reorder.
- Per-step forms for instruction, input, output fields, target, action, risk, route, checks and compile link.
- Editors for trigger, inputs, targets and setup.
- A **JSON view** with live validation.

**Testing and debugging** (act automations are tested end to end)
- **Step debugger**:
  - Runs in a visible tab with step, continue and breakpoints.
  - The target element is highlighted before each action.
  - Each step gets a screenshot and its ledger entry.
  - On a failure it pauses, with "re-locate with Nano / with cloud" and "edit target".
- **Dry run**: commit steps are not executed. The debugger highlights the element and records "would click: Place order". This is the default in every test run.
- **Test bench**:
  - The big model writes test cases. Data cases have input text and expected values. Act cases have inputs, a start URL and expected assertions.
  - The creator edits them or adds real ones.
  - **Run tests** runs every case through the ladder and shows, per step, the level that answered or located it, the assertion results, timings, and screenshots on failure.
- **Robustness test**: re-runs act cases against layout variants of the demo apps, or after the creator changes a page, to prove re-locating and healing work.
- **Configure test**: runs the setup flow against the example pages.
- **Fix this**: on a failing case or step, the big model proposes a fix (instruction, examples, target description, waits, asserts) as a diff. The creator accepts it, then re-tests.

The listing badge and setup cost come from these measurements. The creator can use the big model as many times as needed within the creator quota.

**Publishing and after**
- **Publish**: listing details (title, icon, category, tags, price), then the listing gate (§8.3), then a version and a provenance hash.
- **Versions** use a changelog and semver. Permission increases are flagged to installers.
- **Remix** opens any listing in Studio, with lineage recorded.
- **Creator dashboard**: installs, active users, runs, L0/L1/L2 share, failure rate per step, heal events, reviews, build-quota usage, test-mode revenue.
- **Creator profile**: public page, published automations, total installs, Trusted Creator badge.

### 8.3 Listing gate: who can publish, who can sell, who was first
- **Publish free.** Any signed-in user can publish if the recipe passes:
  - the validator,
  - the hostile-pattern scan,
  - the minimal-permissions check,
  - an attached test report (act recipes need a passing dry-run report),
  - content moderation: the big model reviews title, description, instructions and targets.
- **Sell (test mode)** requires a verified profile, at least 1 free listing with 5 or more verified runs, and an 80% or higher pass rate on its own tests.
- **Trusted Creator** is awarded automatically from track record (installs, rating, low report rate). It ranks higher and gets a larger build quota.
- **Who was first**: every version gets a server timestamp and a canonical content hash. Near-duplicates (same normalized steps, instructions and targets) must declare a parent (a remix) or they are rejected. This proves first publication on this platform, not invention.

### 8.4 Run receipts and ranking
Each completed run sends counts only: recipe id, version, level per step, pass/fail, duration. No content is sent. Ranking uses verified-run success, no-model/on-device share, verified rating, retention, report rate and recency (formula in LLD §14.4).

### 8.5 Paid listings (test mode)
- Creators set a price.
- Buyers go through a **test-mode checkout** labeled "Test mode, no charge", which creates an **entitlement**.
- Paid versions can only be read (installed or updated) with an entitlement. Firestore rules enforce this.
- No payment brand is shown. Real payouts, tax and KYC are PRODUCT_PLAN.md Phase 2.
- Honest limit: recipe JSON reaches the buyer's device and can be copied. Entitlements gate installs and updates, and the gate's duplicate check handles re-publishing.

### 8.6 Moderation and operations
- **Admin view** (role on the user doc): report queue, unpublish, ban, listing history.
- **Kill switch** per recipe id, in Remote Config.
- **Weekly re-test** of top data listings, run by a scheduled function in the cloud. A listing that stops passing loses its badge.
- Act listings are re-checked by installers' run receipts. A spike in L1/L2 re-locates or failures flags the listing to its creator.

## 9. Recipes we ship (all in scope)

Each recipe has ≥10 test cases; badges come from the real eval. Act recipes run on **our own demo apps**: Demo Shop, Demo Mail, Demo Portal. Each demo app has two layouts that can be switched live.

| # | Recipe id | Kind | Trigger | Steps by level | Setup |
|---|---|---|---|---|---|
| 1 | `page-watcher` | Watch | Schedule | L0 fetch + diff; L1 `ai.decide` "is this change meaningful?" | Optional: region to watch |
| 2 | `price-stock-alert` | Watch | Schedule | L0 fetch + compiled price/stock rule + compare; L1 when the rule breaks | **Yes**: price and stock fields |
| 3 | `morning-digest` | Watch | Daily | L0 fetch + diff; L1 `ai.summarize` of changes | No |
| 4 | `article-30s` | Transform | Page visit | L1 `ai.summarize` | No |
| 5 | `bill-to-calendar` | Transform | Manual | L1 `ai.extract` (L0 when configured for a biller page); L0 `.ics` with confirm | Optional |
| 6 | `polite-reply` | Transform | Manual | L1 `ai.rewrite` | No |
| 7 | `receipt-to-expense` | Transform | Manual | L1 `ai.extract` (image); L0 CSV with confirm | No |
| 8 | `page-to-notes` | Transform | Manual | L1 `ai.summarize` | No |
| 9 | `weekly-tab-tidy` | Transform | Weekly | L0 list tabs; L1 `ai.classify`; inbox proposes tabs to close | No |
| 10 | `form-helper` | Act | Manual | L1 `ai.extract` + `ai.rewrite`; L0 type into one field | No |
| 11 | `shop-reorder` | Act | Manual | Open Demo Shop; for each item: L0 type in search, click result, add to cart; review cart; **commit** "Place order" with confirm | **Yes**: shop targets |
| 12 | `mail-to-ticket` | Act | Manual | Read the open Demo Mail message (L0); L1 `ai.extract` issue fields; open Demo Portal; fill the ticket form; **commit** "Submit" with confirm | **Yes**: portal targets |
| 13 | `portal-statement` | Act | Monthly, unattended | Open Demo Portal; go to Statements; L0 read the latest amount and date; notify; download (interact) | **Yes** |

Recipes 1–6 are pre-installed as the **starter pack**. Fetch-based demo pages are served by a `demoPage` function, whose layout can be switched live for the heal demo.

### 9.1 Background and unattended runs

Triggers: `manual`, `schedule` (every N minutes, daily, weekly, monthly), and `page_visit` (approved URL patterns).

**A scheduled watch run:**
1. `chrome.alarms` fires and wakes the service worker.
2. The offscreen runner does an L0 fetch and diff.
3. If the page is unchanged, the run stops with no model call.
4. If it changed, rules (L0) or Nano (L1) run, then the run notifies or adds to the inbox.

**A scheduled act run** needs the user to turn on **"run unattended"** for that automation (permission `act.unattended`, with a clear warning).
- It runs in a background tab of a dedicated, minimized Once window.
- `read` and `interact` steps run.
- A **commit step pauses the run** and adds an approval to the inbox. On approval, the run resumes in the same tab. If it isn't approved within 12 hours (Remote Config), the run aborts.

**Rules for all background runs:**
- Nothing irreversible happens without approval.
- L2 calls, including heals, need a per-recipe "always allow". Without it, they wait in the inbox.
- The minimum interval is 15 minutes.
- A missed schedule runs once when Chrome reopens.
- Each automation gets host permission only for its own sites.
- Snapshots and screenshots stay local.
- Alarms fire only while Chrome is running.

## 10. Safety and consent

- Recipes and bindings are data. No `eval`, dynamic code or remote scripts. Rules and locators are selectors, roles, accessible names, parse types, safe regex and comparisons, all validated.
- The model never acts. AI steps return schema-bound JSON. During configure and re-locate, models only **pick candidate ids**; code acts.
- Risk classes:
  - `read` (navigate, read, wait, assert),
  - `interact` (click, type, select, download),
  - `commit` (buy, pay, send, submit, delete, transfer).
  Commit is declared by the recipe **and** detected at run time from the element's accessible name or text (a word list) **and** from form submission. Either signal makes it a commit.
- Commit steps always need confirm. In unattended runs they go to inbox approval.
- No typing into password or payment-card fields, and no recording of them.
- Act steps work only on the recipe's declared sites. If the run tab navigates to another site, the run stops.
- Per-recipe permissions map to Chrome optional permissions. A permission increase on update needs re-approval.
- Every L2 call (configure, heal, re-locate, hard case) shows exactly what will be sent and needs consent ("ask each time" or "always for this automation"), under quotas.
- The ledger has a "what left this device" view. Screenshots are local only.
- Kill switch, listing gate, reports, weekly re-tests, receipt-based flags.
- All fixtures and demo data are invented. No real bills, emails, shops or brand names.

## 11. What we measure and show (all real)

- **Level share per recipe**: % of AI steps answered, and % of act targets located, at L0, L1 and L2, across test cases and real runs.
- **No-model runs**: % of runs with zero model calls.
- **Pass rate** per level and overall, and **median latency** per level.
- **Configure**: success rate, the level that succeeded, and cloud calls per install.
- **Robustness**: act cases passing after the demo app layout switch, and at which level.
- **Heal events**: detected, healed, failed.
- **Big-model calls per 100 runs**, and the estimated cost saved compared with a cloud-per-step agent (the assumption is stated).

Rule: **no number appears in the README, a badge or the video unless it comes from a committed `eval/results/YYYY-MM-DD.json`**. For user listings, numbers come from that listing's own test report.

## 12. Demo video (under 3 minutes)

Full script and shot list: `docs/DEMO_SCRIPT.md` (task F9).

| Time | Shot |
|---|---|
| 0:00–0:12 | Hook: "AI agents call a big model for every click, every time. What if the big model built the automation once, and your device ran it for free?" |
| 0:12–0:40 | **Store**: home, search, the `shop-reorder` listing (step diagram with levels and risk, badge, setup cost, verified reviews, provenance). **Buy** in test mode → **Install** → **Configure** (Nano picks the shop's buttons; locators tested live) → **dry run** highlights every step. |
| 0:40–1:05 | **Run**: Demo Shop opens, items are searched and added, all "No model". It stops at **Place order** and asks first. Then a scheduled watch run: "No model", a notification. Wi-Fi off: it still runs. |
| 1:05–1:25 | **Heal**: switch the Demo Shop layout → the "Add to cart" locator fails → Nano re-locates it and the run continues → heal saves the new locator → the next run is "No model" again. |
| 1:25–2:10 | **Studio**: record a new task on Demo Portal → the big model turns it into a recipe → step debugger with highlights → test bench with 10 cases, including the layout switch → "Fix this" → publish with badge. Remix a listing. |
| 2:10–2:30 | Creator dashboard: installs, L0/L1/L2 share, big-model calls per 100 runs, test-mode revenue. |
| 2:30–2:52 | Eval table from the repo, and the architecture diagram of the ladder. |
| 2:52–3:00 | Close: pitch line + repo link. |

## 13. Team split

| Person | Owns |
|---|---|
| **You** | Track A engine (incl. act runtime and locator ladder), Track C store backend, eval |
| **Teammate** | Track B extension shell and tab driver, Track D Studio UI (recorder, debugger, test bench), Track E store UI, video |
| **Both** | Builder/configure prompts, recipes, demo apps, integration, README |

## 14. How we build it: parallel Claude sessions

Two people supervise several Claude Code sessions. Each session works on one task card from [docs/TASKS.md](docs/TASKS.md), in its own git worktree, against the LLD contracts and the fakes (`FakeAIClient`, `FakeHost`, `FakeTabDriver`).

| Track | Scope |
|---|---|
| S. Setup and spikes | tooling, Firebase project, scaffold, CI, spikes 1–6 |
| A. Engine | spec, validator, rule and locator DSL, runtime (data + act steps), router, verifier, AI clients |
| B. Extension shell | MV3 contexts, messaging, storage, scheduler, tab driver, consent/confirm/approval, host adapter |
| C. Store backend | Firestore model and rules, Cloud Functions, Remote Config, quotas, demo page function |
| D. Studio | builder, recorder, configure/heal/re-locate engine, editor, debugger, test bench, publish flow |
| E. Store UI | shared UI kit, store pages, checkout, install/configure/dry run/update, library, activity, dashboard, web store |
| F. Content, eval, story | demo apps, recipes, test cases, eval, seed data, README, docs, video |
| I. Integration and release | integration pass, E2E, release build, submission |

Session rules:
- One task card per session.
- Contracts (LLD §2–§8, §14) are frozen by Sat midnight.
- Merge only when `pnpm verify` is green.
- A human reviews every diff in:
  - `packages/spec`,
  - the router and verifier,
  - the rule and locator engines,
  - risk classification,
  - permissions code,
  - `firestore.rules`.

## 15. Schedule (IST)

Detailed per-task order and dependencies are in TASKS.md §3.

| When | Goal | Tasks |
|---|---|---|
| **Sat 28, now → 6 PM** | Tools, Firebase project, scaffold, CI, spikes | S1–S7 |
| **Sat 28, 6 PM → midnight** | Contracts frozen; engine core and test harnesses; demo apps started | A1–A6, B1–B2, C1–C3, E1, F1 |
| **Sun 29, morning** | Runtime (data + act), router, verifier, extension contexts, tab driver, functions | A7–A16, B3–B10, C4–C9 |
| **Sun 29, afternoon** | Studio (builder, recorder, debugger, test bench), store pages, configure/heal, recipes | D1–D14, E2–E10, F2–F3 |
| **Sun 29, evening** | End to end + first real eval | C10–C14, E11–E12, F4, I1 |
| **Mon 30, morning** | Integration pass, full E2E, second eval, fixes | I2, F5 |
| **Mon 30, afternoon** | Seed store, README, docs, screenshots | F6–F8 |
| **Mon 30, evening** | Video; **code freeze 10:30 PM**; release | F9–F10, I3 |
| **Tue 1, by 12:30 AM** | **Submit** (hard deadline 3:30 AM) | I4 |

Checkpoints:
- **Sat 11 PM**: spikes done, contracts frozen, engine tests green.
- **Sun 2 PM**: a data run and an act run (dry run) work end to end in the extension, at all three levels.
- **Sun 11 PM**: buy → install → configure → dry run → run → layout switch → heal works, and record → build → test → publish works.
- **Mon 6 PM**: feature complete, recording starts.

A track that is behind at a checkpoint gets more parallel sessions.

## 16. Risks

| Risk | Mitigation |
|---|---|
| Full scope in 2.5 days | Parallel sessions per track; frozen contracts; checkpoints |
| Integration bugs between tracks | Fakes for AI, host and tabs; contract tests; integration pass Monday morning; E2E suite |
| Synthetic events ignored by a site | `chrome.debugger` driver option; our demo apps are tested with both |
| Act automations doing something irreversible | Risk classes + run-time commit detection + confirm/approval + dry run by default + site lock |
| Bad bindings or locators | Models only pick candidates; fingerprints checked; tested on the live page before saving; L1 re-locate per run; heal |
| Nano not working in extension pages | Hosted web app runner (§6) |
| Nano weak on a step | Honest badge; `cloud_first`; Fix this |
| Disk tight after model download | Free space; Chrome profile on SSD |
| Experimental SDK names differ | Check installed SDK types; `[VERIFY]` in LLD |
| Seeded store looks fake | Real recipes, real runs, our own labeled profiles only |
| Test-mode payments read as real | "Test mode, no charge" labels; no payment brand |
| Third-party logos | Our own demo apps and pages only |
| Client-side cloud caps bypassable | App Check + auth + AI Logic per-user rate limit; strict budgets later |

## 17. Submission checklist

Run the `submission-check` skill (task I4). Minimum:
- [ ] Repo public, Apache-2.0 visible, README per criterion, eval table from committed results.
- [ ] `docs/FIREBASE_AI_LOGIC.md` lists the exact files where Firebase AI Logic is imported and called (build, configure, heal, re-locate, L1, L2).
- [ ] App Check on; no secrets or debug tokens committed (`pnpm check:secrets`).
- [ ] No third-party brands (`pnpm check:brands`).
- [ ] Video < 3:00, public, English.
- [ ] Description: AI Logic usage, features, value; AI-assistant disclosure; what was built in the period.
- [ ] Testing instructions: web store URL, demo apps URL, extension zip from the release, Chrome flag steps, cloud-assisted mode for machines without Nano.
- [ ] All team members on Devpost. Submitted before 11:00 AM PT.

## 18. What to do right now

Start with TASKS.md §4: **S1** (Nano check on this Mac), **S2** (tooling), then **S3** (Firebase project).
