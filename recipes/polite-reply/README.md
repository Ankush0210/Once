# Polite reply

Paste a draft, pick a tone (friendly, formal or brief), and get a polite version that keeps every fact, name, date, number and request. The rewrite appears in the side panel and is copied to the clipboard after you confirm. The step also labels how the draft sounded before (rude, curt, neutral or polite).

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `reply` | `ai.rewrite` (text, before) | **L1** (Gemini Nano), which works offline. **L2** only with your consent when the device model is unavailable or fails its checks twice. |
| `show` | `code.show` | code |
| `copy` | `code.copy`, asks first (`confirm: true`) | code |

Checks on the rewrite: 10 to 1,500 characters, not identical to the input, and in English.

## Setup

None.

## Tests

`tests/` holds eleven invented drafts: angry, sarcastic, curt, neutral and already polite. One has an invoice number and amount that must survive, one is a one-word reply, and one runs with the device unavailable. The integration test also runs a draft offline (L1 works, and a step that needs the cloud is queued).

## Limits

- English only. The device model is set up for English input and output.
- The checks can't prove every fact was kept. Read the reply before you send it.
