# PRODUCT PLAN: "Once" (working name): the store for automations, where anyone can also build them

Status: long-term product and business plan. The hackathon build in [PLAN.md](PLAN.md) is **Phase 0**. PLAN.md's decisions are fixed; this document builds on them.
Written: 26 Nov 2026. That version was lost. Rewritten 28 Nov 2026 from its summary, with every point kept.

**How to read this document.**
- Statements about competitors, pricing, platform policies, payments, tax and law come from general knowledge, not from checked sources. They are marked **[VERIFY]**. Check each one before it drives a decision.
- Numbers are labeled. A **hypothesis** is a guess we will test. A **target** is a goal we set. An **estimate** is a rough calculation with its inputs stated. Nothing here is a measured fact unless it says where it was measured.
- Get a lawyer's and an accountant's input before Phase 2. This plan is not legal or tax advice.

---

## 1. Vision and positioning

**One line:** a person builds an automation once with the big cloud model's help; everyone who installs it runs it on their own device, mostly with no model at all.

Automation should be like art: anyone can make it, anyone can share it. The hard questions are **who can sell**, **who was first**, and **whose version is better**. Section 5 answers each one with rules and evidence, not opinions.

| Compared with | What they do | What Once does differently |
|---|---|---|
| Chatbots | Do a task once. You re-prompt every time. | Turn a task into a reusable, scheduled, shareable tool. |
| API-connector automation tools | Connect apps through their APIs. Usually charge per run and per AI call. [VERIFY pricing models] | Work on the web apps people already use, through the browser. Regular runs cost nothing. |
| Browser AI agents | Call a big model for every click on every run. | Call the big model to build and configure. Replay with code (L0) and the on-device model (L1). |
| Script and macro stores | Share code that users must trust blindly. | Recipes are data, not code. Each has declared permissions, measured test results and verified-run reviews. |

What we will not claim:
- **Not "all apps".** We climb a platform ladder (§4.5). Some platforms block this kind of automation, and we say so.
- **Not "free for everyone".** On-device AI needs supported hardware. Other devices use a clearly labeled cloud-assisted mode with limits (§7).
- **Not "first inventor".** Provenance proves who published first on this platform, not who had the idea (§5.2).

## 2. Users

| User | What they want | What they need from us |
|---|---|---|
| **Buyers** (everyone) | A task done regularly without thinking about it | One-tap install, a dry run before anything real, clear permissions, no surprise bills |
| **Creators** | To make something useful and see people use it | Studio (record, build, test, debug, publish, remix), a build quota, a dashboard, credit for their work |
| **Sellers** (creators who charge) | Income from their automations | Verified payouts, fair ranking, protection from copies, simple tax handling |
| **Teams and businesses** (later, Phase 3) | Shared automations with control | Private catalogs, admin policies, audit logs, billing for a group |

Most people will start as buyers. A small share will become creators, and a smaller share sellers. That share is a hypothesis to measure, not a plan input.

## 3. The three automation kinds

These match PLAN.md §3.

| Kind | Example | How it runs | Main risk |
|---|---|---|---|
| **Watch** | Tell me when my result is posted; price drops below X | Scheduled fetch and diff (L0), compiled rules (L0), Nano judgment (L1) | Load on the watched site; site terms on automated access [VERIFY] |
| **Transform** | Bill to calendar; polite reply; page to notes | Read the page or selection; Nano extracts or rewrites (L1); code writes the output (L0) | Wrong extraction. Mitigated by code verifiers and confirm on output |
| **Act** ("open web app X, do task Y") | Reorder usual items; file a ticket from an email; download a statement | Open a tab; click, type and read with L0 locators; Nano re-locates (L1); cloud re-locates (L2) | Doing something irreversible. Commit steps always ask first |

Lifecycle for all kinds: **build → configure → run → heal** (PLAN.md §2.1).

## 4. Phases

