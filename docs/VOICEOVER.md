# Voice-over for the demo video

What to say, line by line, for the video in [DEMO_SCRIPT.md](DEMO_SCRIPT.md). The beats, their order and their
fallbacks are the same in both files (`pnpm test:docs` checks the beat list). DEMO_SCRIPT.md has the full on-screen
detail, the rules, the recording prerequisites and the checklist.

- **The story is the platform, not one automation.** Once is a store anyone can publish to. A creator builds an
  automation with the cloud once, tests it on Gemini Nano and publishes it with a fee. A buyer buys it (test mode),
  installs it and runs it on their own device. The creator sees the install and the sale. The price alert in beat 4
  is only the proof of how a page-reading automation runs after its one-time setup.
- **Length.** About 360 spoken words. At about 150 words a minute that is about 2:25 of speech, and with the actions
  between lines the cut runs to **2:50**. The hard limit is 2:55. Each beat heading gives its time and word count.
- **How to read it.** Each row is one line. Do the SCREEN action first, then say the SAY line while it is visible. The
  time is where the line starts in the cut. Silence between lines is fine: let the screen speak.
- **Labels.** Words in **bold** are on screen exactly like that (checked against the code on 30 Nov 2026). If the
  screen differs, the product changed: follow the screen and fix this file and DEMO_SCRIPT.md.
- **Numbers.** The VO reads out no numbers (`pnpm test:docs` checks the SAY column). The fee the creator types, the
  Create run summary, prices on the demo pages and the counts in the Creator tab stay on screen without being read out
  or called a result. There is no committed `eval/results/*.json`, so the video says no averages, rates or timings.
- **Money.** Every price action is **Buy · test mode**, and "Test mode: no real money moves." is on screen when the
  creator sets the fee, when the buyer buys and in the Creator tab. Never say "paid", "earned money" or "payout" as if
  money moved. "This is how creators will earn" describes the design, and is said over the test-mode note.
- **Two people.** The creator (**Demo creator 1**) and the buyer (**Demo buyer**) are invented demo accounts in two
  Chrome profiles (DEMO_SCRIPT.md, Recording plan). Say "I'm a creator" and "Now I'm a buyer" as the window changes.
- **Tone.** Plain and calm, as if showing a colleague. Pause for a beat after each level chip appears.

## The short version (15 seconds)

For a teaser or the submission form. 36 words.

| Time | SCREEN | SAY |
|---|---|---|
| 0:00 | The Store tab's **From creators** shelf: listings with their creator, price or Free, and how they run. | "Anyone can build an automation with cloud Gemini once, publish it, and set a fee." |
| 0:05 | **Buy · test mode**, then the bought automation's run marked **On device (Nano)**. | "Buyers install it and run it in their own Chrome, on Gemini Nano or plain code." |
| 0:11 | `firebase-client.ts` with `ONLY_ON_DEVICE` and `ONLY_IN_CLOUD`. | "Firebase AI Logic hybrid inference." |

## The full version (2:50)

### 1. Problem · 0:00–0:15 · 37 words

Caption: The big model builds it once. Your device runs it.

| Time | SCREEN | SAY |
|---|---|---|
| 0:00 | The Once marketing page: "The cloud sets it up once." | "Most AI automations call a big cloud model on every run. That is costly, and your pages leave your computer." |
| 0:08 | Click **Launch the app →**. The **Store** tab opens. | "Once uses the cloud once, to build and set up. After that, your own Chrome runs it." |

### 2. A store anyone can publish to · 0:15–0:29 · 33 words

Caption: Anyone creates. Anyone publishes. Everyone runs it on their own device.

| Time | SCREEN | SAY |
|---|---|---|
| 0:15 | The Store tab's opening line ("Anyone can build an automation here with cloud help and publish it. …") → **Browse creators' automations ↓** → the **From creators** shelf. | "Once is a store. Anyone can create an automation and publish it, free or with a fee they set." |
| 0:23 | Slowly past the rows: "by Demo creator …", the price or Free, **Runs**, **Installs**, then the **Made by Once** heading. | "Everyone else installs it from the store and runs it on their own device." |

### 3. A creator builds, tests on Nano and publishes with a fee · 0:29–1:08 · 80 words

Caption: Built once in the cloud. Tested on Nano. Published with a fee.

| Time | SCREEN | SAY |
|---|---|---|
| 0:29 | The creator profile → **Create with cloud**: the bill description, "Sent to … : only this description." → **Build with cloud** (caption "sped up"). The **Cloud** chip. | "I'm a creator. I describe what I want. Only that description goes to Gemini in the cloud, and it builds the automation once, as checked data, not code." |
| 0:41 | The recipe's steps, each marked **No model** or **On device (Nano)**, and **Recipe JSON (validated)**. The cloud help box stays unticked → **Run on Nano (5 inputs)** (caption "sped up"). Each run **On device (Nano)**, then the summary line. | "Then I test it on Gemini Nano, here on my device, with cloud help switched off." |
| 0:48 | **Publish to the store**: **Title**, **Short description**, **Category**, **Price** → **Set a fee**, a small amount. Hold on "Test mode: no real money moves.", **Test summary attached (counts only)** and "Publishing makes these public: …" → **Publish**. | "I publish it to the store and set my own fee, in test mode. The Nano test summary goes with it, and the server checks the recipe before it goes public." |
| 1:02 | **Published** → **View in store**: the listing, "by Demo creator 1", its price. | "Now anyone can find it." |

