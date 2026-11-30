# Monthly statement saver

On the 2nd of every month at 09:00 it opens your account portal in a background tab, clicks through to Statements, reads the newest statement's period, issue date and amount, saves that statement's CSV file and notifies you. If the newest statement is the one it saw last month, it does nothing else. It runs unattended, so it needs the "run unattended" setting (`act.unattended`). It has no irreversible step; if a remix adds one, the run pauses and asks for approval in the inbox.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `open` | `act.open` the portal (background tab) | code |
| `go` | `act.click` on `statementsLink` | **L0** stored locator; **L1** on-device re-locate if the menu changed; **L2** only with "always allow" consent (no dialog in the background) |
| `list` | `act.read` of the Statements page text | code |
| `latest` | `ai.extract` (period, issued, amount), compiled with the `statement` binding | **L0** binding rules over the page text; **L1** Gemini Nano when the rules break; **L2** only with "always allow" consent, otherwise the step waits in the inbox queue |
| `seen` | `code.diff` of the issue date and amount against last month | code |
| `save` | `act.download` on `latestCsv`, only when the statement is new | L0 / L1 / L2 as for `go` |
| `note` | `code.notify`, only when the statement is new | code |

The grounding check makes sure the period, date and amount appear on the page.

## Setup

Two bindings. `portal` (targets): the Statements menu link and the newest statement's download link. `statement` (fields): where the newest period, issue date and amount are on the Statements page; `bindings/statement.json` holds the v1 rules the tests use. It is set up for the local Demo Portal (`http://localhost:5174/demo/portal`); remix it and change `sites` and the portal address for your own.

## Tests

The demo Statements page in both layouts, plus invented statement lists: amounts over a thousand, older statements with bigger amounts listed after the newest, a single statement, two rows on the same day, and on-device AI unavailable. Every case is a background dry run on the portal snapshots. On v1 everything is L0 with no model call; on v2 ("Billing documents", "Export CSV") the rules and the download locator break, Nano reads the statement and re-locates the link, and both bindings are reported stale. A signed-out portal (a password form instead of the menu) stops with SIGN_IN_REQUIRED and a sign-in item in the inbox. `recipe.test.ts` also checks that an unchanged statement makes no notification and no download, and that with consent "ask" the cloud step is queued instead of shown as a dialog.

## Limits

- The download is the newest statement only. Older ones are left alone.
- The CSV is whatever the portal provides; Once does not change it.
- If you are signed out, it can't sign in for you: it never types passwords. Sign in and run it again.