| Phase | Goal | Selling | Platforms |
|---|---|---|---|
| **0. Hackathon** | Prove the engine, store and Studio end to end | Test mode only | Chrome extension, our own demo apps |
| **1. Public free launch** | Real users, real runs, trust metrics | Off | Chrome, real websites |
| **2. Real selling** | Creators earn money safely | On, gated | Chrome |
| **3. Teams and APIs** | Groups and cloud apps with APIs | On | Chrome + API connectors |
| **4. More platforms** | Desktop, Android, narrow iOS | On | As platform rules allow |

Each phase starts only when the previous phase's exit criteria are met. Dates are not set. They depend on team size and funding, which are open questions (§11).

### 4.1 Phase 0: hackathon

Everything is in [PLAN.md](PLAN.md). In short: the L0/L1/L2 ladder, store and Studio, 13 recipes on our own demo apps, listing gate, provenance by server timestamp and content hash, verified-run reviews, test-mode paid listings, kill switch, and real eval numbers.

What Phase 0 leaves for later:
- Act automations run only on our own demo apps.
- Cloud quotas are client-side caps plus App Check, auth and a per-user rate limit. A modified client can bypass the caps (PLAN.md §2.2).
- No real money, identity checks, tax or payouts.

**Exit criteria:** submitted on time; eval results committed; a written list of what broke and what we learned. **Key metrics:** level share, no-model runs, pass rate, configure success, heal events, from the committed eval.

### 4.2 Phase 1: public free launch

**Goal:** real people install and run automations on real websites, and we learn whether runs stay reliable without the big model.

**Scope**
- **Chrome Web Store listing** for the extension. Needs a permissions justification, a privacy policy and a data-use disclosure. Confirm that a fixed engine interpreting JSON recipes meets the store's remote-code rules, and that per-recipe optional host permissions are accepted [VERIFY Chrome Web Store policy].
- **Hosted web store** with search, listings, reviews and creator profiles.
- **Seeded catalog of 50–100 recipes** built by us, each with a test report and measured badge. Recipes target common tasks on real websites, chosen after a site terms review (§10).
- **Founding creator program**: invite a small group of creators. They get a larger build quota, early feedback channels and a permanent founding badge. Size of the group is a hypothesis.
- **Server-enforced cloud budgets** (§7.2). This is required before public launch.
- **Signing**: the server signs each published version record (timestamp, content hash, creator id). The extension refuses unsigned or altered recipes.
- **Cloud-assisted mode** for devices without Nano, clearly labeled on the listing and in the ledger, with a small free quota.
- **Human review** for every act listing with commit steps, and for sensitive site categories (§6.4).
- Paid listings are **off**. The Phase 0 test-mode checkout stays in staging only, so nobody mistakes it for real payment.

**Exit criteria (all targets, to confirm after the first month of data)**
- Verified-run success on the top 50 listings stays above a target we set from Phase 1's first month.
- No-model share of runs is high enough that cloud cost per active user fits the budget (§7.3).
- Report rate and kill-switch use are low and falling.
- At least some founding creators publish a second version within 30 days.
- No security incident with user harm.

**Key metrics:** activation, weekly verified runs, no-model share, cloud calls per 100 runs, setup success, heal success, creator retention, report rate.

### 4.3 Phase 2: real selling

**Goal:** creators earn money, and buyers trust what they pay for.

Start Phase 2 only when Phase 1 trust metrics are healthy. Selling before trust exists invites fraud and copies.

**Scope**
- **Payments provider** for checkout and payouts. Decide between a merchant-of-record model (the provider handles sales tax and VAT) and a payment-facilitator model (we handle more ourselves). This choice drives most of the tax and legal work [VERIFY options, fees and country coverage].
- **Seller verification (KYC)**: verified identity and a payout account, through the provider [VERIFY requirements per country].
- **Tax**: sales tax, VAT or GST on digital goods depends on the buyer's country. Seller income reporting depends on the seller's country [VERIFY with an accountant]. The team's own home-country rules apply too [VERIFY].
- **Refunds**: a simple window, plus an automatic refund path when setup fails on the buyer's pages and the creator cannot fix it within a set time. Window length is a hypothesis.
- **Chargebacks and fraud**: holds on new sellers' payouts, velocity limits, and review of unusual refund patterns [VERIFY provider tooling].
- **Fee**: **15% of each sale is a hypothesis**, not a decision. Compare with app-store and creator-marketplace norms before setting it [VERIFY].
- **Pricing models** to test: one-time purchase, or a monthly price per automation. A monthly price matches ongoing heal and support cost. Which one buyers accept is an open question.
- **Seller terms and buyer terms**, written with a lawyer.