### 4. A buyer buys it in test mode and runs it on the device · 1:08–1:58 · 107 words

Caption: Bought in test mode. Set up once. Runs on this device.

| Time | SCREEN | SAY |
|---|---|---|
| 1:08 | The buyer profile. **From creators** → search its title → **View →** → "Test mode: no real money moves." → **Buy · test mode** → **Record test order** → "Test order recorded. No money moved. You can install it now." | "Now I'm a buyer, in another Chrome profile. I find it under From creators and buy it in test mode. No real money moves." |
| 1:18 | **Install** → **My automations**, the card "From the store · by Demo creator 1". Paste a sample bill into **Text to run on** → **Run on Nano** → the result marked **On device (Nano)**. | "I install it, and it runs on my device, on Gemini Nano. The store only gets run counts, never my text." |
| 1:27 | Store → **Made by Once** → **Install →** on Price drop alert → **Install and set up** → "Send this list to Gemini in the cloud?" with the snippets and "This is exactly what will be sent." → **Allow** → the **Cloud** chip, the live test → **Done**. | "Automations that read a page are set up once for each buyer. I see exactly what goes to the cloud before I allow it, and the model only picks the price line." |
| 1:41 | **Run now**: the entry marked **No model**. | "After that, every check is plain code, with no model." |
| 1:46 | **Demo** → **Page layout** → **Version 2**. Reload the demo shop's product tab. **Run now**: **On device (Nano)** with "Nano re-located the price", "healed". **Run now** again: **No model**. | "When the shop changes its page, Gemini Nano looks for the price again, on my device. Code checks every answer, and a wrong pick is never used." |

### 5. The creator sees installs and test-mode sales · 1:58–2:15 · 39 words

Caption: Installs and test-mode sales, counted by the store.

| Time | SCREEN | SAY |
|---|---|---|
| 1:58 | The creator profile → the **Creator** tab → **Refresh**: the new listing's row with **Installs**, **Runs (7 days)**, **Test-mode sales** and **Test-mode gross**, and the line "From the store: …". | "Back as the creator. The Creator tab shows the install, the run and the test-mode sale, all counted by the store's Cloud Functions." |
| 2:08 | Hold on "Test mode: no real money moves." and "No platform fee is set in this version, …". | "This is how creators will earn. For now it's test mode, and no real money moves." |

### 6. Safety · 2:15–2:36 · 39 words

Caption: Every cloud call logged. Nothing irreversible without you.

| Time | SCREEN | SAY |
|---|---|---|
| 2:15 | The buyer profile → **Activity** → tick **Sent to the cloud**. Open the price setup entry's **What was sent to Gemini in the cloud**: the same snippets as the consent. | "Every cloud call is in Activity, word for word, the same text I agreed to." |
| 2:22 | The Once side panel: Reorder from Demo Shop → **Start dry run**. Search, Add to cart and checkout are highlighted on Demo Shop. **Place order** is highlighted, never clicked, and the panel asks first. | "And when an automation works in a web app, the dry run highlights each step, and it always stops and asks before Place order." |

### 7. Close: Firebase AI Logic hybrid inference · 2:36–2:50 · 29 words

Caption: Built on Firebase AI Logic hybrid inference.

| Time | SCREEN | SAY |
|---|---|---|
| 2:36 | A 3 s cut of `packages/ai/src/firebase-client.ts` with `ONLY_ON_DEVICE` and `ONLY_IN_CLOUD` highlighted. | "Built on Firebase AI Logic hybrid inference. Our code picks on-device only or cloud only for every call." |
| 2:44 | The architecture diagram, then the end card. | "Anyone builds it once. Everyone runs it on their own device." |

## If a beat is cut

Use the fallbacks in DEMO_SCRIPT.md for that beat. Give the time to the next beat and keep the total under 2:55.

- **Beat 3, publish refused:** show the refusal (it is honest), then **View in store** on the listing published
  before the take. Replace the 1:02 line with "It's already in the store, under From creators."
- **Beat 4, the price setup fails:** drop the 1:27 to 1:46 lines. Over the bill run, say "Gemini Nano does the
  reading, and plain code checks every answer."
- **Beat 5, the sale is not in the row:** drop the 1:58 line. Say only the 2:08 line, over the test-mode note.
- **Beat 6, the act dry run is cut:** drop the 2:22 line and give its time to beat 7.
