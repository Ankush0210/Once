# Page watcher

Checks one page every 60 minutes. When the text changed, the on-device model reads only the changed lines and decides whether the change matters for what you said you care about. If it does, you get a notification with a one-line reason.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `page` | `code.fetch_page`, optionally narrowed to a CSS selector (`region`) | code |
| `changed` | `code.diff` against the previous run's snapshot | code. An unchanged page stops here, so the check makes no model call. |
| `judge` | `ai.decide` (meaningful, reason) on the added and removed lines only | **L1** (Gemini Nano). **L2** only with your consent. |
| `alert` | `code.notify` | code |

## Setup

None. `focus` (what matters to you) and `region` (a CSS selector such as `main`) are optional install inputs.

## Tests

`tests/` uses the demo pages (results, article, product) and an invented notice board. Each case gives the page as the previous run saw it (`$baselineFile`) and the page now. The cases cover an unchanged page (no AI call), a change outside the watched region, and noise such as a new date stamp or a typo fix, which must not notify.

## Limits

- The first run has no earlier snapshot, so every line counts as added and the model judges the whole page once.
- Pages that change on every load, such as clocks or rotating ads, should use `region` to watch only the stable part.
- The snapshot keeps the first 20,000 characters of text.
