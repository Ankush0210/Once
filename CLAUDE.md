# CLAUDE.md

## Code style

<!-- The original top section of this file (a minimal-code style guide) was lost when the project moved machines. Restore it here if you have a copy. The rules below keep its intent. -->

- Write the least code that fully solves the task. No speculative abstractions, no unused options, no dead code.
- Prefer plain functions and data over classes and frameworks. Small modules with clear interfaces.
- Comments explain why, not what.

Never cut: validation at trust boundaries, error handling that prevents data loss, security, accessibility, the calibration real hardware needs, anything the user asked for.

---

# Project: Once (working name)

A store for automations, where you can also build them. A person makes an automation with the big cloud model's help. The big model configures it once per user. Regular runs use no model (L0 code), the small on-device model (L1 Gemini Nano), or the cloud only when needed (L2), all through **Firebase AI Logic hybrid inference**. It's a Chrome extension (MV3) plus a web store. Entry for #BuildHybridAI 2026.

**Deadline: 30 Nov 2026, 2:00 PM PT. Code freeze 9:00 AM PT (10:30 PM IST), submit by 11:00 AM PT.** **No scope cuts** (team decision). When behind, add parallel sessions; don't drop features. Never trade away the verifier, the ledger, safety checks or tests.

## Read first
- `PLAN.md`: what we build and why, scope, schedule, risks.
- `docs/TASKS.md`: **the implementation plan**. Every session does exactly one task card from it.
- `docs/LLD.md`: the build contract (schemas, interfaces, algorithms, storage, functions). Build against it; don't drift from it.
- `docs/HLD.md`: system design, flows, routing, security, ADRs.
- `docs/TESTING.md`: test layers, doubles, required suites, E2E ids, eval, gates.
- `PRODUCT_PLAN.md`: after the hackathon. Don't build Phase 1+ items now.

## Repo layout (pnpm workspace; full tree in TASKS.md §1)
```
packages/spec          M1  recipe/target/binding/rule types (Zod), catalog, permissions, risk, validator, hashing
packages/ai            M3  AIClient (firebase, fake), router, verifier, prompts, quotas, consent types
packages/runtime       M2  runner, code steps, act steps, rule engine, locator engine, outline, ledger, scheduler
packages/configure     M5  configure / heal (outline → model picks → code builds binding → live test)
packages/builder       M4  plan, draft, repair, from-recording, test cases, fix, moderation prompts
packages/store-client  M6  Firestore reads + callables + auth + Remote Config
packages/ui            M7  shared React components and tokens
apps/extension         M8  side panel, service worker, offscreen, content scripts, tab drivers
apps/web               M9  hosted web store (+ Studio fallback)
apps/demo-apps         M11 Demo Shop / Mail / Portal (v1/v2 layouts), our own, no brands
apps/functions         M10 publish, installs, receipts, reviews, orders, reports, admin, rank, retest, demo pages
recipes/<id>/          recipe.json, listing.json, tests/, sources/
eval/                  results/YYYY-MM-DD.json, scripts/
tests/                 e2e/, security/, rules/
docs/                  HLD, LLD, TASKS, TESTING, FIREBASE_AI_LOGIC, DEMO_SCRIPT, SUBMISSION
```

## Commands (keep these names)
- `pnpm i` · `pnpm verify` (typecheck + lint + test + secret and brand scans) · `pnpm test`
- `pnpm test:rules` · `pnpm test:functions` · `pnpm e2e` · `pnpm emulators`
- `pnpm build:ext` (load `apps/extension/dist` unpacked) · `pnpm dev:ext` · `pnpm demo:serve`
- `pnpm eval:table` · `pnpm seed` · `pnpm release` · `pnpm deploy`

**Before saying a task is done: `pnpm verify` must pass, plus the card's "Done when" checks.**

