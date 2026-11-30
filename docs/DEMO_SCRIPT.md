# Demo video script (F9)

The target length is **2:50**. The hard limit is 2:55, because judges only watch the first three minutes.
Record in English on the team's dev machine, with real Gemini Nano and real cloud Gemini (hybrid mode, see
[LOCAL.md](LOCAL.md)). Add English subtitles. Upload it as a public YouTube video and put the link in
[SUBMISSION.md](SUBMISSION.md).

**What to say is in [VOICEOVER.md](VOICEOVER.md)**, line by line, with a time, a word count per beat and the on-screen
action for each line, and a 15-second short version. This file has the beats, the rules, the recording prerequisites,
the two personas, the checklist and the fallbacks. Both files have the same 7 beats in the same order, and the beat
times below match VOICEOVER.md (`pnpm test:docs` checks the beat list and that the VO says no numbers). The exact
clicks for silent clips are in `.build/demo/CLIPS.md` (local, git-ignored).

**The story is the platform, not one automation.** Once is a store where anyone can create an automation and publish
it, free or with a fee they set, and everyone else installs it and runs it on their own device:

1. **Problem:** automations that call a big cloud model on every run are costly and send your pages away.
2. **The store:** anyone publishes, others install (**From creators**, next to **Made by Once**).
3. **A creator:** describes it → the cloud builds it once (the description is all that is sent) → tested on Gemini
   Nano on this device → **Publish to the store** with a fee, in test mode.
4. **A buyer:** finds it under **From creators** → **Buy · test mode** → **Install** → runs it on Gemini Nano. Then the
   proof of how a page-reading automation runs: the one-time cloud setup with consent, **No model** on regular checks,
   Gemini Nano when the demo shop's page changes.
5. **The creator's tab:** installs, runs and test-mode sales, counted by Cloud Functions.
6. **Safety:** every cloud call in Activity word for word; the act dry run stops before **Place order**.
7. **Close:** Firebase AI Logic hybrid inference, `ONLY_ON_DEVICE` / `ONLY_IN_CLOUD`.

The video shows the **Once page** at **`http://127.0.0.1:5173/hybrid.html#/app`** in two Chrome profiles (the creator
and the buyer, see Recording plan), the local store on the Firebase emulators, and the **Once extension** for the act
dry run. Everything on screen is our own: the Once page, the demo pages it serves at `127.0.0.1:5173/demo-pages/*`, the
demo apps (Demo Shop, Demo Mail, Demo Portal) at `localhost:5174`, and invented demo accounts. Every claim in the
voice-over must be visible on screen at the same moment.

Button and label names are written exactly as the product shows them (checked against the code on 30 Nov 2026). If
one differs on screen, the product changed: follow the screen and fix this file and VOICEOVER.md.

## Readiness (30 Nov 2026)

The platform flow in the Once app (publish from Create, **From creators**, **Buy · test mode**, the **Creator** tab) is
built and tested in unit tests, and the pieces under it (publish, test-mode orders, installs and run receipts in Cloud
Functions) pass their emulator tests and E2E specs. **The whole two-person take is not rehearsed yet.** The price setup
and heal were rehearsed on 30 Nov. The act dry run was not rehearsed with real models.

| Beat | State | If the take fails |
|---|---|---|
| 1, 2, 7 | On the Once page. Beat 2 needs the freshly seeded store. | See each beat. |
| 3 Creator publishes | Not rehearsed. Needs Demo creator 1 with selling on (see Prerequisites). | Show the refusal, then use the listing published before the take. |
| 4 Buyer | The buy is not rehearsed; the price setup and heal were. | Drop the price setup lines (see the beat). |
| 5 Creator tab | Not rehearsed. Reads only store counts. | Say only the test-mode line. Never claim a sale that is not on screen. |
| 6 Safety | Activity rehearsed. The act dry run is in the extension, not rehearsed with real models. | Cut the dry run. Give its time to beat 7. |
| Eval slot | There is no committed `eval/results/*.json`. | The video shows **no measured numbers** (see Rules). |

## Rules while recording

- **Numbers.** Say or caption a number only if it comes from a committed `eval/results/*.json`, or from a listing's own
  test report, with the file name on screen. Live product UI (the fee the creator types, prices on the demo pages, the
  Create run summary, the counts and gross in the Creator tab, Activity counts) may be visible on screen, but the VO and
  captions never read it out or call it a result.
