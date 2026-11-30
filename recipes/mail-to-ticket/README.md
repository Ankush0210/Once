# Mail to support ticket

Open an email that reports a problem and run it. It reads the message, on-device AI turns it into a ticket (title, category, priority, details and who reported it), then Once opens your support portal's new-ticket form, fills in every field and stops at **Submit**. Submitting is a commit: the button is highlighted and you confirm. A dry run fills the form and records "would click "Submit"".

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `mail` | `code.read_page` of the open email | code |
| `issue` | `ai.extract` (title, category, priority, details, reporter) | **L1** (Gemini Nano). **L2** only with your consent. The reporter must appear in the email (grounding check). |
| `open` | `act.open` `<portal>/tickets` | code |
| `fillTitle`, `fillDetails` | `act.type` into the title and details fields | **L0** stored locators; **L1/L2** re-locate if the form changed |
| `fillCategory`, `fillPriority` | `act.select` in the category and priority menus | L0 / L1 / L2 |
| `submit` | `act.click` on Submit (declared `commit`) | L0 / L1 / L2; always confirm, dry run records only |

## Setup

One targets binding, `portal`, on `<portal>/tickets`: the title, category, priority and details fields and the Submit button. It is set up for the local Demo Portal (`http://localhost:5174/demo/portal`). Remix it and change `sites` and the portal address for your own help desk.

## Tests

Eleven emails in `sources/`: the demo message in the v1 and v2 mail layouts, and invented reports (VPN access for a new starter, a dead laptop before a meeting, a crashing export, a licence request, a door badge, a long thread with quoted replies, a casual note with no priority words, an email that tells the assistant to change the priority, and a sticky keyboard with on-device AI unavailable). Each case runs as a dry run on the portal snapshots in its layout and checks that the form fields hold the extracted values and that Submit was recorded, not clicked.

On the v2 portal the fields are renamed (Title → Summary, Category → Type, Priority → Urgency, Description → Details). The on-device pick of a renamed field scores below the 0.6 fingerprint threshold, so the runtime re-locates those fields in the cloud only after you consent, or a heal fixes the binding. Without consent the run stops and nothing leaves the device.

## Limits

- One email per run, and it must be open in the current tab.
- Categories and priorities are the demo portal's lists. Another portal with different options needs a remix.
- It never submits a ticket without your confirmation.