## Hard rules
- **Recipes and bindings are data, never code.** No `eval`, no dynamic code, no remote scripts. A new step kind needs a catalog entry, a validator update and tests (`add-step-type` skill).
- **The model never acts.** AI steps return schema-bound JSON. For act steps and configure, models only **pick candidate ids**; code builds locators and performs actions.
- **Nothing irreversible without approval.** Commit steps (buy, pay, send, submit, delete…) always confirm. Unattended runs pause for inbox approval. Background runs never do code side effects. Dry run is the default in tests and the Studio.
- **No passwords or card data.** Never type into, record, outline or send password/card fields.
- **Site lock.** Act steps only on the recipe's declared `sites`.
- **Every model call goes through `packages/ai`.** Only `packages/ai/src/firebase-client.ts` imports `firebase/ai` (ESLint enforces it). The router picks `ONLY_ON_DEVICE` or `ONLY_IN_CLOUD` explicitly.
- **Every L2 call shows exactly what will be sent and needs consent**, under quotas (LLD §14.6).
- **Only Cloud Functions write store data.** Firestore rules deny client writes.
- **Contracts are frozen** (LLD §2–§8, §14) after Sat 28 Nov midnight IST. Changes need the engine owner's OK and a PR note.
- **No secrets or personal data in the repo.** Firebase web config is fine. Service-account keys, debug tokens, `.env.local` and real bills/emails are not. Fixtures are invented.
- **No numbers in README, badges or video unless they come from a committed `eval/results/*.json`** (or a listing's own test report).
- **No third-party logos or brand names** anywhere (contest rule). Act demos use our demo apps only. `pnpm check:brands` enforces this.
- Firebase AI Logic must be imported and called at runtime. Keep `docs/FIREBASE_AI_LOGIC.md` pointing to the exact files.

## Verified technical limits (Firebase and Chrome docs, Nov 2026)
- Web SDK 12.5+, desktop Chrome 139+. Flag: `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`.
- On device: **single-turn only**, no chat, no tool calling, no token counting, about **9,216 tokens** per call (we budget 8,000).
- On-device input: text and JPEG/PNG. **No audio, PDF, video.**
- On-device languages: en, ja, es, de, fr. Others route to cloud.
- Modes: `ONLY_ON_DEVICE`, `PREFER_ON_DEVICE`, `PREFER_IN_CLOUD`, `ONLY_IN_CLOUD`.
- App Check is required (debug token accepted for submission). Clients cannot write Remote Config.
- Dev machine: Apple M2, 16 GB, macOS 26.5.1. Meets Nano requirements; disk is tight (keep ≥ 10 GB free after the model).

**Unverified until spikes S4–S6 (TASKS.md):** hybrid inference in side panel and offscreen; reCAPTCHA App Check in the extension; Google sign-in via `chrome.identity`; minimum `chrome.alarms` interval; synthetic events vs the `chrome.debugger` driver. Items marked `[VERIFY]` in LLD must be checked against the installed SDK or live docs before relying on them. The SDK is experimental.

## Testing rules
- Tests first. Use the doubles: `FakeAIClient`, `FakeHost`, `FakeTabDriver`, memory stores, fake timers, emulators.
- Router: all 20 cases in LLD §5.3. Act executor: all 14 cases in LLD §7.5. Validator: every rule ≥ 2 pass and 2 fail. Hostile corpus: TESTING §6.
- New code or act step: unit tests with inputs and expected outputs. New verifier check: pass and fail cases.
- New recipe: ≥ 10 test cases in `recipes/<id>/tests/` (`add-recipe` skill).
- E2E ids (E2E-01…E2E-32) are defined in TESTING §10. Reference them in PRs.
- Nano can't run in CI. Real-model numbers come only from the eval page in real Chrome (`run-eval` skill).

## Working with AI assistants
- One task card per session, in its own worktree: `git worktree add ../once-<ID> -b task/<ID>`.
- Respect the card's **Files** list; ask before touching others.
- Done means tests pass, not "looks done". Commit message: `<ID>: <summary>`.
- A human reviews every diff in `packages/spec`, `packages/ai/src/{router,verifier}.ts`, `packages/runtime/src/{rules.ts,act/**}`, risk and permissions code, `packages/configure`, `firestore.rules`, `storage.rules`.
- README must disclose that AI coding assistants were used.

## Project skills (`.claude/skills/`)
- `task-card`: how to pick up and finish a task card from docs/TASKS.md.
- `add-step-type`: add a new code, AI or act step end to end.
- `add-recipe`: create a recipe with listing, test cases, sources and integration test.
- `firebase-hybrid`: correct use of Firebase AI Logic hybrid inference, App Check, Remote Config.
- `extension-debug`: load, inspect and debug the MV3 extension (side panel, SW, offscreen, content scripts, alarms, tab drivers).
- `run-eval`: measure real Nano and cloud results and update the README table.
- `submission-check`: verify every contest requirement before submitting.
