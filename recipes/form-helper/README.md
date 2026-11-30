# Form helper

Paste rough notes and run it. On-device AI first lists the facts in your notes (copied phrases, so nothing is invented) and whether they describe a problem, a request, a question or feedback. It then writes them up as one clear, polite paragraph. Once opens the form you set up, types the paragraph into its big text box, and checks that the box holds exactly that text. It never clicks Submit: you read the form and send it yourself.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `facts` | `ai.extract` (facts copied from the notes, kind) | **L1** (Gemini Nano). **L2** only with your consent. Each fact must appear in the notes (grounding check). |
| `answer` | `ai.rewrite` into one paragraph | **L1**; **L2** with consent. It must differ from the input, be 20–1,500 characters and be English. |
| `open` | `act.open` the form page | code |
| `fill` | `act.type` into the `field` target | **L0** stored locator; **L1/L2** re-locate if the form changed |
| `check` | `act.assert` that the field holds exactly the paragraph | L0 / L1 / L2 |

## Setup

One targets binding, `form`: the text box the paragraph goes into, on the form page you enter at install. The default is the Demo Portal ticket form (`http://localhost:5174/demo/portal/tickets`), where it fills the Description box. Remix it and change `sites` for forms elsewhere.

## Tests

Eleven sets of notes: a printer error, a monitor request, a leave-days question, canteen feedback, a double booking, a folder-access request with on-device AI unavailable, bullet fragments with typos, angry notes that must come out calm, long notes with a side remark, and a one-line question. They run as dry runs on the portal form snapshots in both layouts. On v2 the box is called "Details"; the on-device pick of the renamed box scores below the fingerprint threshold, so it is re-located in the cloud only with your consent, or after a heal.

## Limits

- One field per run. Other fields of the form are left for you.
- It writes English only (the language check).
- It never submits the form, and it never types into password or card fields.
