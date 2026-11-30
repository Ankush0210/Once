// Shared setup for the shop-reorder specs (E2E-06, 07, 09): fake picks that name the Demo Shop's controls, and the
// Library's "Set up again" (configure at L1) for a directly installed recipe.
import { expect, type Page } from '@playwright/test';
import type { Ext } from './extension';
import { PICK, type FakeScriptFile } from './fake-ai';
import { recipe } from './recipes';

/** Candidate lines are `cid|role|name|region|near:…`; these name the v1 and v2 controls. */
export const SHOP_PICKS: Record<string, string> = {
  search: '\\|(searchbox|textbox|combobox)\\s*\\|[^|]*(search|find)',
  firstResult: '\\|link\\s*\\|[^|]*kettle',
  addToCart: '\\|button\\s*\\|\\s*Add to (cart|basket)',
  cart: '\\|link\\s*\\|\\s*(Cart|Basket)',
  placeOrder: '\\|button\\s*\\|\\s*Place order',
};

export const shopPicks = (): FakeScriptFile => ({ L1: { rules: [{ match: PICK, pick: SHOP_PICKS }] }, L2: { available: false, rules: [] } });

/** Installs shop-reorder as is (no store), then sets it up from the Library with on-device picks. */
export async function installAndSetUpShop(ext: Ext, panel: Page, o: { items?: string[]; permissions?: string[] } = {}): Promise<void> {
  const r = recipe('shop-reorder');
  await ext.installRecipe({ ...r, permissions: [...r.permissions, ...(o.permissions ?? [])] }, { inputs: { items: o.items ?? ['kettle'] } });
  await ext.fakeAi(shopPicks());
  await panel.goto(ext.url('/library/shop-reorder'));
  await panel.getByRole('button', { name: 'Set up again' }).click();
  const row = panel.locator('li[data-binding="shop"][data-status]');
  await expect(row).toHaveAttribute('data-status', 'ok', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Save setup' }).click();
  await expect.poll(async () => (await ext.get<Record<string, { createdBy: string }>>('bindings:shop-reorder'))?.shop?.createdBy).toBe('L1');
}