**Honest limit:** recipe JSON reaches the buyer's device and can be copied (PLAN.md §8.5). What a paid listing protects is **installs and updates through the store, heals, support and ranking**. The duplicate check (§5.2) blocks re-publishing a near copy.

**Exit criteria (targets):** refund rate and chargeback rate below thresholds set with the payments provider; payouts on time; no unresolved tax registration gaps; dispute queue handled within a set time.

**Key metrics:** paid conversion, refund rate, chargeback rate, seller earnings distribution, dispute resolution time.

### 4.4 Phase 3: teams, APIs and connectors

**Goal:** groups share automations with control, and automations reach cloud apps through their APIs where that is more reliable than the page.

**Scope**
- **Team workspaces**: shared library, private catalog, shared inputs and bindings, roles.
- **Admin policies**: allowed sites, allowed risk classes, "no unattended commits", cloud-assisted on or off.
- **Audit log** of runs and approvals, built from the ledger, with content kept on the device unless the team opts in.
- **Team billing** for seats and pooled cloud budgets.
- **API connectors** for cloud apps that offer APIs. Uses OAuth with the narrowest scopes. Tokens are stored encrypted and revocable [VERIFY storage design]. This is not password storage. The "no passwords" rule still holds.
- **Webhook triggers** where an app supports them.
- Some API steps may need to run on our servers. That has a per-run cost, so those steps are priced separately (§8).

**Exit criteria (targets):** a set of teams using it weekly; admin policies enforced in tests; no token leak in a security review.

**Key metrics:** active teams, seats per team, runs per seat, policy violations blocked, connector error rate.

### 4.5 Phase 4: more platforms (the platform ladder)

We climb one rung at a time. We do not promise "all apps".

| Rung | Platform | What is possible | Honest limit |
|---|---|---|---|
| 1 | **Websites in Chrome** | Watch, Transform, Act in the user's own session | Only web apps; sites can change or block automation |
| 2 | **Cloud apps with APIs** | Reliable reads and writes through official APIs | Only apps with APIs; scopes and rate limits apply |
| 3 | **Desktop** | A native helper using the operating system's accessibility features | Needs user grants per OS; fragile across app updates [VERIFY OS rules] |
| 4 | **Android** | Share-sheet, intents and on-device model where supported | Google Play restricts apps that use accessibility services for automation [VERIFY current policy]. On-device model support varies by device [VERIFY] |
| 5 | **iOS (narrow)** | Integration through the system's shortcut and share features | iOS does not let one app control another app. Act automations on other apps are not possible |

Per rung, we ship only what the platform allows, and the listing shows which platforms each recipe supports.

**Exit criteria per rung (target):** recipes on that rung reach a verified-run success rate close to the Chrome baseline, with no platform policy strike.

## 5. Marketplace mechanics

### 5.1 Listing gate: who can publish, who can sell

| Level | Who | Requirements |
|---|---|---|
| **Publish free** | Any signed-in user | Validator passes; hostile-pattern scan passes; minimal permissions; attached test report (act recipes need a passing dry run); content moderation passes |
| **Sell** | Verified sellers | Everything above, plus verified identity and payout account (Phase 2), plus a track record: at least 1 free listing with 5+ verified runs and an 80%+ pass rate on its own tests (Phase 0 rule, PLAN.md §8.3; tune later) |
| **Trusted Creator** | Earned automatically | Installs, rating, low report rate, low refund rate. Better ranking and a larger build quota |

The gate also runs each recipe's tests on the **real on-device model**, not only the cloud, so the badge reflects what buyers will run.

### 5.2 Provenance: who was first