- **Money is test mode only.** The fee is set under "Test mode: no real money moves.", the buy is **Buy · test mode**
  then **Record test order**, and the Creator tab shows "Test mode: no real money moves." with "No platform fee is set
  in this version, and no money moves (test mode). Real payouts come later." There are no card or payment fields
  anywhere; never type card-like data into any field. Never say or caption "paid", "payout" or "earned money" as if
  money moved. The Creator tab shows gross test-mode sales because no platform fee is defined.
- **Store numbers are real counts.** Record on freshly started emulators with only `pnpm seed` data (see
  Prerequisites), so no leftover test listing, order or install shows up as if it were the demo's.
- **Demo data only.** The price beats use only the demo shop's product page on the Once page server,
  `127.0.0.1:5173/demo-pages/product`, which follows the Demo sheet. The Demo Shop app's kettle at `:5174` has a fixed
  price (`apps/demo-apps/src/data/shop.ts`), so it appears only in the act dry run. The accounts are the invented
  **Demo creator 1** and **Demo buyer**.
- **No third-party brands.** Never open a real store, news, jobs or mail site. Nothing branded may show anywhere: tabs,
  bookmarks, extension icons, notifications, the dock or the menu bar.
- **No secrets.** Don't show `.env.local`, the Firebase console, the App Check debug token or a terminal.
- **Real models.** Don't use the fake-AI test build or the page's simulated mode. The status pills must read
  **Gemini Nano (on device)** Ready and **Cloud AI** Configured. The seeded listings carry labelled "fake AI (local)"
  test reports: don't hold on those badges or call them results.
- **Level chips.** They are the proof. Hold each one on screen for at least a second: **No model** (L0),
  **On device (Nano)** (L1), **Cloud** (L2).

## Prerequisites for recording

- **Fresh store.** Stop the running Firebase emulators (only that process, by PID), start them again without
  `--import`, as `./node_modules/.bin/firebase emulators:start --project demo-once --only auth,firestore,functions,storage`
  (or `pnpm emulators`), wait for "All emulators ready", then run `pnpm seed` once. Start them without
  `GEMINI_API_KEY` unless you want real server-side moderation for this one session ([LOCAL.md](LOCAL.md)). The seed
  publishes the shipped recipes through the real `publishRecipe` function as **Demo creator 1–3** and lets those three
  accounts sell on the emulators only (marked `demoSeller`, not earned by verified runs).
- **Seller grant, labelled.** Publishing with a fee needs `sellerEligible`, which normally comes only after one of the
  creator's free listings has enough verified runs. Before recording, open the **Creator** tab as Demo creator 1: it
  must read "Selling is on: you can set a price when you publish." If it shows "Selling unlocks after …" instead, run
  `pnpm seed` again. The publish dialog's **Let this account sell (local demo only)** does the same emulator-only grant
  and then says "Selling is on for this account: granted for the local demo, not earned by verified runs." Use it off
  camera only.
- **A listing published before the take** (the beat 3 fallback): as Demo creator 1, build one automation in Create with
  a different description, run it on Nano and publish it with a fee, off camera, so **From creators** has one if the
  live publish fails.

## The two personas

| Persona | Account (invented) | Chrome profile | Does |
|---|---|---|---|
| Creator | **Demo creator 1**: email `demo-creator-1@example.com` | The creator profile | Beats 3 and 5: build, test, publish with a fee, read the Creator tab |
| Buyer | **Demo buyer**: email `demo-buyer@example.com` | A fresh buyer profile | Beats 2, 4 and 6: browse, buy in test mode, install, run, price setup, Activity, act dry run |

- **Sign in.** On the emulators, **Sign in with Google** (in Create, the Creator tab or a paid listing) opens **Sign in
  (local)**: type the **Email**, and in **Display name (optional, shown on your listings)** type the persona's name
  exactly (**Demo creator 1** or **Demo buyer**), then **Sign in with local Google**. Type the name every time: the
  auth emulator replaces the account's display name with what this sign-in sends. The creator's email signs in to the
  seeded Demo creator 1 account (same email, verified), so its listings and seller grant are there.
