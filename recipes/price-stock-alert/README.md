# Price and stock alert

Watches one product page on a schedule (every 60 minutes) and notifies you when the item is in stock and its price is below your target.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `page` | `code.fetch_page` | code |
| `changed` | `code.diff` | code. An unchanged page stops here, so the check makes no model call. |
| `facts` | `ai.extract` (price, inStock) | **L0** through the `product` binding's rules. **L1** (Gemini Nano) when the rules break, for example after a layout change. **L2** only with your consent. |
| `hit` | `code.compare` (price < target) | code, runs only when in stock |
| `alert` | `code.notify` | code |

## Setup

The `product` binding is configured once per install: the model picks where the price and the stock status are on your page, and code turns that into CSS rules. After that, runs use the rules (L0). When a rule stops matching, the step falls back to L1 and the binding's stale count goes up. Once the count reaches the heal threshold, the binding is rebuilt.

## Tests

`tests/` runs against the demo product page (`/demo-pages/product`) in both layouts, plus plain-text pages with harder formats (`$1,249.00`, "was/now" prices, `14,90 EUR`). `bindings/product.json` holds the v1 rules, so v1 cases must answer at L0 and v2 cases at L1.

## Limits

- One product per install.
- It alerts on price below the target and in stock. A restock without a price drop below your target does not alert.
- The first run always reads the page, because there is no earlier snapshot to compare with.
