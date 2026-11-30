# Devpost submission (draft)

Text for the #BuildHybridAI 2026 Devpost form, one section per form field. Paste it in as it is. Every `TODO(human)` must
be resolved before submitting. The deadline is 30 Nov 2026, 2:00 PM PT, and we aim to submit by 11:00 AM PT. Run the
`submission-check` skill first. There are no edits after submission.

Rules for this text: no numbers unless they come from a committed `eval/results/*.json` (or a listing's own test
report), no third-party brand names, and no keys or personal data.

---

## Project name

Once

## Elevator pitch (200 characters max)

> Anyone builds a browser automation once with cloud Gemini and publishes it, free or with a fee (test mode). Others run
> it in their own Chrome on Gemini Nano, mostly with no model.

## About the project

### Inspiration

Browser agents call a large model for every click, on every run. That is slow and costs money each time, and every page
you visit goes to the cloud. Most tasks people repeat are the same each time: check a price, reorder the usual items,
turn an email into a ticket. A big model only has to understand the task once. After that, a small model on the device,
or plain code, can repeat it. And the person who works out a good automation should be able to share it with everyone
else, and earn from it.

### What it does

Once is a platform for browser automations: anyone can create one, publish it to the store free or with a fee, and
others get or buy it and run it on their own device. It is the Once app (a web page, and the same app in a Chrome
extension) and the store behind it on Firebase.

- **Create.** A creator describes a task in plain words. Gemini in the cloud drafts a *recipe*. The recipe is data,
  never code: steps, targets such as "the Add to cart button", and checks. The creator tries it on Gemini Nano on
  their own device with sample inputs, and those runs become the recipe's test report.
- **Publish, free or with a fee.** **Publish to the store** sends the recipe, the listing and the test report to a
  Cloud Function. It validates the recipe again, scans it for hostile patterns, checks the minimal permissions and the
  test report, moderates the text (Gemini on the server), and only then makes it public. A creator sets a price once
  selling is unlocked. All sales are in test mode: no money moves, and there are no card fields anywhere.
- **Get or buy.** Anyone browses **From creators** next to the automations **Made by Once**, each saying which model
  runs which part. **Get** a free listing, or **Buy · test mode** for a paid one, which records a test-mode order and
  the right to install.
- **Set up once.** An automation that reads a page is configured once for that person's page. A model (Nano first,
  then the cloud if needed, with consent) only picks candidate ids from an outline of the page. Code turns the picks
  into rules and locators and tests them live.
- **Run.** Every step uses the lowest level that passes its checks. **L0** is plain code with the saved rules and
  locators. **L1** is Gemini Nano on the device, for judgment such as "is this change meaningful?". **L2** is Gemini in
  the cloud, only for hard cases, after showing exactly what will be sent and asking first. Scheduled runs work in the
  background and offline. Anything irreversible, such as placing an order or submitting a form, always asks first.
  Runs of store automations send the store counts only, never the content.
- **Heal.** When a site's layout changes, Nano finds the moved price or button from the page outline so the run still
  finishes, and later runs are back to no model.
- **Creator tab.** The creator sees each listing's status, price, installs, runs, rating and test-mode sales, all
  counted by Cloud Functions.
- **Trust.** Activity shows every step's level, and exactly what left the device. Badges come from each recipe's own
  tests. The repo's results table comes only from real eval files.

### How we built it: Firebase AI Logic