- **A creator can't buy their own listing**, so the buyer must be the other account.
- **Switching personas.** Best: two Chrome profiles, one per persona (Recording plan), so My automations, Activity and
  the sign-in stay apart and the switch is just the other window. If a second profile is not possible: **Sign out**
  (next to "Signed in as …" in the Creator tab or Create) and sign in as the other persona. My automations and Activity
  are saved in the browser, not the account, so they are shared in one profile: record the creator's beats, clear the
  Once data on `127.0.0.1:5173` (checklist), then record the buyer's beats.

## Recording plan

- **Two Chrome profiles.** The **creator profile** and a fresh **buyer profile** (profile menu → Add → continue
  without an account), both on **`http://127.0.0.1:5173/hybrid.html#/app`**. Chrome keeps saved data and the store
  sign-in per profile. The Nano flag in `chrome://flags` applies to every profile, and the model is shared, so it stays
  ready. Load only the Once extension, in the buyer profile, for the dry run in beat 6.
- **Record on `127.0.0.1`, not `localhost`.** `127.0.0.1:5173` starts with its own empty Once storage, apart from the
  everyday testing data on `localhost:5173`. Clear only `127.0.0.1:5173` between takes. The act dry run is the one
  exception: its recipe may act only on `http://localhost:5174/demo/shop`, which holds only demo data.
- **Order of the take.** Beat 1 and 2 in the buyer profile, beat 3 in the creator profile, beat 4 in the buyer profile,
  beat 5 in the creator profile, beat 6 in the buyer profile. The edit follows the same order, so no cut moves time.
- **Drive the demo pages with the Demo sheet.** The **Demo** button in the Once page header: **Product page**
  (**Price** → **Set price**, **In stock**, **Page layout** Version 1 / Version 2) and **Reset demo pages**.
- **Sped-up and cut waits.** Nano and cloud waits may be sped up or cut in the edit, but only with a visible caption
  "sped up" for as long as the shortened part is on screen. Never cut out a failure and keep the take: a failed run is
  shown honestly, or the take is redone.
- **Countdown timing.** Install the Price drop alert with **Check every N minutes** set to `1`, and press **Run now**
  right after each Demo sheet change, so an automatic check never lands in the middle of a beat.
- **No real-site traces on screen.** Check that My automations and Activity hold no entries from earlier sessions in
  either profile, that the extension's site access shows only local sites, and that address-bar suggestions come only
  from `127.0.0.1` and `localhost`. Clear old Chrome notifications first. Never show `.build/` files.

## Before recording (checklist)

Servers and builds:

- [ ] `.env.local` has the real Firebase web config and an App Check debug token (hybrid mode, [LOCAL.md](LOCAL.md)).
- [ ] The Once page and its demo pages on `http://127.0.0.1:5173`: start it as
      `pnpm --filter @once/web exec vite --port 5173 --strictPort --host 127.0.0.1` (plain `pnpm dev:web` listens on
      `localhost` only).
- [ ] In a rehearsal on `127.0.0.1`, one cloud setup and one cloud build go through. If the Firebase browser key has
      website restrictions, they must include `http://127.0.0.1:5173/*`.
- [ ] `pnpm demo:serve`: Demo Shop, Demo Mail and Demo Portal on `http://localhost:5174/demo/`.
- [ ] Fresh emulators and `pnpm seed`, as in Prerequisites. **From creators** lists only the seeded listings (by Demo
      creator 1–3), plus the fallback listing.
- [ ] `pnpm build:ext:dev`, then reload (or load unpacked) the `ext-dev` folder in `chrome://extensions` in the buyer
      profile.

Chrome:

- [ ] **Once storage cleared on `127.0.0.1:5173`** in both profiles (DevTools → Application → Storage → Clear site
      data), then sign in again (this also signs out).
- [ ] Creator profile signed in as **Demo creator 1**; the **Creator** tab says "Selling is on: you can set a price
      when you publish."
- [ ] Buyer profile signed in as **Demo buyer** (sign in from any paid listing, or the Creator tab).
- [ ] **Demo apps only**: only the tabs the script uses: the Once page in each profile, the product page
      (`127.0.0.1:5173/demo-pages/product`) in the buyer profile, Demo Shop (`localhost:5174/demo/shop`).
