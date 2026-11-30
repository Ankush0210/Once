# Weekly tab tidy

Every Sunday at 18:00 it lists your open tabs (title, address and when you last looked at each) and Gemini Nano picks the ones you could close: duplicates, finished checkouts and order confirmations, sign-out pages, old search results and pages you haven't opened for more than a week. It puts one suggestion in your Once inbox with the list. It never closes a tab in the background: closing happens only when you approve the suggestion.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `tabs` | `code.list_tabs` of all windows | code |
| `sort` | `ai.classify` (closeIds, label, why), only when tabs are open | **L1** (Gemini Nano), `local_only`: your tab list never leaves the computer |
| `propose` | `code.inbox` with the action `{ "type": "close_tabs", "ids": [...] }`, only when there is something to close | code |

Every suggested id must be one of the open tabs (grounding check).

## Setup

None. Optionally list sites to always keep (for example your wiki), and they are never suggested.

## Tests

Eleven tab lists (`inputs.$tabs`, the harness's fake open tabs): a finished checkout and a duplicate, everything in use, old searches and a sign-out page, many stale articles, a stale tab on a kept site, no tabs (no model call), duplicates that differ only by a tracking parameter, a cart still in use, a tab just under a week old, a single tab, and two order confirmations.

## Limits

- On-device only. On a computer without Gemini Nano the run fails with DEVICE_UNAVAILABLE; it never falls back to the cloud.
- It judges from titles and addresses only, not page content.
- Approving the suggestion closes the tabs through the extension's inbox (`code.close_tabs` asks first); the recipe itself has no side effects.