- **Hybrid inference with explicit routing.** One file, `packages/ai/src/firebase-client.ts`, imports `firebase/ai`.
  L1 uses `InferenceMode.ONLY_ON_DEVICE` (Gemini Nano through Chrome's Prompt API) with a JSON `responseConstraint`.
  L2 uses `InferenceMode.ONLY_IN_CLOUD` on the **Gemini Developer API** with `responseSchema`. Our router
  (`packages/ai/src/router.ts`) picks the level for each call, and we never use a `PREFER_*` mode. That way the ledger
  knows which model answered, and nothing leaves the device without consent.
- **Where it is called at runtime:** the builder (plan, draft, fix, test cases, moderation pre-check), configure, heal,
  re-locating moved buttons, and L1 and L2 AI steps. `docs/FIREBASE_AI_LOGIC.md` lists every call site with line
  numbers.
- **Code checks every model answer:** output schema, grounding in the input, ranges, and two answers that must agree.
  For configure and re-locate, models only pick ids, and code builds the selectors.
- **Other Firebase products:** App Check (debug token in development builds), Authentication (anonymous for getting
  free listings, Google for publishing and buying), Firestore (clients can only read), Cloud Functions (every store
  write: publish, installs, run receipts, reviews, test-mode orders, reports, ranking, weekly re-test), Remote Config (models, limits, quotas, kill switch) and Storage (icons).
- **Stack:** TypeScript in a pnpm workspace, React and Vite, Zod schemas, Vitest, Playwright, and the Firebase emulators
  for local development.

### Challenges we ran into

- In the SDK version we use, an `ONLY_ON_DEVICE` request goes to the cloud when Chrome has no Prompt API. We added a
  guard before any SDK call, and we reject replies that didn't come from the device.
- Extension pages can't load the reCAPTCHA script, so App Check runs on a debug token in development builds. The token
  never ships in a production bundle.
- Nano is single-turn, with no tool calling, and has a limited context. That pushed us toward compact page outlines,
  pick-an-id prompts and code verifiers, rather than letting the model act.
- Making scheduled background runs safe: they never perform side effects, and commit steps pause for approval in the
  inbox.

### Accomplishments that we're proud of

- The model never acts. Recipes and bindings are validated data. Commit steps always confirm, and password and card
  fields are never touched.
- A working platform loop in one app: create, test on Nano, publish with a fee, buy in test mode, set up once, run on
  the device, and see installs and test-mode sales, with every store write in a Cloud Function.
- A complete product around it: store, install, configure, dry run, library, activity ledger, inbox, and an advanced
  Studio with recorder, editor, test bench, debugger and publishing.
- Self-healing act automations on our own demo apps, whose layouts can be switched live.

### What we learned

- Using the small model for judgment and to re-locate elements, and the big model to build and configure, keeps most
  runs at no cost and on the device.
- Explicit modes make hybrid inference easy to audit.

### What's next

Sales are test mode today: the store records each test-mode order and shows creators their gross test-mode sales, but
no money moves and no platform fee is taken. Next are real payouts and a platform fee (PRODUCT_PLAN Phase 2), more
platforms beyond Chrome, server-enforced budgets, and more recipe kinds.

## Built with

Firebase AI Logic (Gemini Developer API, hybrid on-device inference), Gemini Nano (Chrome Prompt API), Firebase App
Check, Firebase Authentication, Cloud Firestore, Cloud Functions for Firebase, Firebase Remote Config, Cloud Storage for
Firebase, Firebase Hosting, Chrome Extensions (Manifest V3), TypeScript, React, Vite, Zod, Vitest, Playwright.

## Try it out (links)

- Repository: TODO(human): public GitHub URL. The Apache-2.0 license must show on the repo page.
- Extension zip: TODO(human): GitHub release with `dist-release/once-extension-<version>.zip` from `pnpm build:ext && pnpm release`.
- Web store: TODO(human): hosted URL, or state that the entry is tested locally (see the decision below).
- Demo apps: TODO(human): hosted URL (`/demo/shop`, `/demo/mail`, `/demo/portal`), or `http://localhost:5174/demo/` locally.
- Demo video: TODO(human): public video link, under 3:00 (script in [DEMO_SCRIPT.md](DEMO_SCRIPT.md)).

**TODO(human), decision on hosting.** The build is local-first. Hosting, Firestore, Auth and Remote Config fit the
Spark plan. Deploying Cloud Functions needs the Blaze plan, which is pay-as-you-go with a free monthly allowance. If we
host, set a $5 budget alert first and keep AI Logic on the Gemini Developer API. If we don't host, the testing
instructions below are the local path only.

## Testing instructions

Paste this into the "testing instructions" field. It contains no keys.

1. **Chrome.** Use desktop Chrome 139 or later. For on-device AI, open
   `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, and relaunch. Check
   `chrome://on-device-internals`: the model must be ready. If it is not downloaded yet, press **Prepare Nano** in the
   Once page header (Chrome downloads it only after a click, and it can take a while).
2. **Start it locally** (see `docs/LOCAL.md`): `pnpm i`, then `pnpm emulators` (or
   `firebase emulators:start --project demo-once --only auth,firestore,functions,storage`), and when they are ready
   `pnpm seed`, which publishes the shipped recipes to the local store as invented demo creators. Then `pnpm dev:web`
   and `pnpm demo:serve`, and open `http://localhost:5173/hybrid.html#/app`. The header pills show **Gemini Nano** and
   **Cloud** with their state. Everything you try below runs on our own invented demo pages and accounts.
3. **Price drop alert: set up once, then no model.** Store → **Install** on Price drop alert. The product page URL is
   already filled in with our demo page. Set **Alert me below** to `20` and **Check every N minutes** to `1` →
   **Install and set up**. Setup shows exactly what it would send to Gemini in the cloud. Press **Allow**, or
   **Use Nano instead** to keep it on the device. In My automations, press **Run now**: the entry is marked
   **No model**.
4. **Alert, then heal.** Press **Demo** in the header → Price `18.99` → **Set price** → **Run now**: you get one alert,
   and the next Run now says "already alerted for this drop". Then **Demo** → Page layout → **Version 2** →
   **Run now**: the saved rule fails, Gemini Nano finds the price again (**On device (Nano)**, "healed"), and the run
   after that is **No model** again.
5. **New posts watcher.** Install New posts watcher with **Page URL** `http://localhost:5173/demo-pages/notices` →
   **Install and set up** → Allow. Then **Demo** → Notice board → **Add 2 posts** → **Run now**: the alert lists both
   new posts, each with a link and one line written by Nano on the device.
6. **Private documents on the device.** Install Receipt to expense. On its card choose **Read from** Photo, pick the
   invented receipt photo (`http://localhost:5174/demo/media/receipt-mossgate-cafe.png`, save it first), then
   **Read on Nano**. Check the values beside the photo → **Save expense** → **Download CSV**.
7. **Create and publish with a fee.** Sign in to the store as the demo creator: on the emulators the sign-in asks
   for an email, use `demo-creator-1@example.com` (the seed allows this invented account to sell, on the emulators
   only). The **Create with cloud** tab: keep the sample description → **Build with cloud**. The recipe appears as data,
   not code. **Run on Nano (5 inputs)** tries it on the sample bills. Then **Publish to the store**: a title, a short
   description, a category and a small fee → publish. The server validates and reviews it before it is public.
8. **Buy in test mode, then see the sale.** Open the same page in a second Chrome profile (or sign out) and sign in as
   `demo-buyer@example.com`. Store → **From creators** → the listing you published → **Buy · test mode** ("Test mode: no
   real money moves."). It lands in My automations; paste a bill and run it on Nano. Switch back to the creator and
   open the **Creator** tab: the listing shows the install and one test-mode sale, with the note that no money moves.
9. **What left the device.** Activity → tick **Sent to the cloud**. Only setup and build entries remain, each with
   "What was sent to Gemini in the cloud", word for word.
10. **Background runs and act tasks (Once extension).** Run `pnpm build:ext:dev`, open `chrome://extensions`, turn on
   Developer mode, choose **Load unpacked** and pick `.build/ext-dev`. (With the unzipped release zip instead, open the
   page as `hybrid.html?ext=<its id from chrome://extensions>#/app`, so the page finds it.) In My automations,
   **Move to the Once extension** → accept in the extension: the watch keeps running from the side panel with the tab
   closed. Install Reorder from Demo Shop → **Open in the Once side panel** → **Allow and continue** → type items →
   **Continue** → **Start dry run**. It highlights each step on Demo Shop and stops at Place order, never clicking it.
11. **Machines without Nano, or without cloud.** With the flag off, or on unsupported hardware, steps that need a model
    use the cloud, and only after a consent step that shows exactly what will be sent. The ledger marks them **Cloud**,
    and quotas apply. Without a Firebase web config, the Cloud pill says **Not available** with the reason, setup
    falls back to Nano, and nothing crashes.

TODO(human): if we host, replace the local commands in steps 2 and 10 with the hosted Once page URL and the release zip.
Cloud steps need a Firebase web config in the build (ours for a hosted build, or the tester's own in `.env.local`).
Without one, L2 is unavailable by design.

TODO(human): App Check enforcement for Firebase AI Logic is turned on in the console. Take a screenshot of it for the
submission-check evidence.

## Screenshots (6–8)

TODO(human): capture these in a clean Chrome profile, with no bookmarks bar, no other extensions visible and no
third-party sites. Save them to `docs/images/screens/` and upload them to the gallery. Use the side panel at a readable
width.

1. The Once app's Store tab: **Made by Once** and **From creators**, each card with its creator, price and model line.
2. Create: the built recipe with **Recipe JSON (validated)** and the **Run on Nano** results.
3. **Publish to the store**: the form with a fee and "Test mode: no real money moves."
4. A creator's listing with **Buy · test mode**.
5. The **Creator** tab: installs, test-mode sales and gross, with the fee note.
6. Setup: the consent dialog showing exactly what will be sent.
7. Heal: the layout switched to v2, and the run marked **On device (Nano)**, "healed".
8. Dry run on Demo Shop with highlights, stopped at "Place order". The README eval table replaces one of these once a
   real results file is committed.

## Disclosures

### AI coding assistants

The team used **Claude Code** (Anthropic's AI coding assistant) throughout: to plan (PLAN, HLD, LLD, TASKS and TESTING
docs), to write code and tests, to review, and to draft these docs. Several sessions ran in parallel, one task card each.
A human reviews every diff in the safety-critical paths: the spec and validator, the router and verifier, the rule
engine and act steps, risk and permissions, configure, and the Firestore and Storage rules. The README also discloses
this.

### Pre-existing code

None. The repository starts with the workspace scaffold on 28 Nov 2026. Open-source dependencies are installed from
npm under their own licenses (see `package.json` files and `pnpm-lock.yaml`). TODO(human): confirm that no team member
reused earlier code of their own. If someone did, list it here.

### Built during the hackathon

From `git log --since=2026-11-26`. Times are IST. TODO(human): refresh this list from `git log` at code freeze.

- **26–27 Nov:** read the rules, chose the idea, and wrote the plan and design docs (committed with the scaffold).
- **28 Nov:** workspace scaffold (pnpm workspace, lint, CI, secret and brand scans, release zipper). Build wave 1: the
  recipe spec and validator, the AI package (clients, router, verifier, prompts, quotas, consent), the store client,
  the UI kit, the demo apps, Firestore and Storage rules, core Cloud Functions, the web store and parts of the Studio.
  We verified the cloud path with only an App Check debug token, set the model defaults, and declared on-device
  languages. Hybrid demo page: build an automation once with cloud Gemini, then run it on Gemini Nano.
- **29 Nov:** the Once app page (a store of ready automations, cloud setup, scheduled no-model and Nano runs, the
  activity ledger). A design pass and the marketing site. Build wave 2. We recovered edits lost in a build-tool cleanup
  (hybrid mode, the full consent preview). The App Check debug token is kept out of production bundles. E2E work.
  Reading pages through the extension in the person's own Chrome with per-site permission, and a fixed development
  extension id. Price reader and review fixes.
- **29–30 Nov:** TODO(human): the remaining units (runtime, builder, configure, extension pages, recipes, E2E, eval,
  docs) as they land in `git log`.

### Data and brands

All demo sites (Demo Shop, Demo Mail, Demo Portal), names, bills, emails and receipts are invented. No third-party
brands or logos appear in the product, the demo apps or the video (`pnpm check:brands`).