- [ ] Default avatars, no bookmarks bar (Cmd+Shift+B), no other extension icon visible, only the Once extension pinned.
- [ ] The display at 1920×1080 and each Chrome window maximized.
- [ ] **Demo pages reset**: **Demo** → **Reset demo pages**. The product page shows $24.99, In stock, Version 1. On
      `localhost:5174/demo/control`: layout v1, then **Reset demo data**.
- [ ] **Nano warm**: `chrome://on-device-internals` shows the model ready, and one Nano run has just passed off camera.
- [ ] The **Cloud AI** pill says **Configured**.
- [ ] Rehearse the whole take once, then re-seed fresh emulators, clear storage, sign in again and reset the demo
      pages.

## Script

About 360 words of VO ([VOICEOVER.md](VOICEOVER.md)), which leaves room for the on-screen actions. Captions are short
on-screen text.

### 1. Problem (0:00–0:15)

- **On screen:** the buyer profile on `127.0.0.1:5173/hybrid.html`: the marketing page ("The cloud sets it up once."),
  then **Launch the app →** and the **Store** tab.
- **Caption:** The big model builds it once. Your device runs it.
- **VO:** "Most AI automations call a big cloud model on every run. That is costly, and your pages leave your computer.
  Once uses the cloud once, to build and set up. After that, your own Chrome runs it."
- **Fallback:** none needed. If the page animation stutters, start on the app.

### 2. A store anyone can publish to (0:15–0:29)

- **On screen:** the Store tab's opening line ("Anyone can build an automation here with cloud help and publish it.
  Everyone else gets it from the store and runs it on their own device, … Creators can set a fee (test mode in this
  version: no real money moves).") → **Browse creators' automations ↓** → **From creators**: each row shows its kind,
  title, "by Demo creator … · Category", **Price** (an amount or Free), **Runs**, **Rating**, **Installs** and **View →**.
  Then the **Made by Once** heading and its rows, each "Made by Once".
- **Caption:** Anyone creates. Anyone publishes. Everyone runs it on their own device.
- **VO:** "Once is a store. Anyone can create an automation and publish it, free or with a fee they set. Everyone else
  installs it from the store and runs it on their own device."
- **Fallback:** if a pill isn't ready, stop and fix it. If **From creators** says "The store is not connected here." or
  is empty, the emulators are down or not seeded: fix it before recording.

### 3. A creator builds, tests on Nano and publishes with a fee (0:29–1:08)

- **On screen:** the creator profile, signed in as Demo creator 1. **Create with cloud** → the card "Build it with
  Gemini in the cloud, once": the default bill description under **What should the automation do?** and "Sent to … :
  only this description." → **Build with cloud** (pressing it is the consent; sped up, captioned). The **Cloud** chip.
  The recipe: its steps, each marked **No model** or **On device (Nano)**, and **Recipe JSON (validated)**. In "Try it
  on Gemini Nano, on this device" the **Allow cloud help if Nano's answer fails the checks twice** box stays unticked →
  **Run on Nano (5 inputs)**: each run **On device (Nano)** (sped up). The summary line is visible but not read out.
  Then **Publish to the store**: **Title** (for example "Bill due date reader"), **Short description**, **Category**
  (keep what the recipe chose, usually Money), **Price** → **Set a fee** → a small amount in **Fee in US dollars (up to
  $1,000)**. Hold on "Test mode: no real money moves.", **Test summary attached (counts only)** and "Publishing makes
  these public: title, description, category, price, your display name, the recipe's steps and instructions, and this
  test summary (counts only). Your test inputs and Nano's answers stay on this device. …" → **Publish** →
  **Published** ("… is in the store. Anyone can find it and run it on their own device.") → **View in store**: the
  listing, "by Demo creator 1 · transform · money", its price.
- **Caption:** Built once in the cloud. Tested on Nano. Published with a fee.
- **VO:** "I'm a creator. I describe what I want. Only that description goes to Gemini in the cloud, and it builds the
  automation once, as checked data, not code. Then I test it on Gemini Nano, here on my device, with cloud help
  switched off. I publish it to the store and set my own fee, in test mode. The Nano test summary goes with it, and
  the server checks the recipe before it goes public. Now anyone can find it."
