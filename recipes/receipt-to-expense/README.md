# Receipt to expense

Open a receipt image (a photo or a scan) in a browser tab and run it. It captures the visible tab, the model reads the shop, date, total, currency and category from the image, and after you confirm it saves a one-row CSV (`date, merchant, category, total, currency`) named after the receipt date.

This is the store's paid example listing ($1.99, test-mode checkout only).

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `shot` | `code.capture_tab` (the visible tab as an image) | code |
| `receipt` | `ai.extract` with `image` (merchant, date, total, currency, category) | **L1** (Gemini Nano with image input). **L2** only with your consent. |
| `save` | `code.download_csv`, asks first (`confirm: true`) | code |

The schema check enforces an ISO date, a non-negative total and the fixed currency and category lists. The source is an image, so the text grounding check doesn't apply.

## Setup

None.

## Tests

`sources/` holds eleven receipts we drew ourselves (`r01`–`r11`, small grayscale PNGs with invented shops). They cover tax and tip lines, cash and change, DD/MM and MM/DD dates, yen and rupee amounts with thousands separators, a faded and blurred print, and a tilted photo.

## Limits

- One receipt per run, and it must be visible in the current tab.
- Only the listed currencies and categories. Anything else becomes `other` or fails the schema check.
- Handwritten receipts are not in the test set.
