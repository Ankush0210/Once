# Bill to calendar

Run it on a bill open in your browser. It reads who the bill is from, the amount due and the due date, checks that each value really appears on the page, and, after you confirm, saves a `.ics` calendar file with a reminder on the due date.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `page` | `code.read_page` of the current tab | code |
| `bill` | `ai.extract` (payee, amount, dueDate) with a grounding check on all three | **L0** through the optional `biller` binding's rules. **L1** (Gemini Nano) otherwise. **L2** only with your consent. |
| `cal` | `code.make_ics`, asks first (`confirm: true`) | code |

## Setup

Optional. If you give your biller's bill page, configure saves where the three values sit on that page, and later bills from that biller are read with plain code (L0). Other bills still work through the model. `time` (e.g. `09:00`) sets a timed reminder; without it the event is all-day.

## Tests

`tests/` holds the demo bill (`/demo-pages/bill`) in both layouts and nine invented bills in different formats: `Month D, YYYY`, `D Month YYYY`, ISO dates, an ordinal date, an ambiguous `03/01/2027`, comma decimals, a statement with both a minimum payment and a balance, and a bill that also lists the last payment. `bindings/biller.json` holds the v1 rules.

## Limits

- One bill per run, from the page you are on.
- Numeric dates like 03/01/2027 can be read either way. The grounding check accepts both, so check the reminder date.
- Saving the file always asks first. A dry run records "would save" and saves nothing.