- **Before pressing Publish:** check the `id` in **Recipe JSON (validated)**. If it is the id of a seeded listing (for
  example `bill-to-calendar`, also Demo creator 1's), publishing would add a version to that listing instead of a new
  one: press **Build with cloud** again.
- **Fallback:** if the build fails validation, press **Build with cloud** again once. If publishing is refused (for
  example the Nano runs did not pass enough checks), the dialog shows the reason and the next step: show it, then
  **View in store** on the listing published before the take, with the fallback line in VOICEOVER.md.

### 4. A buyer buys it in test mode and runs it on the device (1:08–1:58)

- **On screen:** the buyer profile, signed in as Demo buyer. Store → **From creators** → type a word of the title in
  **Search creators' automations** → **Search** (or **Category** → Money) → **View →** on the creator's listing: "by
  Demo creator 1", **Where it runs** "Shown once you own it.", and "Test mode: no real money moves." → **Buy · test
  mode** → the dialog "Buy … in test mode?" ("A … test order is recorded. No money moves.") → **Record test order** →
  "Test order recorded. No money moved. You can install it now." and **Where it runs** now "Runs on this page with
  Gemini Nano" → **Install** → the toast "Added … by Demo
  creator 1 to My automations." and its card in **My automations**, "From the store · by Demo creator 1". Paste one
  sample bill into **Text to run on** → **Run on Nano** → the result marked **On device (Nano)**.
  Then the one-time setup, on a page-reading automation: Store → **Made by Once** → **Install →** on Price drop alert:
  **Product page URL** is filled in with the demo shop page, **Alert me below** `20`, **Check every N minutes** `1` →
  **Install and set up** → "Send this list to Gemini in the cloud?" with the snippets and "This is exactly what will be
  sent. Nothing else from the page leaves your computer." → **Allow** → the **Cloud** chip: Gemini picks the price line,
  code builds the rule and tests it live → **Done**. **Run now**: **No model**. **Demo** → **Page layout** → **Version
  2** → reload the product tab → **Run now**: **On device (Nano)** with "price rule failed", "Nano re-located the
  price", "healed". **Run now** again: **No model**.
- **Caption:** Bought in test mode. Set up once. Runs on this device.
- **VO:** "Now I'm a buyer, in another Chrome profile. I find it under From creators and buy it in test mode. No real
  money moves. I install it, and it runs on my device, on Gemini Nano. The store only gets run counts, never my text.
  Automations that read a page are set up once for each buyer. I see exactly what goes to the cloud before I allow it,
  and the model only picks the price line. After that, every check is plain code, with no model. When the shop changes
  its page, Gemini Nano finds the price again, on my device, and code checks its answer."
- **Why a price alert for the setup:** the creator's bill automation reads pasted text, so it needs no setup. The
  one-time cloud setup and the heal are shown on a page-reading automation from **Made by Once**. Don't say the bought
  automation was set up by the cloud. A bought watch or act listing would open in the Once extension instead
  (**Install in the Once extension**), which this take does not show.
- **Fallback (price setup fails):** retry once; if the cloud is down, drop those lines and say the fallback line in
  VOICEOVER.md over the bill run.

### 5. The creator sees installs and test-mode sales (1:58–2:15)

- **On screen:** the creator profile → the **Creator** tab → **Refresh**: the new listing's row with **Status**
  published, **Price**, **Installs**, **Runs (7 days)**, **Rating**, **Test-mode sales**, **Test-mode gross** and
  **View in store**, and the line "From the store: … gross (test mode)". The seeded listings of Demo creator 1 are in
  the table too: hold on the new row. Then "Test mode: no real money moves." with "No platform fee is set in this
  version, and no money moves (test mode). Real payouts come later."
- **Caption:** Installs and test-mode sales, counted by the store.
- **VO:** "Back as the creator. The Creator tab shows the install, the run and the test-mode sale, all counted by the
  store's Cloud Functions. This is how creators will earn. For now it's test mode, and no real money moves."
- **Fallback:** if the row doesn't show the buyer's install or sale after **Refresh**, don't say the first line (see
  VOICEOVER.md).

### 6. Safety (2:15–2:36)

- **On screen:** the buyer profile → **Activity** → tick **Sent to the cloud**: only the price setup entry remains.
  Open its **What was sent to Gemini in the cloud**: the same text as the consent in beat 4. Then the Once side panel:
  Reorder from Demo Shop (installed from **Made by Once**, then **Open in the Once side panel** on its card) →
  **Allow and continue** → items → **Continue** → **Start dry run**: search, Add to cart and checkout are highlighted on
  Demo Shop. It stops at **Place order**: highlighted, never clicked, and the panel asks first.