- Every published version gets a **server timestamp** and a **canonical content hash** (Phase 0). From Phase 1 the server also **signs** the version record.
- **Forks declare their parent.** Remix in Studio records lineage automatically.
- **Near-copy detection**: same normalized steps, instructions and targets → the upload must declare a parent or it is rejected. Later, add similarity scoring for looser copies, with human review.
- **Optional remix royalty** (§5.5).
- **Limit:** this proves who published first **on this platform**. It does not prove who invented the idea, and the listing says so.

### 5.3 Ranking: who is better

Ranking uses measured evidence, not marketing.

| Signal | Source |
|---|---|
| Pass rate on its own tests, on the on-device model | Listing gate and re-tests |
| Verified-run success | Run receipts (counts only, no content) |
| No-model and on-device share; cloud calls per run | Run receipts |
| Setup success and setup cost | Configure receipts |
| Verified rating | Reviews from users with a verified run |
| Retention | Installs still running after N weeks |
| Refund rate (Phase 2) | Payments |
| Report rate | Reports |
| Recency | Last version and last passing re-test |

- **Re-tests**: top listings are re-tested on a schedule. A listing that silently breaks loses its badge and drops in ranking until fixed.
- Receipt spikes in re-locates or failures flag the listing to its creator.
- **Anti-gaming**: receipts count only from signed-in users with App Check; anomaly checks for bursts from new accounts. Ranking weights are not published in detail.

### 5.4 Reviews

- Only from signed-in users with at least one **verified run** of that recipe.
- One review per user per recipe. Creators can reply.
- A review shows the version it was written against. Reviews on old versions are marked as such.

### 5.5 Remix royalties

- A creator can set an **optional royalty** on their listing. It applies when a remix is sold.
- The remixer sees the royalty before publishing.
- The rate is capped so remix chains stay affordable. Cap and chain rules are hypotheses.
- Free remixes owe nothing.

### 5.6 Disputes

