# Morning digest

Every day at 07:30 it fetches one page you follow and compares it with yesterday's copy. If something changed, the on-device model writes a short digest of only the changes into your Once inbox. If a change asks you to act soon, such as a payment, a deadline or a new room or time, you also get a notification.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `page` | `code.fetch_page` | code |
| `changed` | `code.diff` against yesterday's snapshot | code. An unchanged page stops here, so the check makes no model call. |
| `digest` | `ai.summarize` (summary, points, actionNeeded) on the changed lines only | **L1** (Gemini Nano). **L2** only with your consent. |
| `save` | `code.inbox` | code |
| `ping` | `code.notify`, only when actionNeeded | code |

## Setup

None. Enter the page address when you install it.

## Tests

`tests/` uses an invented student notice board, the demo results page in both layouts, the demo article and a plain-text residents' bulletin. Each case gives yesterday's page (`$baselineFile` or `$baselineText`) and today's.

## Limits

- One page per install, because fetch URLs must come from a URL input. Install it once for each page you follow.
- It runs in the background, so it never saves files or copies text. The digest goes to the inbox.
- On the first morning there is no earlier copy, so the digest covers the whole page.