- **Caption:** Every cloud call logged. Nothing irreversible without you.
- **VO:** "Every cloud call is in Activity, word for word, the same text I agreed to. And when an automation works in a
  web app, the dry run highlights each step, and it always stops and asks before Place order."
- **Fallback:** cut the dry run and its VO sentence, and give its time to beat 7.

### 7. Close: Firebase AI Logic hybrid inference (2:36–2:50)

- **On screen:** a 3 s cut of [firebase-client.ts](../packages/ai/src/firebase-client.ts) showing `ONLY_ON_DEVICE`,
  `ONLY_IN_CLOUD` and the `inferenceSource` check, then [the architecture diagram](images/architecture.svg) and the end
  card. An `[EVAL]` shot (the README table with its file name visible) only if an eval file is committed first;
  otherwise none.
- **Caption:** Built on Firebase AI Logic hybrid inference.
- **VO:** "Built on Firebase AI Logic hybrid inference. Our code picks on-device only or cloud only for every call.
  Anyone builds it once. Everyone runs it on their own device."

### How the beats map to the judging

- **Technical implementation:** explicit routing and consent with the exact text (beats 3, 4, 6, 7), code checks on
  model output and on publish (3, 4), store writes only through Cloud Functions (3, 4, 5).
- **Design:** one app for creating, publishing, buying, running and tracking sales (2–5).
- **Potential impact:** anyone can build and sell, and buyers run it at no model cost on their own device (2–5).
- **Quality of the idea:** a store that creates its own supply; built once, run on the device, healed on the device
  (3, 4).

## Claims and where they are shown

| Claim in the VO | Shown by | Code |
|---|---|---|
| Anyone can publish, free or with a fee; others install it | The Store tab's opening line, **From creators** and **Made by Once** | [StoreTab.tsx](../apps/web/src/hybrid/components/StoreTab.tsx), [CreatorsShelf.tsx](../apps/web/src/hybrid/components/CreatorsShelf.tsx), [reads.ts](../packages/store-client/src/reads.ts) |
| Only the description goes to the cloud; it builds once, as checked data | "Sent to … : only this description.", the recipe view and **Recipe JSON (validated)** | [CreateTab.tsx](../apps/web/src/hybrid/components/CreateTab.tsx), [engine.ts](../apps/web/src/hybrid/engine.ts) |
| Tested on Gemini Nano with cloud help off | **Run on Nano (5 inputs)**, each run **On device (Nano)** | [engine.ts](../apps/web/src/hybrid/engine.ts), [report.ts](../apps/web/src/hybrid/store/report.ts) |
| I set my own fee, in test mode; the Nano test summary goes with it; the server checks the recipe | The publish dialog, then the listing under **From creators** | [PublishDialog.tsx](../apps/web/src/hybrid/components/PublishDialog.tsx), [publish.ts](../apps/functions/src/publish.ts), [moderation.ts](../apps/functions/src/moderation.ts), [callables.ts](../packages/store-client/src/callables.ts) |
| Bought in test mode, no real money moves | **Buy · test mode**, **Record test order** and "Test mode: no real money moves." | [ListingDialog.tsx](../apps/web/src/hybrid/components/ListingDialog.tsx), [orders.ts](../apps/functions/src/orders.ts), [install.ts](../apps/functions/src/install.ts) |
| It runs on my device; the store only gets run counts | The **On device (Nano)** result | [placement.ts](../apps/web/src/hybrid/store/placement.ts), [receipt.ts](../apps/web/src/hybrid/store/receipt.ts), [receipts.ts](../apps/functions/src/receipts.ts) |
| Set up once; I see exactly what goes to the cloud; the model only picks the price line | The setup consent step, the Cloud chip, the live test | [SetupDialog.tsx](../apps/web/src/hybrid/components/SetupDialog.tsx), [CloudConsent.tsx](../apps/web/src/hybrid/components/CloudConsent.tsx), [configure-price.ts](../apps/web/src/hybrid/configure-price.ts), [candidates.ts](../apps/web/src/hybrid/candidates.ts) |
| Every check after that is plain code | Entries marked **No model** | [runs.ts](../apps/web/src/hybrid/runs.ts) (`runPriceCheck`) |
| Nano finds the price again, on the device, and code checks it | The **On device (Nano)** entry with "healed", then **No model** | [runs.ts](../apps/web/src/hybrid/runs.ts), [candidates.ts](../apps/web/src/hybrid/candidates.ts) |
| The Creator tab shows the install, the run and the test-mode sale, counted by Cloud Functions | The **Creator** tab row and the "From the store: …" line | [CreatorTab.tsx](../apps/web/src/hybrid/components/CreatorTab.tsx), [creator.ts](../packages/store-client/src/creator.ts), [install.ts](../apps/functions/src/install.ts), [orders.ts](../apps/functions/src/orders.ts), [receipts.ts](../apps/functions/src/receipts.ts) |
| For now it's test mode, and no real money moves | The test-mode note in the **Creator** tab | [creator.ts](../packages/store-client/src/creator.ts) (`SALES_NOTE`), [PRODUCT_PLAN.md](../PRODUCT_PLAN.md) |
| Every cloud call is in Activity, word for word | **Sent to the cloud** and **What was sent to Gemini in the cloud** | [SentCalls.tsx](../apps/web/src/hybrid/components/SentCalls.tsx), [ActivityTab.tsx](../apps/web/src/hybrid/components/ActivityTab.tsx) |
| Always stops and asks before Place order | The dry run in the side panel | [handoff.ts](../apps/web/src/hybrid/items/act/handoff.ts), [tasks.ts](../apps/web/src/hybrid/items/act/tasks.ts), [risk-runtime.ts](../packages/runtime/src/act/risk-runtime.ts) |
| Our code picks on-device only or cloud only for every call | The firebase-client.ts cut | [firebase-client.ts](../packages/ai/src/firebase-client.ts), [FIREBASE_AI_LOGIC.md](FIREBASE_AI_LOGIC.md) |