| Dispute | Process |
|---|---|
| "This is a copy of mine" | Compare provenance records and similarity. Off-platform claims need evidence. Formal takedown process with counter-notice [VERIFY legal requirements] |
| Buyer: "it doesn't work" | Refund rules (§4.3). Creator gets a set time to fix. Repeated cases affect ranking |
| Creator: "my ranking is unfair" | Show the creator their own signals. No manual ranking boosts |
| Harm from an act run | Ledger and screenshots (on the user's device, shared with consent) are the record. See liability (§10) |

### 5.7 Moderation

- Automated: validator, hostile-pattern scan, big-model content review of title, description, instructions and targets.
- Human: every act listing with commit steps, every sensitive-category listing, every reported listing, and every new seller's first paid listing.
- Strikes, suspension and appeals with written reasons.
- **Kill switch** per recipe id: stops runs everywhere within minutes of a decision.

### 5.8 Cold start

- **Seed 50–100 recipes** ourselves before public launch, all measured and real.
- **Founding creators** recruited before launch.
- **Free first.** Selling turns on only after trust metrics are healthy (§4.3).
- Our own profiles are labeled as the store's own. No fake users, reviews or installs.

## 6. Trust and safety (security is the product)

An app that acts across your apps is exactly where malware would hide. Safety is what we sell.

### 6.1 Core rules

- **Recipes are data, never code.** No `eval`, dynamic code or remote scripts.
- **The model never acts.** Models return schema-bound JSON or pick candidate ids. Code acts.
- **Per-recipe permissions**, mapped to the browser's optional permissions. More permissions on update means re-approval.
- **Signing**: only signed recipe versions run (from Phase 1).
- **Review pipeline**: automated checks, then human review where §5.7 requires it.
- **Kill switch** per recipe, and a global switch for all L2 calls.
- **No passwords**: Once never stores passwords, never types into password or payment-card fields, never records them. If a site needs sign-in, the run pauses and asks the user.
- **What left this device**: the ledger shows every cloud call with an exact preview.

### 6.2 Risk classes

| Class | Actions | Rule |
|---|---|---|
| `read` | Navigate, read, wait, assert | Runs freely on declared sites |
| `interact` | Click, type, select, download | Runs on declared sites; highlighted in dry run |
| `commit` | Buy, pay, send, submit, delete, transfer | **Always asks the user first.** Detected from the recipe, the element's name or text, and form submission. Any signal makes it a commit |

### 6.3 Unattended runs and site lock

- Unattended act runs need an explicit per-automation toggle with a warning.
- In unattended runs, `read` and `interact` steps run. A `commit` step pauses and goes to the inbox for approval. Unapproved runs abort after a set time.
- **Site lock**: act steps only run on the recipe's declared sites. If the tab navigates elsewhere, the run stops.

### 6.4 Abuse cases

| Abuse | Defense |
|---|---|
| Recipe that sends page data to an attacker | No network steps outside declared sites; hostile-pattern scan; permission review; L2 previews |
| Recipe that buys or sends without asking | Commit detection at run time, independent of what the recipe declares |
| Spam or mass-posting automations | Content policy; rate limits on `commit` steps; reports; kill switch |
| Heavy scraping of a site | Minimum 15-minute interval (PLAN.md §9.1); per-site rate limits; site terms review |
| Sensitive sites (banking, health, government) | Human review required; act commits possibly not allowed at all in Phase 1 (open question) |
| Fake reviews or fake runs | Verified-run reviews; App Check; anomaly checks |
| Copycat listings | Provenance, near-copy detection, disputes |
| Payout fraud (Phase 2) | KYC, payout holds, refund-pattern review |

## 7. Cloud cost economics and who pays

On-device runs (L0 and L1) cost us nothing per run. Cloud calls (L2) cost money. Most cloud cost should land in **build, configure and heal**, not in regular runs. That is a hypothesis until Phase 1 receipts measure it.

### 7.1 Who pays

| Cloud use | Phase 0 (PLAN.md §2.2) | Phase 1 | Phase 2 and later |
|---|---|---|---|
| Creator build and test | Store pays; 300 calls per creator per day | Store pays within a creator build quota; Trusted and founding creators get more | Free quota, plus creator subscriptions for bigger quotas (§8) |
| Buyer setup | Store pays; 3 calls per install | Store pays, capped per install | Paid listings: the price covers it. Free listings: store-paid cap |
| Heals | Store pays; 3 calls per install per week | Store pays, capped | Same as setup |
| Hard cases during runs | 20 calls per user per day | Small per-user free quota | Paid listings cover their buyers; otherwise per-user quota |
| Cloud-assisted mode (no Nano) | Same per-user quota | Small free quota, clearly labeled | Free quota, then a buyer plan (open question) |

Phase 0 values are hackathon values. Later values are set from measured cost.

### 7.2 Server-enforced budgets (required before Phase 1)

Today, quotas are client-side caps, backed by App Check, auth and a per-user rate limit. **A modified client can bypass the caps.** Before public launch:

- Move all L2 calls behind a **server proxy** (a cloud function). The client never calls the cloud model directly for paid work.
- The proxy checks a **budget ledger** per user, per install, per creator and per listing before each call.
- Hard monthly spend limit for the whole store, with alerts, and the global L2 kill switch.
- On-device (L1) calls stay in the client. They cost nothing.
- Open question: how the proxy fits with client-side hybrid inference in the SDK [VERIFY].

### 7.3 Unit cost estimate (formula, not numbers)

Cloud cost per active install per month ≈
(setup calls × cost per call ÷ expected install lifetime in months)
\+ (heal calls per month × cost per call)
\+ (hard-case and cloud-assisted calls per month × cost per call).

- Every input except cost per call comes from receipts.
- Cost per call depends on model, input size and current pricing [VERIFY].
- A listing's price must cover this cost for its buyers. The listing shows measured setup cost ("Setup uses cloud AI about 2 times").

## 8. Business model

All lines are hypotheses [VERIFY against market norms before pricing].

| Revenue line | How it works | Starts | Depends on |
|---|---|---|---|
| **Sales fee** | 15% of each paid sale (hypothesis) | Phase 2 | Payments provider fees, tax model, creator acceptance |
| **Creator subscriptions** | Bigger build quotas, more test runs, deeper analytics | Phase 2 | Creators hitting the free quota |
| **Team plans** | Seats, private catalog, admin policies, audit log, pooled cloud budget | Phase 3 | Team demand |
| **Cloud-assisted plan** | Buyers without Nano pay for more cloud runs | Open question | Device coverage; cost per call |
| **Server-run API steps** | Priced per run or bundled in team plans | Phase 3 | Connector usage |

Not in the model: ads, selling user data, charging for regular on-device runs.

## 9. Metrics

| Metric | Definition | Why it matters |
|---|---|---|
| **Activation** | Install → configured → first successful run within 24 hours | Shows setup works for real people |
| **Verified runs** | Completed runs with a receipt, per week | Core usage; feeds ranking and reviews |
| **No-model share** | Runs with zero model calls ÷ all runs | The core claim of the product |
| **On-device share** | AI steps answered at L1 ÷ AI steps | Shows Nano carries the judgment work |
| **Cloud calls per 100 runs** | L2 calls ÷ runs × 100 | Drives cost |
| **Setup and heal success** | Successful configures and heals ÷ attempts | Reliability on real sites |
| **Creator retention** | Creators who publish again within 30 days | Supply health |
| **Refund rate** | Refunds ÷ paid sales (Phase 2) | Buyer trust; seller quality |
| **Report rate and time to kill** | Reports per 1,000 installs; time from report to kill switch | Safety |

Targets for each metric are set after the first month of Phase 1 data. Until then, any target is a hypothesis.

## 10. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Browser extension store policy changes or rejection | No distribution | Recipes are data; minimal permissions; clear disclosures; hosted web app fallback [VERIFY policy] |
| Mobile platform policy (accessibility automation, app control) | Phase 4 blocked | Narrow scope per platform; no "all apps" promise |
| Site terms forbid automated access [VERIFY per site] | Takedowns, blocked accounts, legal claims | Site terms review before seeding; user's own session only; rate limits; respect blocks; delist on request |
| Liability for act automations (wrong order, wrong message) | Harm, claims | Commit confirmation; dry run by default; ledger; terms that make the user approve every commit [VERIFY with a lawyer]; insurance [VERIFY] |
| Marketplace cold start | Empty store, no creators | Seed 50–100 recipes; founding creators; free first |
| Nano device coverage is small | Free runs only for some users | Labeled cloud-assisted mode; badge shows which mode; budgets |
| Cloud cost grows faster than revenue | Losses | Server-enforced budgets; measured setup cost on listings; pricing tied to cost |
| Malicious or broken recipes | User harm, trust loss | §6; kill switch; re-tests |
| Copying of paid recipes | Seller income loss | Provenance; near-copy rejection; value in updates and heals |
| Payments, tax and KYC complexity [VERIFY] | Phase 2 delayed or non-compliant | Merchant-of-record option; lawyer and accountant before Phase 2 |
| Sites change often | Heal cost; broken runs | L1 re-locate per run; heal flow; receipts flag breakage |

## 11. Open questions

1. Team size and funding after the hackathon. This sets every date.
2. Which real-site task categories to seed first, and which sites allow automated access [VERIFY].
3. Should act commits on sensitive sites be banned in Phase 1, or allowed with human review?
4. One-time price or monthly price per automation? Or both?
5. Merchant-of-record or payment-facilitator model [VERIFY]?
6. Is 15% the right fee? Should it be lower for Trusted Creators or remixes?
7. Remix royalty cap and how royalties pass along a chain.
8. Who pays for cloud-assisted runs beyond the free quota?
9. How the server proxy fits with the SDK's client-side hybrid inference [VERIFY].
10. Do teams need single sign-on in Phase 3 [VERIFY demand]?
11. Which desktop OS first, and what its accessibility rules allow [VERIFY]?
12. What on-device model support exists on Android, and on how many devices [VERIFY]?
13. Should creators be able to sign versions with their own keys, in addition to the server signature?

## 12. Before Phase 2: professional input

Get written advice on each item before real money moves:

- **Lawyer:** buyer terms, seller terms, privacy policy, takedown process, liability for act automations, site terms risk, remix royalty terms, team contracts.
- **Accountant:** sales tax, VAT and GST on digital goods by buyer country; seller income reporting; our own registrations; how fees and royalties are recorded.
- **Payments provider:** KYC rules, payout countries, chargeback handling, payout holds, fees.
