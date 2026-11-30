# Reorder my usual items

Opens your shop, and for each item on your list it searches, opens the first result and adds it to the cart. Then it opens the cart, reads it, goes to checkout and stops at **Place order**. Placing the order is a commit: the button is highlighted and you confirm in a dialog. A dry run records "would click "Place order"" and clicks nothing irreversible.

## Steps and levels

| Step | Kind | Level |
|---|---|---|
| `open` | `act.open` the shop | code |
| `find` | `act.sequence` per item: type in `search` and submit, click `firstResult`, click `addToCart`, assert the page says "added" | **L0** stored locators; **L1** on-device re-locate if a control moved; **L2** cloud re-locate only with your consent |
| `toCart` | `act.click` on `cart` | L0 / L1 / L2 as above |
| `review` | `act.read` of the cart page text | code |
| `checkout` | `act.navigate` to `<shop>/checkout` | code |
| `order` | `act.click` on `placeOrder` (declared `commit`) | L0 / L1 / L2; always confirm, dry run records only |

## Setup

One targets binding, `shop`: the search box, first result, add-to-cart button, cart link and Place order button. Configure visits the shop home, a results page, a product page and checkout (the `page` of each target) and asks on-device AI to pick each control; every pick is tested live before it is saved. Setup cost on the demo shop: four on-device calls, no cloud.

The recipe is set up for the local Demo Shop (`http://localhost:5174/demo/shop`, `pnpm demo:serve`). Remix it and change `sites` and the shop address for another shop.

## Tests

`tests/` runs on the demo shop snapshots with the fake tab driver, as dry runs: one to three items on the v1 layout (all L0), the v2 layout (renamed "Add to basket" and "Product search", moved buttons: L1 re-locate, binding reported stale, later items reuse the pick), v2 with on-device AI unavailable (cloud picks with consent), a product page with a prompt-injection note and an extra "Delete account" button, and a sold-out product page with no add button (the run stops with TARGET_NOT_FOUND and a screenshot). `recipe.test.ts` also runs TESTING §9.3: configure at L1, dry run of three items, layout switch, L1 re-locate, heal from the pending picks with no model call, then L0 again.

## Limits

- The demo snapshots map every search to the same results page, so the tests always add the kettle; the live demo shop searches for real.
- It adds one of each item. Quantities are not set.
- It never places an order without your confirmation, and it can't run unattended.