## After recording

- [ ] The duration is under 2:55. Check it in the export, not the editor.
- [ ] No measured number is said or captioned, unless it matches a committed eval file named on screen.
- [ ] Every price action on screen says test mode; no card or payment field appears.
- [ ] Every sped-up or cut wait carries its caption.
- [ ] Scrub the video frame by frame for brands and real-site traces: tabs, the address bar and its suggestions,
      notifications, the side panel's list, the dock and the menu bar.
- [ ] No secret is visible: `.env.local`, the debug token, the Firebase console.
- [ ] The subtitles match the VO in [VOICEOVER.md](VOICEOVER.md), including any fallback lines used.
- [ ] Upload it as public, titled "Once: anyone builds it once, everyone runs it on their device (#BuildHybridAI)", and
      put the link in [SUBMISSION.md](SUBMISSION.md).
- [ ] TODO(human): record, edit and upload. A script can't do this part.

## Appendix: demo data

All of it is invented. URLs use the recording origin `127.0.0.1:5173`. The full per-beat sheet is
`.build/demo/DATA.md`, which is local and git-ignored.

| Beat | Data | Clicks |
|---|---|---|
| Accounts | `demo-creator-1@example.com` (Demo creator 1, selling on through the seed, emulators only), `demo-buyer@example.com` (Demo buyer) | **Sign in with Google** → **Sign in (local)**: Email and Display name → **Sign in with local Google**, one per profile |
| Creator build | The Create tab's default bill description and its five sample bills | **Build with cloud** → **Run on Nano (5 inputs)** → **Publish to the store** with **Set a fee** → **Publish** → **View in store** |
| Buyer purchase and run | The creator's listing; one of the same invented sample bills | **From creators** → **Search** → **View →** → **Buy · test mode** → **Record test order** → **Install** → paste → **Run on Nano** |
| Price setup and heal | `http://127.0.0.1:5173/demo-pages/product` (kettle, $24.99) | Install Price drop alert (below 20, every 1) → **Allow** → **Run now** (No model) → **Demo** → **Page layout** Version 2 → reload → **Run now** (Nano, healed) → **Run now** (No model) |
| Creator tab | The new listing's row | **Creator** → **Refresh** |
| Act | `http://localhost:5174/demo/shop` | **Open in the Once side panel** → **Start dry run** → stops at Place order |
